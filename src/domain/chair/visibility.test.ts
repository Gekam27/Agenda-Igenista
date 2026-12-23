/// <reference types="vite/client" />
/**
 * Visibilità degli appunti (decisione di Mario, 22/12/2026): gli appunti "Solo personale" sono SEMPRE esclusi
 * dalla documentazione per lo studio e per il paziente. Test di isolamento nel dominio, indipendenti dalla UI.
 * Dati esclusivamente sintetici.
 */
import { describe, expect, it } from 'vitest'
import { Anonymizer, visitText } from '../aiExport'
import type { Visit } from '../../data/types'
import { ChairSessionManager, InMemoryChairRepository } from './manager'
import { CHAIR_UI_FILES, KNOWN_CHAIR_FILES, checkChairIsolation } from './testing/importGuard'
import {
  activeSegments,
  addSegment,
  clinicalSegments,
  closeSession,
  createSession,
  editSegment,
  findSegment,
  forThirdParties,
  joinedText,
  normalizeSession,
  notesForVisit,
  pauseSession,
  personalSegments,
  personalText,
  redictateSegment,
  redo,
  removeSegment,
  reorderSegments,
  restoreSegment,
  resumeSession,
  setSegmentVisibility,
  undo,
  type ChairSession,
  type SessionRef,
} from './session'
import { ChairError, type DictationResult, type Visibility } from './types'

const REF: SessionRef = { visitId: 'v-vis', patientId: 'p-sint-1' }
const T0 = 2_000_000

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const x of Object.values(v as Record<string, unknown>)) deepFreeze(x)
  }
  return v
}

function base(): ChairSession {
  let s = createSession(REF.visitId, REF.patientId, T0)
  s = addSegment(s, REF, { id: 'c1', text: 'Placca interprossimale 36', source: 'tastiera' }, T0 + 1)
  s = addSegment(s, REF, { id: 'p1', text: 'PERSONALE-ALFA chiamare il laboratorio', source: 'tastiera', visibility: 'personale' }, T0 + 2)
  s = addSegment(s, REF, { id: 'c2', text: 'Sanguinamento al sondaggio 16', source: 'tastiera' }, T0 + 3)
  return deepFreeze(s)
}

describe('visibilità: modello e composizione', () => {
  it('predefinito clinico; la visibilità è registrata su appunto e prima versione', () => {
    const s = base()
    expect(findSegment(s, 'c1')!.visibility).toBe('clinico')
    expect(findSegment(s, 'p1')!.visibility).toBe('personale')
    expect(findSegment(s, 'p1')!.versions[0]).toMatchObject({ reason: 'creato', visibility: 'personale' })
  })

  it('joinedText, notesForVisit e forThirdParties escludono i personali; personalText li contiene', () => {
    const s = base()
    expect(joinedText(s)).toBe('Placca interprossimale 36\nSanguinamento al sondaggio 16')
    expect(notesForVisit(s)).toBe(joinedText(s))
    const v = forThirdParties(s)
    expect(v.text).toBe(joinedText(s))
    expect(v.segments.map((x) => x.id)).toEqual(['c1', 'c2'])
    expect(Object.keys(v.segments[0]).sort()).toEqual(['id', 'seq', 'text']) // niente cronologia né provenienza
    expect(Object.isFrozen(v) && Object.isFrozen(v.segments) && Object.isFrozen(v.segments[0])).toBe(true)
    expect(JSON.stringify(v)).not.toContain('PERSONALE-ALFA')
    expect(personalText(s)).toBe('PERSONALE-ALFA chiamare il laboratorio')
    expect(clinicalSegments(s).map((x) => x.id)).toEqual(['c1', 'c2'])
    expect(personalSegments(s).map((x) => x.id)).toEqual(['p1'])
  })

  it('valori sconosciuti di visibilità: rifiutati in ingresso, trattati come personali in uscita (fail closed)', () => {
    const s = base()
    expect(() => addSegment(s, REF, { id: 'x', text: 'X', source: 'tastiera', visibility: 'pubblico' as Visibility }, T0)).toThrow(/Visibilità/)
    expect(() => setSegmentVisibility(s, REF, 'c1', 'boh' as Visibility, T0)).toThrow(/Visibilità/)
    // Seduta corrotta (es. dati futuri senza il campo): l'appunto senza visibilità non esce verso terzi.
    const corrupt = { ...s, segments: s.segments.map((x) => (x.id === 'c1' ? { ...x, visibility: undefined as unknown as Visibility } : x)) }
    expect(joinedText(corrupt)).toBe('Sanguinamento al sondaggio 16')
    expect(personalText(corrupt)).toContain('Placca interprossimale 36')
  })

  it('doppia pressione: stesso id e contenuto ma visibilità diversa → id-duplicato (mai perdere l\'intenzione "personale")', () => {
    const s = base()
    expect(addSegment(s, REF, { id: 'p1', text: 'PERSONALE-ALFA chiamare il laboratorio', source: 'tastiera', visibility: 'personale' }, T0 + 9)).toBe(s)
    expect(() => addSegment(s, REF, { id: 'p1', text: 'PERSONALE-ALFA chiamare il laboratorio', source: 'tastiera' }, T0 + 9)).toThrow(ChairError)
  })
})

