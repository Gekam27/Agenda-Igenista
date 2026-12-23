// @vitest-environment node
/**
 * QA Fasi 2 e 3 — PRIVACY (decisione di Mario): gli appunti "Solo personale" (e ogni testo che non è il testo
 * CORRENTE di un appunto clinico attivo: versioni precedenti, cestino, testo scritto mentre era personale) non
 * arrivano MAI a: Visit.notes, approvedNote, notaStudio, riepilogoPaziente, campiStrutturati, daMonitorare,
 * esportazione AI, brief, PDF del paziente, link condiviso, MCP, file di backup, outbox, cloud, istantanee di
 * ripristino, console. Sequenze casuali con seme fisso, percorso completo su Dexie vero (fake-indexeddb).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addSegment, createSession, editSegment, removeSegment, setSegmentVisibility, forThirdParties } from '../session'
import { exportDay, exportPatient, exportWeek } from '../../aiExport'
import { buildGiornale } from '../../giornale'
import { buildBriefText } from '../../brief'
import { buildPatientPdf } from '../../../share/patientPdf'
import { openCard, sealCard } from '../../../share/link'
import { SHARE_FIELDS, type BackupFile, type Visit } from '../../../data/types'
import { aad, decryptJson, fromB64Url, toB64Url } from '../../../data/crypto/crypto'
import { SYNC_TABLES } from '../../../data/dexieStore'
import { createSyncEngine } from '../../../sync/engine'
import { FakeCloud } from '../../../sync/fakeRemote'
import { CHAIR_TABLES, PASSPHRASE, Qa, approveAll, live, loadEngine, openEnv, settle } from './adapter'
import { CLINICAL_TEMPLATES, PERSONAL_TEMPLATES, captureConsole, dump, fill, marker, pdfText, pick, rng } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))
const mcpMods = import.meta.glob(['../../../../mcp/src/views.ts', '../../../../mcp/src/backup.ts', '../../../../mcp/src/privacy.ts'])

afterEach(() => vi.restoreAllMocks())
const isChair = (t: unknown) => (CHAIR_TABLES as readonly string[]).includes(String(t))
const MARK = /\b(?:zq|kv)[a-z]{6}\b/g

async function mcp() {
  const get = async (n: string) => {
    const k = Object.keys(mcpMods).find((x) => x.endsWith(n))
    if (!k) throw new Error(`QA23: mcp/src/${n} non trovato`)
    return (await mcpMods[k]()) as Record<string, unknown>
  }
  return { views: await get('views.ts'), backup: await get('backup.ts'), privacy: await get('privacy.ts') }
}

describe('privacy · motore puro su sedute casuali', () => {
  for (let seed = 1; seed <= 40; seed++) {
    it(`seme ${seed}: nessun testo personale/vecchio/cestinato in voci cliniche`, async () => {
      const eng = await loadEngine(qa)
      const r = rng(seed)
      const ref = { visitId: `v${seed}`, patientId: `p${seed}` }
      let s = createSession(ref.visitId, ref.patientId, 1)
      const ever: string[] = []
      let t = 2
      const ids: string[] = []
      for (let k = 0; k < 6 + Math.floor(r() * 10); k++) {
        const roll = r()
        const live0 = s.segments.filter((x) => !x.deleted)
        if (roll < 0.45 || !live0.length) {
          const personal = r() < 0.4
          const m = marker(personal ? 'p' : 'c', seed, k)
          ever.push(m)
          const id = `x${k}`
          ids.push(id)
          s = addSegment(s, ref, { id, text: fill(pick(r, personal ? PERSONAL_TEMPLATES : CLINICAL_TEMPLATES), m), source: 'tastiera', visibility: personal ? 'personale' : 'clinico' }, t++)
        } else if (roll < 0.65) {
          const seg = pick(r, live0)
          const m = marker(seg.visibility === 'clinico' ? 'c' : 'p', seed, 100 + k)
          ever.push(m)
          s = editSegment(s, ref, seg.id, { text: fill(pick(r, seg.visibility === 'clinico' ? CLINICAL_TEMPLATES : PERSONAL_TEMPLATES), m) }, t++)
        } else if (roll < 0.85) {
          const seg = pick(r, live0)
          s = setSegmentVisibility(s, ref, seg.id, seg.visibility === 'clinico' ? 'personale' : 'clinico', t++)
        } else {
          s = removeSegment(s, ref, pick(r, live0).id, t++)
        }
      }
      const allowed = new Set(forThirdParties(s).text.match(MARK) ?? [])
      const forbidden = ever.filter((m) => !allowed.has(m))
      const items = await eng.organize(s)
      const clinical = dump(items.filter((i) => i.section !== 'personali').map((i) => [i.text, i.display, i.flags, i.proposedField]))
      for (const m of forbidden) expect(clinical, `marcatore ${m} uscito in una voce clinica`).not.toContain(m)
      for (const m of allowed) expect(clinical, `marcatore clinico ${m} perso`).toContain(m)
    })
  }
})

describe('privacy · percorso completo verso terzi (Dexie vero, sync, backup, MCP)', () => {
  for (let seed = 1; seed <= 8; seed++) {
    it(`seme ${seed}`, async () => {
      const r = rng(1000 + seed)
      const ever: string[] = []
      const { value: ctx, logs } = await captureConsole(async () => {
        const env = await openEnv(qa)
        const cloud = new FakeCloud()
        cloud.allowedTables = [...SYNC_TABLES]
        const engine = createSyncEngine(env.store, { allowTestKdf: true })
        const studio = await env.store.studios.save({ name: 'Studio Prova', color: '#0f766e', weekdays: [1, 2, 3, 4, 5] })
        const tt = await env.store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: '#166534', prepare: '' })
        const patient = await env.store.patients.save({ firstName: 'Lia', lastName: `Prova${seed}`, birthDate: '1990-05-05', studioIds: [studio.id] })
        const visit = await env.store.visits.save({ patientId: patient.id, date: '2026-12-22', studioId: studio.id, treatmentTypeId: tt.id, notes: 'Note di prima' } as never)
        await env.store.appointments.save({ date: '2026-12-29', time: '09:00', durationMin: 40, studioId: studio.id, patientId: patient.id, treatmentTypeId: tt.id, status: 'previsto' })
        await engine.link(cloud.remote())
        const ref = { visitId: visit.id, patientId: patient.id }
        await env.m.start(ref)
        // Sequenza casuale di comandi reali sul manager persistente.
        for (let k = 0; k < 14; k++) {
          const s = await env.m.get(ref.visitId)
          const segs = live(s)
          const roll = r()
          if (roll < 0.4 || segs.length < 2) {
            const personal = r() < 0.45
            const m = marker(personal ? 'p' : 'c', seed, k)
            ever.push(m)
            await env.m.add(ref, { text: fill(pick(r, personal ? PERSONAL_TEMPLATES : CLINICAL_TEMPLATES), m), visibility: personal ? 'personale' : 'clinico' })
          } else if (roll < 0.55) {
            const seg = pick(r, segs)
            const m = marker(seg.visibility === 'clinico' ? 'c' : 'p', seed, 200 + k)
            ever.push(m)
            await env.m.update(ref, seg.id, fill(pick(r, seg.visibility === 'clinico' ? CLINICAL_TEMPLATES : PERSONAL_TEMPLATES), m))
          } else if (roll < 0.7) {
            const seg = pick(r, segs)
            await env.m.setVisibility(ref, seg.id, seg.visibility === 'clinico' ? 'personale' : 'clinico')
          } else if (roll < 0.8) {
            await env.m.remove(ref, pick(r, segs).id)
          } else if (roll < 0.9) {
            await settle(() => env.m.undo(ref))
          } else {
            await settle(() => env.m.redo(ref))
          }
          if (k === 7) await engine.sync(cloud.remote()) // la sync gira a metà seduta
        }
        // Almeno un clinico e un personale vivi alla fine.
        const mc = marker('c', seed, 900)
        const mp = marker('p', seed, 901)
        ever.push(mc, mp)
        await env.m.add(ref, { text: fill(CLINICAL_TEMPLATES[1], mc) })
        await env.m.add(ref, { text: fill(PERSONAL_TEMPLATES[0], mp), visibility: 'personale' })
        // Composizione, approvazione (tutti i campi proposti confermati), uscite.
        const chair = await env.chair()
        const draft = await chair.compose(ref)
        const fields = [...new Set(draft.items.map((i) => i.proposedField?.field).filter((x): x is string => !!x))]
        await approveAll(chair, draft, fields)
        const outputs = await chair.outputs(ref)
        const finalSession = await env.m.get(ref.visitId)
        await engine.sync(cloud.remote())
        const v = (await env.store.visits.get(ref.visitId)) as Visit
        // Esportazioni e uscite verso terzi.
        const ai = [
          await exportPatient(env.store, patient.id, { today: '2026-12-29' }),
          await exportDay(env.store, '2026-12-29', {}),
          await exportWeek(env.store, '2026-12-29', {}),
        ]
        const brief = buildBriefText(await buildGiornale(env.store, '2026-12-29'), { today: '2026-12-29' })
        const pdf = buildPatientPdf({
          patient,
          fields: [...SHARE_FIELDS],
          visits: [v],
          photos: [],
          studios: new Map([[studio.id, studio]]),
          treatments: new Map([[tt.id, tt]]),
          recipient: 'Dott. Prova',
          date: '2026-12-29',
        })
        const card = { v: 1 as const, title: 'Scheda', fileName: 'scheda.pdf', createdAt: '2026-12-29T10:00:00Z', expiresAt: '2027-01-05T10:00:00Z', pdf: toB64Url(pdf) }
        const sealed = await sealCard('share-qa23', card)
        const opened = await openCard('share-qa23', sealed.key, sealed.ciphertext)
        const linkPdf = pdfText(fromB64Url(opened.pdf))
        // Backup e MCP (legge il backup come il server sul PC).
        const file: BackupFile = await env.store.backup.exportAll()
        const tables = await decryptJson<Record<string, unknown[]>>(env.store.vault.key(), file.data, aad('backup', file.exportedAt))
        const M = await mcp()
        const dataset = await (M.backup.decryptBackup as (f: BackupFile, k: CryptoKey) => Promise<unknown>)(file, env.store.vault.key())
        const ViewsCtor = M.views.Views as new (d: unknown, now: () => string) => Record<string, (...a: unknown[]) => string>
        const views = new ViewsCtor(dataset, () => '2026-12-29')
        const code = (M.privacy.patientCode as (id: string) => string)(patient.id)
        const mcpOut = [views.patientCard(code, 10), views.dayAgenda('2026-12-29'), views.period('2026-12-01', '2026-12-31'), views.overview()].join('\n')
        // Istantanea di ripristino: righe decifrate.
        await env.store.backup.importAll(file, { passphrase: PASSPHRASE })
        if (!env.store.vault.unlocked) await env.store.vault.unlock(PASSPHRASE)
        const snapRows = await env.rows('recoveryRows')
        const snapPlain: unknown[] = []
        for (const sr of snapRows) {
          if (sr.tbl === 'chairNotes') continue // la copia degli appunti: cifrata e solo dell'igienista, contiene tutto
          const row = sr.row as Record<string, unknown>
          if (row && typeof row.payload === 'string') snapPlain.push(await settle(() => decryptJson(env.store.vault.key(), String(row.payload), aad(String(sr.tbl), String(row.id)))))
        }
        return { env, cloud, v, outputs, ai, brief, pdf, linkPdf, tables, mcpOut, snapRows, snapPlain, finalSession, outbox: await env.rows('outbox') }
      })
      const allowed = new Set(live(ctx.finalSession).filter((s) => s.visibility === 'clinico').flatMap((s) => s.text.match(MARK) ?? []))
      const forbidden = ever.filter((m) => !allowed.has(m))
      expect(forbidden.length, 'la sequenza deve produrre testo da non far uscire').toBeGreaterThan(0)
      const sinks: Record<string, string> = {
        'Visit.notes': ctx.v.notes,
        'Visit (intera, incl. approvedNote)': dump(ctx.v),
        notaStudio: ctx.outputs.notaStudio,
        riepilogoPaziente: ctx.outputs.riepilogoPaziente,
        campiStrutturati: ctx.outputs.campiStrutturati,
        daMonitorare: ctx.outputs.daMonitorare,
        'esportazione AI': dump(ctx.ai),
        brief: ctx.brief,
        'PDF paziente': pdfText(ctx.pdf),
        'link condiviso': ctx.linkPdf,
        MCP: ctx.mcpOut,
        'backup (decifrato)': dump(ctx.tables),
        outbox: dump(ctx.outbox),
        'istantanee (decifrate)': dump(ctx.snapPlain),
        console: logs,
      }
      for (const [name, text] of Object.entries(sinks)) for (const m of forbidden) expect(text, `${m} uscito in: ${name}`).not.toContain(m)
      // Gli appunti viaggiano solo nella loro copia, e sempre cifrati: il cloud e il file non mostrano testo.
      expect((ctx.tables.chairNotes as { id: string }[]).map((x) => x.id)).toEqual([ctx.v.id])
      const cloudText = dump([...ctx.cloud.records.values()])
      for (const m of ever) expect(cloudText, `${m} leggibile nel cloud`).not.toContain(m)
      // Nessuna riga delle tabelle di lavoro della seduta in backup, istantanee, outbox, cloud.
      for (const t of CHAIR_TABLES) expect(Object.keys(ctx.tables)).not.toContain(t)
      expect(ctx.snapRows.filter((x) => isChair(x.tbl))).toEqual([])
      expect(ctx.outbox.filter((x) => isChair(x.tbl))).toEqual([])
      expect([...ctx.cloud.records.values()].filter((x) => isChair(x.tbl))).toEqual([])
      // Il percorso porta davvero il clinico (niente si perde): ogni testo clinico corrente è in Visit.notes.
      for (const m of allowed) expect(ctx.v.notes, `clinico ${m} perso`).toContain(m)
      // I promemoria personali vanno solo nell'uscita personale.
      for (const m of forbidden.filter((x) => x.startsWith('zq'))) {
        const stillPersonal = live(ctx.finalSession).some((s) => s.visibility !== 'clinico' && s.text.includes(m))
        if (stillPersonal) expect(ctx.outputs.promemoriaPersonali).toContain(m)
      }
    }, 60_000)
  }
})
