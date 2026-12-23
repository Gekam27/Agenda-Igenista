// @vitest-environment node
/**
 * QA Fase 2 — schema Dexie v8, cifratura per riga, colonne in chiaro minime, owner, nessun audio.
 * Contratto: FASI2-3-CONTRATTO.md, Fase 2 punti 1, 2, 7, 10.
 */
import Dexie from 'dexie'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SYNC_TABLES, createDexieStore } from '../../../data/dexieStore'
import { CHAIR_TABLES, PASSPHRASE, Qa, live, openEnv } from './adapter'
import { seedRef } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

afterEach(() => vi.restoreAllMocks())

const SESSION_PLAIN = ['id', 'patientId', 'status', 'updatedAt', 'owner', 'createdAt', 'payload', 'rev', 'noteVer'] // rev, noteVer: revisione e versione della copia, nessun dato clinico
const DRAFT_PLAIN = ['id', 'visitId', 'patientId', 'version', 'status', 'owner', 'createdAt', 'updatedAt', 'payload', 'head']

describe('Fase 2 · schema v8', () => {
  it('il database è alla versione ≥ 8 e ha le due tabelle locali con gli indici del contratto', async () => {
    const env = await openEnv(qa)
    expect(env.store.db.verno).toBeGreaterThanOrEqual(8)
    const names = env.store.db.tables.map((t) => t.name)
    for (const t of CHAIR_TABLES) expect(names).toContain(t)
    const s = env.store.db.table('chairSessions').schema
    expect(s.primKey.keyPath).toBe('id')
    const sIdx = s.indexes.map((i) => i.name)
    for (const k of ['patientId', 'status', 'updatedAt', 'owner']) expect(sIdx).toContain(k)
    const d = env.store.db.table('chairDrafts').schema
    const dIdx = d.indexes.map((i) => String(i.name))
    for (const k of ['visitId', 'patientId', 'owner']) expect(dIdx.some((x) => x === k || x.includes(k))).toBe(true)
  })

  it('migrazione v7 → v8: i dati esistenti restano, le tabelle nuove nascono vuote', async () => {
    const name = `qa23-mig-${Date.now()}`
    // Database com'era con la PR 44 (v7): stesso schema, nessuna tabella della Fase 2.
    const old = new Dexie(name)
    old.version(7).stores({
      studios: 'id',
      treatmentTypes: 'id',
      patients: 'id, *studioIds',
      appointments: 'id, date, [studioId+date], [patientId+date]',
      visits: 'id, date, [patientId+date], appointmentId',
      photos: 'id, [patientId+date]',
      settings: 'id',
      vault: 'id',
      outbox: '[tbl+id]',
      syncMeta: 'id',
      shares: 'id, date, [patientId+date]',
      consents: 'id, [patientId+date]',
      aiNotes: 'id, date, [patientId+date]',
      payments: 'id, date, [studioId+date]',
      ecm: 'id, date',
      deadlines: 'id, due',
      docs: 'id, date',
      conflicts: 'id, [tbl+recordId], status',
      graves: '[tbl+id], at',
      recovery: 'id, seq',
      recoveryRows: '++n, snap, [snap+tbl]',
    })
    await old.table('settings').put({ id: 'app', theme: 'qa23' })
    await old.table('outbox').put({ tbl: 'patients', id: 'p-x', at: '2026-12-22T10:00:00.000Z' })
    old.close()
    const store = createDexieStore({ dbName: name, fastKdfForTests: true })
    await store.db.open()
    expect(store.db.verno).toBeGreaterThanOrEqual(8)
    expect(await store.db.table('settings').get('app')).toMatchObject({ theme: 'qa23' })
    expect(await store.db.table('outbox').count()).toBe(1)
    for (const t of CHAIR_TABLES) expect(await store.db.table(t).count()).toBe(0)
  })

  it('le tabelle della seduta NON sono tabelle sincronizzate', () => {
    for (const t of CHAIR_TABLES) expect(SYNC_TABLES).not.toContain(t)
  })
})