describe('visibilità: riclassificazione, correzioni, cronologia, annullamenti', () => {
  it('setSegmentVisibility: annullabile, idempotente, tracciata in versions, ammessa in pausa e nel cestino', () => {
    let s = base()
    expect(setSegmentVisibility(s, REF, 'c1', 'clinico', T0 + 10)).toBe(s) // nessun effetto
    s = deepFreeze(setSegmentVisibility(s, REF, 'c1', 'personale', T0 + 10))
    const c1 = findSegment(s, 'c1')!
    expect(c1.visibility).toBe('personale')
    expect(c1.text).toBe('Placca interprossimale 36')
    expect(c1.versions.at(-1)).toMatchObject({ reason: 'riclassificato', visibility: 'personale', text: 'Placca interprossimale 36' })
    expect(joinedText(s)).toBe('Sanguinamento al sondaggio 16')
    expect(s.undo.at(-1)!.kind).toBe('riclassificazione')

    const u = deepFreeze(undo(s, REF, T0 + 11))
    expect(findSegment(u, 'c1')!.visibility).toBe('clinico')
    expect(findSegment(u, 'c1')!.versions.at(-1)).toMatchObject({ reason: 'annullato', visibility: 'clinico' })
    expect(joinedText(u)).toBe(joinedText(base()))
    const r = redo(u, REF, T0 + 12)
    expect(findSegment(r, 'c1')!.visibility).toBe('personale')
    expect(findSegment(r, 'c1')!.versions.at(-1)).toMatchObject({ reason: 'ripristinato', visibility: 'personale' })

    const paused = pauseSession(base(), REF, T0 + 20)
    expect(findSegment(setSegmentVisibility(paused, REF, 'p1', 'clinico', T0 + 21), 'p1')!.visibility).toBe('clinico')
    const trashed = removeSegment(base(), REF, 'c1', T0 + 20)
    const reclassified = setSegmentVisibility(trashed, REF, 'c1', 'personale', T0 + 21)
    expect(joinedText(restoreSegment(reclassified, REF, 'c1', T0 + 22))).not.toContain('Placca')
  })

  it('errori: seduta chiusa, paziente diverso, appunto inesistente', () => {
    const s = base()
    const code = (fn: () => unknown) => {
      try {
        fn()
      } catch (e) {
        return (e as ChairError).code
      }
    }
    expect(code(() => setSegmentVisibility(closeSession(s, REF, T0 + 5), REF, 'c1', 'personale', T0 + 6))).toBe('seduta-chiusa')
    expect(code(() => setSegmentVisibility(s, { ...REF, patientId: 'p-altro' }, 'c1', 'personale', T0 + 6))).toBe('paziente-diverso')
    expect(code(() => setSegmentVisibility(s, REF, 'nessuno', 'personale', T0 + 6))).toBe('appunto-inesistente')
  })

  it('modifica e ridettatura conservano la visibilità personale (anche nelle nuove versioni)', () => {
    let s = base()
    s = editSegment(s, REF, 'p1', { text: 'PERSONALE-ALFA chiamare il laboratorio domani' }, T0 + 10)
    s = redictateSegment(s, REF, 'p1', { text: 'PERSONALE-ALFA ordinare le frese', source: 'voce-locale', engine: 'webspeech-local' }, T0 + 11)
    const p1 = findSegment(s, 'p1')!
    expect(p1.visibility).toBe('personale')
    expect(p1.versions.map((v) => v.visibility)).toEqual(['personale', 'personale', 'personale'])
    expect(joinedText(s)).not.toContain('PERSONALE-ALFA')
    s = undo(undo(s, REF, T0 + 12), REF, T0 + 13)
    expect(findSegment(s, 'p1')!.visibility).toBe('personale')
    expect(findSegment(s, 'p1')!.text).toBe('PERSONALE-ALFA chiamare il laboratorio')
    expect(joinedText(s)).not.toContain('PERSONALE-ALFA')
  })

  it('riclassificato personale → la sua cronologia clinica non esce (forThirdParties non porta versions)', () => {
    let s = base()
    s = editSegment(s, REF, 'c1', { text: 'Placca 36 PERSONALE-BETA' }, T0 + 10)
    s = setSegmentVisibility(s, REF, 'c1', 'personale', T0 + 11)
    s = editSegment(s, REF, 'c1', { text: 'Solo per me PERSONALE-BETA' }, T0 + 12)
    expect(JSON.stringify(forThirdParties(s))).not.toContain('PERSONALE-BETA')
    expect(JSON.stringify(forThirdParties(s))).not.toContain('Placca interprossimale 36')
  })
})

describe('visibilità: ChairSessionManager', () => {
  function setup() {
    let t = 1_000
    let n = 0
    return new ChairSessionManager({ repo: new InMemoryChairRepository(), now: () => ++t, newId: () => `id-${++n}` })
  }
  const result = (runId: string, text: string, at = 5_000): DictationResult => ({
    text,
    engine: 'webspeech-local',
    processing: 'dichiarato-dal-browser',
    incomplete: false,
    runId,
    at,
  })

  it('segments.add/setVisibility, joinedText/notesForVisit/forThirdParties/personalText', async () => {
    const m = setup()
    await m.start(REF.visitId, REF.patientId)
    await m.segments.add(REF, { id: 'a', text: 'Tartaro sopragengivale', source: 'tastiera' })
    await m.segments.add(REF, { id: 'b', text: 'PERSONALE-GAMMA comprare guanti', source: 'tastiera', visibility: 'personale' })
    expect(await m.joinedText(REF.visitId)).toBe('Tartaro sopragengivale')
    expect(await m.notesForVisit(REF.visitId)).toBe('Tartaro sopragengivale')
    expect((await m.forThirdParties(REF.visitId))!.text).toBe('Tartaro sopragengivale')
    expect(await m.personalText(REF.visitId)).toBe('PERSONALE-GAMMA comprare guanti')
    const seg = await m.segments.setVisibility(REF, 'a', 'personale')
    expect(seg.visibility).toBe('personale')
    expect(await m.notesForVisit(REF.visitId)).toBe('')
    await m.undo(REF)
    expect(await m.notesForVisit(REF.visitId)).toBe('Tartaro sopragengivale')
    expect(await m.forThirdParties('inesistente')).toBeUndefined()
    expect(await m.personalText('inesistente')).toBe('')
  })

  it('dettatura "personale": la corsa porta la visibilità; predefinito clinico', async () => {
    const m = setup()
    await m.start(REF.visitId, REF.patientId)
    const personal = await m.beginDictation(REF.visitId, REF.patientId, { visibility: 'personale' })
    expect(m.getRun(personal)!.visibility).toBe('personale')
    const o1 = await m.deliverDictation(result(personal, 'PERSONALE-DELTA richiamare la collega'))
    expect(o1.ok && o1.segment.visibility).toBe('personale')
    const clinical = m.beginDictationSync(REF.visitId, REF.patientId)
    expect(m.getRun(clinical)!.visibility).toBe('clinico')
    const o2 = await m.deliverDictation(result(clinical, 'Gengiva arrossata', 6_000))
    expect(o2.ok && o2.segment.visibility).toBe('clinico')
    // Un risultato in ritardo della corsa personale resta personale.
    const o3 = await m.deliverDictation(result(personal, 'PERSONALE-DELTA seconda frase', 7_000))
    expect(o3.ok && o3.segment.visibility).toBe('personale')
    expect(await m.joinedText(REF.visitId)).toBe('Gengiva arrossata')
    const sync = m.beginDictationSync(REF.visitId, REF.patientId, { visibility: 'personale' })
    expect(m.getRun(sync)!.visibility).toBe('personale')
    expect(() => m.beginDictationSync(REF.visitId, REF.patientId, { visibility: 'x' as Visibility })).toThrow(/Visibilità/)
  })
})