describe('Fase 2 · cifratura per riga e colonne in chiaro', () => {
  it('una seduta salvata: id = visitId, solo colonne in chiaro minime, payload v1. senza testo leggibile', async () => {
    const env = await openEnv(qa)
    const { ref, patient } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Sanguinamento al sondaggio zona kvsegreto' })
    await env.m.add(ref, { text: 'Ricordarmi zqprivato del corso', visibility: 'personale' })
    const rows = await env.rows('chairSessions')
    expect(rows).toHaveLength(1)
    const row = rows[0]
    expect(row.id).toBe(ref.visitId)
    expect(row.patientId).toBe(ref.patientId)
    for (const k of Object.keys(row)) expect(SESSION_PLAIN, `colonna in chiaro non prevista: ${k}`).toContain(k)
    expect(typeof row.owner === 'string' && row.owner.length > 0, 'owner assente').toBe(true)
    expect(String(row.payload)).toMatch(/^v1\./)
    const plain = JSON.stringify(row)
    for (const s of ['kvsegreto', 'zqprivato', 'Sanguinamento', patient.firstName, patient.lastName, 'tastiera', 'personale']) expect(plain).not.toContain(s)
    // AAD tabella:id:v1, DEK del vault: la riga si apre con la chiave dello store e contiene la seduta intera.
    const secret = await env.decrypt('chairSessions', row)
    const txt = JSON.stringify(secret)
    expect(txt).toContain('kvsegreto')
    expect(txt).toContain('zqprivato')
  })

  it('la riga non si apre con l\'AAD di un\'altra riga (niente scambio di payload tra sedute)', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 2)
    await env.m.start(a.ref)
    await env.m.start(b.ref)
    await env.m.add(a.ref, { text: 'Placca abbondante' })
    const rows = await env.rows('chairSessions')
    const ra = rows.find((r) => r.id === a.ref.visitId)!
    await expect(env.decrypt('chairSessions', { ...ra, id: b.ref.visitId })).rejects.toBeTruthy()
    await expect(env.decrypt('visits', ra)).rejects.toBeTruthy()
  })

  it('payload scambiato fra due righe sul disco: la seduta non viene letta come se fosse dell\'altra visita', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 2)
    await env.m.start(a.ref)
    await env.m.start(b.ref)
    await env.m.add(a.ref, { text: 'Appunto di A kvaaaa' })
    await env.m.add(b.ref, { text: 'Appunto di B kvbbbb' })
    const t = env.store.db.table('chairSessions')
    const ra = await t.get(a.ref.visitId)
    const rb = await t.get(b.ref.visitId)
    await t.put({ ...rb, payload: ra.payload })
    const env2 = await env.reload()
    const got = await env2.m.get(b.ref.visitId).catch(() => undefined)
    expect(JSON.stringify(got ?? '')).not.toContain('kvaaaa')
  })

  it('bozze: colonne in chiaro minime e payload cifrato', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const drafts = await env.drafts()
    await drafts.save(ref, { id: 'd-qa-1', visitId: ref.visitId, patientId: ref.patientId, version: 1, status: 'in_corso', items: [{ text: 'kvbozza' }], createdAt: 1 })
    const rows = await env.rows('chairDrafts')
    expect(rows).toHaveLength(1)
    for (const k of Object.keys(rows[0])) expect(DRAFT_PLAIN, `colonna in chiaro non prevista: ${k}`).toContain(k)
    expect(String(rows[0].payload)).toMatch(/^v1\./)
    expect(JSON.stringify(rows[0])).not.toContain('kvbozza')
    expect(typeof rows[0].owner === 'string' && rows[0].owner.length > 0).toBe(true)
  })
})

describe('Fase 2 · owner', () => {
  it('righe di un altro owner non si leggono mai (get, list, unfinished), nemmeno dopo la ricarica', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 2)
    await env.m.start(a.ref)
    await env.m.start(b.ref)
    await env.m.add(a.ref, { text: 'Seduta mia' })
    await env.m.add(b.ref, { text: 'Seduta altrui kvaltrui' })
    await env.store.db.table('chairSessions').update(b.ref.visitId, { owner: 'owner-di-un-altro-account' })
    await env.store.db.table('chairNotes').delete(b.ref.visitId) // la copia era di questa agenda
    const env2 = await env.reload()
    expect(await env2.m.get(b.ref.visitId)).toBeUndefined()
    expect((await env2.m.list()).map((s) => s.visitId)).toEqual([a.ref.visitId])
    expect((await env2.m.unfinished()).map((u) => u.visitId)).toEqual([a.ref.visitId])
    expect(live(await env2.m.get(a.ref.visitId)).map((s) => s.text)).toEqual(['Seduta mia'])
  })

  it('bozze di un altro owner non compaiono', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const drafts = await env.drafts()
    await drafts.save(ref, { id: 'd-own-1', visitId: ref.visitId, patientId: ref.patientId, version: 1, status: 'in_corso', items: [], createdAt: 1 })
    await env.store.db.table('chairDrafts').toCollection().modify({ owner: 'owner-di-un-altro-account' })
    expect(await drafts.latest(ref)).toBeFalsy()
    expect(await drafts.list(ref)).toEqual([])
  })

  it('la stessa agenda riaperta (stessa frase) vede le sue sedute: l\'owner è stabile fra le ricariche', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Lucidatura' })
    const owner1 = (await env.rows('chairSessions'))[0].owner
    const env2 = await env.reload()
    expect(PASSPHRASE).toBeTruthy()
    expect((await env2.rows('chairSessions'))[0].owner).toBe(owner1)
    expect(live(await env2.m.get(ref.visitId)).map((s) => s.text)).toEqual(['Lucidatura'])
  })
})

describe('Fase 2 · nessun audio', () => {
  it('il payload della seduta non contiene audio, blob o byte', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Dettato a voce', source: 'voce-locale' })
    const secret = await env.decrypt('chairSessions', (await env.rows('chairSessions'))[0])
    const keys: string[] = []
    const walk = (o: unknown) => {
      if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) {
        keys.push(k)
        expect(v instanceof Uint8Array || v instanceof ArrayBuffer || (typeof Blob !== 'undefined' && v instanceof Blob), `byte in ${k}`).toBe(false)
        walk(v)
      }
    }
    walk(secret)
    expect(keys.filter((k) => /audio|blob|wav|webm|mp3|m4a|pcm|recording|registrazione/i.test(k))).toEqual([])
  })
})