/** Generatore pseudo-casuale con seme (mulberry32): le esecuzioni sono ripetibili. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('visibilità: proprietà con sequenze casuali (seme fisso)', () => {
  const MARK = 'ZQXPRIV'
  const SEEDS = [1, 7, 42, 2026, 31337, 99991]

  for (const seed of SEEDS) {
    it(`seme ${seed}: un testo personale non compare mai in joinedText/forThirdParties/notesForVisit`, () => {
      const rnd = prng(seed)
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
      let s = createSession(REF.visitId, REF.patientId, T0)
      let now = T0
      let n = 0
      // Il testo di un appunto personale porta il marcatore; quello di un clinico mai.
      const textFor = (vis: Visibility, k: number) => (vis === 'personale' ? `${MARK}-${k} nota privata` : `Clinico ${k} placca`)
      for (let step = 0; step < 400; step++) {
        now += 1 + Math.floor(rnd() * 3)
        const ids = s.segments.map((x) => x.id)
        const action = pick(['add', 'add', 'edit', 'redictate', 'reclass', 'undo', 'redo', 'remove', 'restore', 'reorder', 'pause'] as const)
        try {
          if (action === 'add' || ids.length === 0) {
            const vis: Visibility = rnd() < 0.4 ? 'personale' : 'clinico'
            n += 1
            s = addSegment(s, REF, { id: `s${n}`, text: textFor(vis, n), source: rnd() < 0.5 ? 'tastiera' : 'voce-locale', visibility: vis }, now)
          } else if (action === 'edit' || action === 'redictate') {
            const seg = findSegment(s, pick(ids))!
            n += 1
            const text = textFor(seg.visibility, n)
            s =
              action === 'edit'
                ? editSegment(s, REF, seg.id, { text }, now)
                : redictateSegment(s, REF, seg.id, { text, source: 'voce-locale', engine: 'webspeech-local' }, now)
          } else if (action === 'reclass') {
            const seg = findSegment(s, pick(ids))!
            // Riclassificare a clinico un appunto col marcatore: prima se ne cambia il testo (come farebbe l'igienista).
            if (seg.visibility === 'personale') {
              n += 1
              s = editSegment(s, REF, seg.id, { text: textFor('clinico', n) }, now)
              s = setSegmentVisibility(s, REF, seg.id, 'clinico', now)
            } else {
              s = setSegmentVisibility(s, REF, seg.id, 'personale', now)
              n += 1
              s = editSegment(s, REF, seg.id, { text: textFor('personale', n) }, now)
            }
          } else if (action === 'undo') s = undo(s, REF, now)
          else if (action === 'redo') s = redo(s, REF, now)
          else if (action === 'remove') s = removeSegment(s, REF, pick(ids), now)
          else if (action === 'restore') s = restoreSegment(s, REF, pick(ids), now)
          else if (action === 'reorder') {
            const order = activeSegments(s).map((x) => x.id)
            for (let i = order.length - 1; i > 0; i--) {
              const j = Math.floor(rnd() * (i + 1))
              ;[order[i], order[j]] = [order[j], order[i]]
            }
            s = reorderSegments(s, REF, order, now)
          } else if (action === 'pause') s = s.status === 'attiva' ? pauseSession(s, REF, now) : resumeSession(s, REF, now)
        } catch (e) {
          if (!(e instanceof ChairError)) throw e
        }
        // Invarianti a OGNI passo.
        const out = [joinedText(s), notesForVisit(s), JSON.stringify(forThirdParties(s))]
        for (const o of out) expect(o, `passo ${step} (${action})`).not.toContain(MARK)
        for (const seg of activeSegments(s)) {
          if (seg.text.includes(MARK)) {
            expect(seg.visibility, `passo ${step}: testo marcato ma clinico`).toBe('personale')
            expect(personalText(s)).toContain(seg.text)
          }
          // La cronologia è tracciabile: l'ultima versione porta sempre la visibilità corrente.
          expect(seg.versions.at(-1)!.visibility, `passo ${step}: cronologia`).toBe(seg.visibility)
        }
      }
      expect(n).toBeGreaterThan(20)
    })
  }
})

describe('visibilità: Visit.notes ed esportazioni ricevono solo il testo clinico', () => {
  it('Visit.notes composto da notesForVisit → export AI senza appunti personali', () => {
    const s = base()
    const visit = { id: 'vis-1', patientId: REF.patientId, date: '2026-12-22', notes: notesForVisit(s) } as Visit
    const text = visitText(visit, new Anonymizer(), { studios: new Map(), treatments: new Map() })
    expect(text).toContain('Placca interprossimale 36')
    expect(text).not.toContain('PERSONALE-ALFA')
  })
})

describe('visibilità: revisione indipendente', () => {
  function setup() {
    let t = 1_000
    let n = 0
    return new ChairSessionManager({ repo: new InMemoryChairRepository(), now: () => ++t, newId: () => `id-${++n}` })
  }
  const res = (runId: string, text: string): DictationResult => ({
    text,
    engine: 'webspeech-local',
    processing: 'dichiarato-dal-browser',
    incomplete: false,
    runId,
    at: 9_000,
  })

  it('#1 ogni rifiuto di deliverDictation porta la visibilità della corsa (sconosciuta → personale)', async () => {
    const m = setup()
    await m.start(REF.visitId, REF.patientId)
    const run = await m.beginDictation(REF.visitId, REF.patientId, { visibility: 'personale' })
    const clin = await m.beginDictation(REF.visitId, REF.patientId)
    await m.pause(REF)
    const o1 = await m.deliverDictation(res(run, 'PERSONALE-EPS in pausa'))
    expect(o1.ok).toBe(false)
    expect(!o1.ok && o1.code).toBe('seduta-in-pausa')
    expect(!o1.ok && o1.visibility).toBe('personale')
    const o2 = await m.deliverDictation(res(clin, 'Clinico in pausa'))
    expect(!o2.ok && o2.visibility).toBe('clinico')
    const o3 = await m.deliverDictation(res('nessuna-corsa', 'testo orfano'))
    expect(!o3.ok && o3.code).toBe('corsa-sconosciuta')
    expect(!o3.ok && o3.visibility).toBe('personale')
    await m.resume(REF)
    await m.close(REF)
    const o4 = await m.deliverDictation(res(run, 'PERSONALE-EPS dopo chiusura'))
    expect(!o4.ok && o4.code).toBe('seduta-chiusa')
    expect(!o4.ok && o4.visibility).toBe('personale')
    // errore-salvataggio: il repository lancia.
    const repo = new InMemoryChairRepository()
    const m2 = new ChairSessionManager({ repo, now: () => 5, newId: (() => { let k = 0; return () => `k${++k}` })() })
    await m2.start(REF.visitId, REF.patientId)
    const r2 = await m2.beginDictation(REF.visitId, REF.patientId, { visibility: 'personale' })
    repo.put = async () => {
      throw new Error('quota')
    }
    const o5 = await m2.deliverDictation(res(r2, 'PERSONALE-EPS quota'))
    expect(!o5.ok && o5.code).toBe('errore-salvataggio')
    expect(!o5.ok && o5.visibility).toBe('personale')
  })

  it('#1 riproporre il testo rifiutato con la sua visibilità non lo fa uscire', async () => {
    const m = setup()
    await m.start(REF.visitId, REF.patientId)
    const run = await m.beginDictation(REF.visitId, REF.patientId, { visibility: 'personale' })
    await m.pause(REF)
    const o = await m.deliverDictation(res(run, 'PERSONALE-EPS riproposto'))
    if (o.ok) throw new Error('atteso rifiuto')
    await m.segments.add(REF, { text: o.text, source: 'tastiera', visibility: o.visibility })
    expect(await m.notesForVisit(REF.visitId)).toBe('')
    expect(await m.personalText(REF.visitId)).toBe('PERSONALE-EPS riproposto')
  })

  it('#3 forThirdParties rinumera 0..n-1: le posizioni non rivelano appunti nascosti', () => {
    const v = forThirdParties(base())
    expect(v.segments.map((x) => x.seq)).toEqual([0, 1])
  })

  it('#4 createSession marca schema 2; normalizeSession: legacy senza schema → clinico, schema 2 resta fail-safe', () => {
    const s = base()
    expect(s.schema).toBe(2)
    expect(normalizeSession(s)).toBe(s)
    const strip = <T extends object>(o: T): T => {
      const c = { ...o } as Record<string, unknown>
      delete c.visibility
      if (Array.isArray(c.versions)) c.versions = (c.versions as object[]).map(strip)
      return c as T
    }
    const legacyRaw = { ...s, segments: s.segments.map(strip), undo: [], redo: [] } as Record<string, unknown>
    delete legacyRaw.schema
    const legacy = normalizeSession(legacyRaw)
    expect(legacy.schema).toBe(2)
    expect(legacy.segments.every((x) => x.visibility === 'clinico' && x.versions.every((v) => v.visibility === 'clinico'))).toBe(true)
    // Anche gli appunti nelle pile di annullamento vengono normalizzati.
    const withOps = { ...legacyRaw, undo: [{ kind: 'aggiunta', at: 1, segment: strip(s.segments[0]) }] }
    const n2 = normalizeSession(withOps)
    expect(n2.undo[0].kind === 'aggiunta' && n2.undo[0].segment.visibility).toBe('clinico')
    // Sessione schema 2 con campo mancante: NON si inventa 'clinico' (resta escluso verso terzi).
    const broken = { ...s, segments: s.segments.map((x) => (x.id === 'c1' ? strip(x) : x)) }
    const nb = normalizeSession(broken)
    expect(joinedText(nb)).not.toContain('Placca interprossimale 36')
    expect(() => normalizeSession({ visitId: 'x' })).toThrow()
  })
})

describe('visibilità: guardia sugli import (nessuna uscita verso terzi legge la seduta)', () => {
  // TUTTE le sorgenti dell'app e del server MCP. La guardia decide da sola cosa è interno al motore.
  const app = import.meta.glob(['/src/**/*.{ts,tsx,js,jsx,mjs,cjs,mts}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const mcp = import.meta.glob(['/mcp/src/**/*.{ts,tsx,js,mjs}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

  it('le sorgenti sono state trovate (la guardia non è vuota)', () => {
    for (const f of ['/src/domain/aiExport.ts', '/src/share/patientPdf.ts', '/src/share/link.ts', '/src/domain/brief.ts', '/src/domain/chair/session.ts'])
      expect(Object.keys(app)).toContain(f)
    expect(Object.keys(mcp).length).toBeGreaterThan(3)
  })

  it('il codice reale non viola la guardia', () => {
    expect(checkChairIsolation({ ...app, ...mcp }, { allowed: CHAIR_UI_FILES })).toEqual([])
  })

  it('le schermate autorizzate esistono e non esportano né inviano nulla', () => {
    for (const f of CHAIR_UI_FILES) {
      expect(Object.keys(app), f).toContain(f)
      expect(app[f], f).not.toMatch(/from '[^']*(?:\/share\/|\/sync\/|aiExport|\/brief)|\bfetch\(|sendBeacon|XMLHttpRequest/)
    }
  })

  it('l\'elenco dei file interni conosciuti corrisponde ai file presenti (nessun file interno sparito)', () => {
    for (const f of KNOWN_CHAIR_FILES) expect(Object.keys(app), f).toContain(f)
  })

  it('i moduli di esportazione (AI, giornale, PDF, link, consegna, MCP) non importano nulla da domain/chair', () => {
    const exportFiles = Object.entries({ ...app, ...mcp }).filter(
      ([f]) => /^\/(src\/domain\/(aiExport|brief|giornale|recap)|src\/share\/|mcp\/src\/)/.test(f) && !/\.test\./.test(f),
    )
    expect(exportFiles.length).toBeGreaterThan(8)
    for (const [f, src] of exportFiles) expect(/domain\/chair/.test(src), f).toBe(false)
  })

  describe('sonde sintetiche: ogni scorciatoia viene presa', () => {
    const probes: [string, string, string][] = [
      ['relativo con ./..', '/src/domain/zz/probe.ts', "import { activeSegments } from './../chair/session'"],
      ['relativo con estensione .ts', '/src/domain/zz/probe.ts', "import { createSession } from '../chair/session.ts'"],
      ['estensione .js', '/src/share/probe.ts', "import { createSession } from '../domain/chair/session.js'"],
      ['estensione .mjs da file .mjs', '/src/share/probe.mjs', "import { createSession } from '../domain/chair/manager.mjs'"],
      ['import dinamico', '/src/share/probe.tsx', "const m = await import('../domain/chair/manager')"],
      ['import dinamico con template', '/src/share/probe.ts', 'const m = await import(`../domain/chair/manager`)'],
      ['import dinamico non letterale', '/src/share/probe.ts', "const p = '../domain/chair/' + 'session'; const m = await import(p)"],
      ['riesportazione', '/src/domain/reexport.ts', "export { joinedText } from './chair/session'"],
      ['riesportazione *', '/src/domain/reexport.ts', "export * from './chair/manager'"],
      ['import di tipo', '/src/domain/zz/probe.ts', "import type { ChairOp } from '../chair/session'"],
      ['alias @/', '/src/pages/Probe.tsx', "import { forThirdParties } from '@/domain/chair/session'"],
      ['percorso assoluto /src', '/src/pages/Probe.tsx', "import { forThirdParties } from '/src/domain/chair/session'"],
      ['require', '/src/share/probe.js', "const s = require('../domain/chair/session')"],
      ['import.meta.glob', '/src/share/probe.ts', "const all = import.meta.glob('../domain/chair/*.ts')"],
      ['MCP', '/mcp/src/probe.ts', "import { createSession } from '../../src/domain/chair/session'"],
      ['index della cartella', '/src/share/probe.ts', "import * as chair from '../domain/chair'"],
      ['nuovo file DENTRO chair non censito', '/src/domain/chair/export.ts', "import { activeSegments } from './session'\nexport const x = activeSegments"],
      ['identificatore activeSegments', '/src/share/probe.ts', 'const t = activeSegments(s)'],
      ['identificatore personalSegments', '/src/share/probe.ts', 'const t = personalSegments(s)'],
      ['identificatore personalText', '/src/share/probe.ts', 'const t = personalText(s)'],
      ['accesso a .versions', '/src/share/probe.ts', 'const v = seg.versions.map((x) => x.text)'],
      ['accesso a rawText', '/src/share/probe.ts', 'const r = seg.rawText'],
      ['tipo ChairSegment', '/src/share/probe.ts', 'let x: ChairSegment | undefined'],
    ]
    for (const [name, file, src] of probes) {
      it(name, () => {
        const v = checkChairIsolation({ [file]: src })
        expect(v.length, `${name}: ${src}`).toBeGreaterThan(0)
        expect(v[0].file).toBe(file)
      })
    }

    it('consentiti: dictation/types per la dettatura, file autorizzati, test, moduli esterni', () => {
      expect(checkChairIsolation({ '/src/ui/useDictation.ts': "import { DictationController } from '../domain/chair/dictation'\nimport type { DictationResult } from '../domain/chair/types'" })).toEqual([])
      expect(checkChairIsolation({ '/src/pages/Chair.tsx': "import { activeSegments } from '../domain/chair/session'" }, { allowed: ['/src/pages/Chair.tsx'] })).toEqual([])
      expect(checkChairIsolation({ '/src/pages/Other.test.tsx': "import { activeSegments } from '../domain/chair/session'" })).toEqual([])
      expect(checkChairIsolation({ '/src/share/x.ts': "import { jsPDF } from 'jspdf'\nimport { a } from './session'" })).toEqual([])
      expect(checkChairIsolation({ '/src/domain/chair/session.ts': 'export function activeSegments() {}' })).toEqual([])
    })
  })
})
