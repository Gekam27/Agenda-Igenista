import { describe, expect, it, vi } from 'vitest'
import {
  ChairSessionManager,
  InMemoryChairRepository,
  sourceForDictation,
  type ChairRepository,
  type DeliveryOutcome,
} from './manager'
import { activeSegments, joinedText, type ChairSession, type SessionRef } from './session'
import { ChairError, type ChairErrorCode, type DictationResult } from './types'

// Dati esclusivamente sintetici.
const A: SessionRef = { visitId: 'v-a', patientId: 'p-bianchi-1' }
const B: SessionRef = { visitId: 'v-b', patientId: 'p-bianchi-2' } // omonimo di A: "Anna Bianchi"

function setup(repo: ChairRepository = new InMemoryChairRepository()) {
  let t = 1_000
  let n = 0
  const m = new ChairSessionManager({ repo, now: () => ++t, newId: () => `id-${++n}` })
  return { m, repo }
}

async function expectCode(p: Promise<unknown>, code: ChairErrorCode): Promise<void> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  )
  expect(e, `atteso ${code}`).toBeInstanceOf(ChairError)
  expect((e as ChairError).code).toBe(code)
}

const result = (runId: string, text: string, extra: Partial<DictationResult> = {}): DictationResult => ({
  text,
  engine: 'webspeech-local',
  processing: 'dichiarato-dal-browser',
  incomplete: false,
  runId,
  at: 5_000,
  ...extra,
})

function rejected(o: DeliveryOutcome): Extract<DeliveryOutcome, { ok: false }> {
  if (o.ok) throw new Error('atteso rifiuto')
  return o
}
function accepted(o: DeliveryOutcome): Extract<DeliveryOutcome, { ok: true }> {
  if (!o.ok) throw new Error(`atteso successo, ricevuto ${o.code}`)
  return o
}

/** Repository lento con ritardi variabili: fa emergere eventuali intrecci tra comandi concorrenti. */
class SlowRepo implements ChairRepository {
  private inner = new InMemoryChairRepository()
  private k = 0
  private delay() {
    this.k++
    return new Promise((r) => setTimeout(r, (this.k * 7) % 5))
  }
  async get(id: string) {
    await this.delay()
    return this.inner.get(id)
  }
  async put(s: ChairSession) {
    await this.delay()
    return this.inner.put(s)
  }
  async list() {
    return this.inner.list()
  }
}

describe('InMemoryChairRepository', () => {
  it('get/put/list e congelamento in profondità', async () => {
    const r = new InMemoryChairRepository()
    expect(await r.get('x')).toBeUndefined()
    const { m } = setup(r)
    await m.start(A.visitId, A.patientId)
    await m.segments.add(A, { text: 'Placca 20%', source: 'tastiera' })
    const s = (await r.get(A.visitId))!
    expect(Object.isFrozen(s)).toBe(true)
    expect(Object.isFrozen(s.segments[0].versions[0])).toBe(true)
    expect(() => {
      ;(s.segments as unknown as unknown[]).push(1)
    }).toThrow()
    expect((await r.list()).map((x) => x.visitId)).toEqual([A.visitId])
  })
})

describe('start / get / list', () => {
  it('crea, poi riprende la stessa seduta', async () => {
    const { m } = setup()
    const s1 = await m.start(A.visitId, A.patientId)
    expect(s1.status).toBe('attiva')
    await m.segments.add(A, { text: 'uno', source: 'tastiera' })
    const s2 = await m.start(A.visitId, A.patientId)
    expect(activeSegments(s2)).toHaveLength(1)
    expect(await m.get(A.visitId)).toBe(s2)
    expect(await m.get('nessuna')).toBeUndefined()
    expect(await m.list()).toHaveLength(1)
  })
  it('start della stessa visita con altro paziente → paziente-diverso', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    await expectCode(m.start(A.visitId, B.patientId), 'paziente-diverso')
  })
  it('doppia pressione su start: una sola seduta, una sola notifica', async () => {
    const { m } = setup()
    const l = vi.fn()
    m.subscribe(A.visitId, l)
    const [x, y] = await Promise.all([m.start(A.visitId, A.patientId), m.start(A.visitId, A.patientId)])
    expect(x).toBe(y)
    expect(l).toHaveBeenCalledTimes(1)
  })
  it('riprende anche una seduta in pausa o chiusa senza cambiarne lo stato', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    await m.pause(A)
    expect((await m.start(A.visitId, A.patientId)).status).toBe('in-pausa')
    await m.close(A)
    expect((await m.start(A.visitId, A.patientId)).status).toBe('chiusa')
  })
})

describe('comandi sugli appunti', () => {
  it('add/update/redictate/remove/restore/reorder/undo/redo/joinedText', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const a = await m.segments.add(A, { text: 'Tartaro sopragengivale', source: 'tastiera' })
    const b = await m.segments.add(A, { text: 'Placca 13%', source: 'voce-locale', engine: 'webspeech-local' })
    expect(a.id).toBe('id-1')
    expect(b.processing).toBe('dichiarato-dal-browser')
    const b2 = await m.segments.update(A, b.id, 'Placca 30%')
    expect(b2.versions.map((v) => v.reason)).toEqual(['creato', 'modificato'])
    const b3 = await m.segments.redictate(A, b.id, { text: 'Placca 31%', source: 'voce-locale', engine: 'webspeech-local' })
    expect(b3.versions).toHaveLength(3)
    const a2 = await m.segments.update(A, a.id, { text: 'Tartaro diffuso', source: 'frase-rapida' })
    expect(a2.source).toBe('frase-rapida')
    expect(await m.joinedText(A.visitId)).toBe('Tartaro diffuso\nPlacca 31%')
    await m.segments.reorder(A, [b.id, a.id])
    expect(await m.joinedText(A.visitId)).toBe('Placca 31%\nTartaro diffuso')
    expect((await m.segments.remove(A, a.id)).deleted).toBe(true)
    expect(await m.joinedText(A.visitId)).toBe('Placca 31%')
    expect((await m.segments.restore(A, a.id)).deleted).toBe(false)
    await m.undo(A) // ripristino
    await m.undo(A) // cancellazione
    expect(await m.joinedText(A.visitId)).toBe('Placca 31%\nTartaro diffuso')
    await m.redo(A)
    expect(await m.joinedText(A.visitId)).toBe('Placca 31%')
    expect(await m.joinedText('nessuna')).toBe('')
  })

  it('errori propagati come ChairError', async () => {
    const { m } = setup()
    await expectCode(m.segments.add(A, { text: 'x', source: 'tastiera' }), 'seduta-inesistente')
    await m.start(A.visitId, A.patientId)
    await expectCode(m.segments.add(A, { text: '  ', source: 'tastiera' }), 'testo-vuoto')
    await expectCode(m.segments.update(A, 'zz', 'x'), 'appunto-inesistente')
    await expectCode(m.segments.reorder(A, ['zz']), 'ordine-non-valido')
    await expectCode(m.undo(A), 'niente-da-annullare')
    await expectCode(m.redo(A), 'niente-da-ripristinare')
    await expectCode(m.segments.add({ visitId: A.visitId, patientId: B.patientId }, { text: 'x', source: 'tastiera' }), 'paziente-diverso')
  })

  it('un errore non blocca la coda', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const p1 = m.segments.add(A, { text: '', source: 'tastiera' })
    const p2 = m.segments.add(A, { text: 'ok', source: 'tastiera' })
    await expectCode(p1, 'testo-vuoto')
    expect((await p2).text).toBe('ok')
  })

  it('pausa: dettatura rifiutata, scrittura a mano consentita; ripresa', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    await m.pause(A)
    await expectCode(m.segments.add(A, { text: 'x', source: 'voce-locale' }), 'seduta-in-pausa')
    expect((await m.segments.add(A, { text: 'a mano', source: 'tastiera' })).text).toBe('a mano')
    expect((await m.resume(A)).status).toBe('attiva')
    expect((await m.segments.add(A, { text: 'voce', source: 'voce-locale' })).source).toBe('voce-locale')
  })

  it('seduta chiusa: tutto in sola lettura', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const a = await m.segments.add(A, { text: 'x', source: 'tastiera' })
    await m.close(A)
    await expectCode(m.segments.add(A, { text: 'y', source: 'tastiera' }), 'seduta-chiusa')
    await expectCode(m.segments.update(A, a.id, 'z'), 'seduta-chiusa')
    await expectCode(m.segments.remove(A, a.id), 'seduta-chiusa')
    await expectCode(m.pause(A), 'seduta-chiusa')
    await expectCode(m.undo(A), 'seduta-chiusa')
    expect((await m.close(A)).status).toBe('chiusa')
  })
})

describe('concorrenza e doppia pressione', () => {
  it('doppia pressione su add con lo stesso id: un solo appunto', async () => {
    const { m } = setup(new SlowRepo())
    await m.start(A.visitId, A.patientId)
    const [x, y] = await Promise.all([
      m.segments.add(A, { id: 'tap-1', text: 'Sondaggio', source: 'tastiera' }),
      m.segments.add(A, { id: 'tap-1', text: 'Sondaggio', source: 'tastiera' }),
    ])
    expect(x).toEqual(y)
    const s = (await m.get(A.visitId))!
    expect(s.segments).toHaveLength(1)
    expect(s.undo).toHaveLength(1)
  })

  it('20 comandi concorrenti con repository lento: nessuna perdita, ordine di chiamata rispettato', async () => {
    const { m } = setup(new SlowRepo())
    await m.start(A.visitId, A.patientId)
    await Promise.all(Array.from({ length: 20 }, (_, i) => m.segments.add(A, { text: `n${i}`, source: 'tastiera' })))
    const s = (await m.get(A.visitId))!
    expect(activeSegments(s).map((x) => x.text)).toEqual(Array.from({ length: 20 }, (_, i) => `n${i}`))
  })

  it('doppia pressione su remove/undo in gara: stato coerente', async () => {
    const { m } = setup(new SlowRepo())
    await m.start(A.visitId, A.patientId)
    const a = await m.segments.add(A, { text: 'x', source: 'tastiera' })
    await Promise.all([m.segments.remove(A, a.id), m.segments.remove(A, a.id)])
    let s = (await m.get(A.visitId))!
    expect(s.undo.map((o) => o.kind)).toEqual(['aggiunta', 'cancellazione'])
    const r = await Promise.allSettled([m.undo(A), m.undo(A), m.undo(A)])
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled', 'rejected'])
    s = (await m.get(A.visitId))!
    // undo dell'aggiunta: l'appunto va nel cestino, il testo resta (revisione finale #4)
    expect(s.segments.map((x) => [x.text, x.deleted])).toEqual([['x', true]])
  })

  it('sedute diverse non si bloccano a vicenda', async () => {
    const { m } = setup(new SlowRepo())
    await Promise.all([m.start(A.visitId, A.patientId), m.start(B.visitId, B.patientId)])
    await Promise.all([
      m.segments.add(A, { text: 'a', source: 'tastiera' }),
      m.segments.add(B, { text: 'b', source: 'tastiera' }),
    ])
    expect(await m.joinedText(A.visitId)).toBe('a')
    expect(await m.joinedText(B.visitId)).toBe('b')
  })
})

describe('subscribe', () => {
  it('notifica solo i cambiamenti della propria seduta, non le operazioni nulle', async () => {
    const { m } = setup()
    const la = vi.fn()
    const lb = vi.fn()
    const off = m.subscribe(A.visitId, la)
    m.subscribe(B.visitId, lb)
    await m.start(A.visitId, A.patientId)
    await m.start(B.visitId, B.patientId)
    await m.segments.add(A, { id: 'k', text: 'x', source: 'tastiera' })
    await m.segments.add(A, { id: 'k', text: 'x', source: 'tastiera' }) // nulla
    await m.pause(A)
    await m.pause(A) // nulla
    expect(la).toHaveBeenCalledTimes(3)
    expect(lb).toHaveBeenCalledTimes(1)
    expect(la.mock.calls.at(-1)![0].status).toBe('in-pausa')
    off()
    off()
    await m.resume(A)
    expect(la).toHaveBeenCalledTimes(3)
  })
  it('un ascoltatore che lancia non blocca il comando né gli altri', async () => {
    const { m } = setup()
    const ok = vi.fn()
    m.subscribe(A.visitId, () => {
      throw new Error('difettoso')
    })
    m.subscribe(A.visitId, ok)
    await m.start(A.visitId, A.patientId)
    expect(ok).toHaveBeenCalledTimes(1)
  })
})

describe('isolamento tra pazienti omonimi', () => {
  it('stesso nome, patientId diversi: gli appunti non passano da una seduta all’altra', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    await m.start(B.visitId, B.patientId)
    await m.segments.add(A, { text: 'Allergia al lattice', source: 'tastiera' })
    await m.segments.add(B, { text: 'Nessuna allergia', source: 'tastiera' })
    await expectCode(m.segments.add({ visitId: A.visitId, patientId: B.patientId }, { text: 'x', source: 'tastiera' }), 'paziente-diverso')
    await expectCode(m.segments.reorder({ visitId: B.visitId, patientId: A.patientId }, []), 'paziente-diverso')
    const sa = (await m.get(A.visitId))!
    const sb = (await m.get(B.visitId))!
    expect(joinedText(sa)).toBe('Allergia al lattice')
    expect(joinedText(sb)).toBe('Nessuna allergia')
    expect(sa.segments.every((x) => x.patientId === A.patientId && x.visitId === A.visitId)).toBe(true)
    expect(sb.segments.every((x) => x.patientId === B.patientId && x.visitId === B.visitId)).toBe(true)
  })
  it('un id di appunto di un’altra seduta non è raggiungibile', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    await m.start(B.visitId, B.patientId)
    const a = await m.segments.add(A, { text: 'x', source: 'tastiera' })
    await expectCode(m.segments.update(B, a.id, 'y'), 'appunto-inesistente')
    await expectCode(m.segments.remove(B, a.id), 'appunto-inesistente')
  })
})

describe('instradamento della dettatura', () => {
  it('sourceForDictation: locale solo se dichiarato dal browser', () => {
    expect(sourceForDictation({ processing: 'dichiarato-dal-browser' })).toBe('voce-locale')
    expect(sourceForDictation({ processing: 'server' })).toBe('voce-online')
    expect(sourceForDictation({ processing: 'sconosciuto' })).toBe('voce-online')
  })

  it('consegna alla seduta della corsa con provenienza e incomplete', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const run = await m.beginDictation(A.visitId, A.patientId)
    expect(m.activeRun()).toMatchObject({ runId: run, visitId: A.visitId, patientId: A.patientId })
    const o1 = accepted(await m.deliverDictation(result(run, 'Sanguinamento al sondaggio 12%')))
    expect(o1.segment).toMatchObject({ source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser', incomplete: false })
    expect(o1.duplicate).toBe(false)
    const o2 = accepted(
      await m.deliverDictation(result(run, 'tasca 5 mm', { engine: 'safari-online', processing: 'server', incomplete: true, at: 6_000 })),
    )
    expect(o2.segment).toMatchObject({ source: 'voce-online', engine: 'safari-online', processing: 'server', incomplete: true })
    expect(await m.joinedText(A.visitId)).toBe('Sanguinamento al sondaggio 12%\ntasca 5 mm')
  })

  it('stesso risultato consegnato due volte: un solo appunto', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const run = await m.beginDictation(A.visitId, A.patientId)
    const r = result(run, 'Placca 20%')
    const [x, y] = await Promise.all([m.deliverDictation(r), m.deliverDictation(r)])
    expect(accepted(x).segment.id).toBe(accepted(y).segment.id)
    expect([accepted(x).duplicate, accepted(y).duplicate]).toEqual([false, true])
    // stesso testo ma momento diverso: è un nuovo appunto (si può dire due volte la stessa cosa)
    accepted(await m.deliverDictation({ ...r, at: r.at + 1 }))
    expect(activeSegments((await m.get(A.visitId))!)).toHaveLength(2)
  })

  it('runId sconosciuto → corsa-sconosciuta con il testo', async () => {
    const { m } = setup()
    const o = rejected(await m.deliverDictation(result('mai-vista', 'Tasca 6 mm al 47')))
    expect(o.code).toBe('corsa-sconosciuta')
    expect(o.text).toBe('Tasca 6 mm al 47')
    expect(o.visitId).toBeUndefined()
  })

  it('cambio paziente durante la dettatura: i risultati in ritardo vanno alla seduta vecchia', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    await m.start(B.visitId, B.patientId)
    const runA = await m.beginDictation(A.visitId, A.patientId)
    accepted(await m.deliverDictation(result(runA, 'A: prima frase')))
    const runB = await m.beginDictation(B.visitId, B.patientId) // l'igienista passa a B
    expect(m.activeRun()!.runId).toBe(runB)
    expect(m.getRun(runA)!.endedAt).toBeDefined()
    // risultato in ritardo di A arriva DOPO l'avvio su B
    const late = accepted(await m.deliverDictation(result(runA, 'A: frase in ritardo', { at: 7_000 })))
    expect(late.visitId).toBe(A.visitId)
    expect(late.segment.patientId).toBe(A.patientId)
    accepted(await m.deliverDictation(result(runB, 'B: prima frase')))
    expect(await m.joinedText(A.visitId)).toBe('A: prima frase\nA: frase in ritardo')
    expect(await m.joinedText(B.visitId)).toBe('B: prima frase')
  })

  it('risultati dopo endDictation sono ancora accettati (C9: definitivi dopo lo stop)', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const run = await m.beginDictation(A.visitId, A.patientId)
    m.endDictation(run)
    m.endDictation(run)
    m.endDictation('sconosciuta')
    expect(m.activeRun()).toBeUndefined()
    accepted(await m.deliverDictation(result(run, 'ultimo frammento', { incomplete: true })))
    expect((await m.get(A.visitId))!.segments[0].incomplete).toBe(true)
  })

  it('seduta in pausa o chiusa: rifiuto con il testo, nessuna perdita, nessun appunto', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const run = await m.beginDictation(A.visitId, A.patientId)
    await m.pause(A)
    const p = rejected(await m.deliverDictation(result(run, 'detto durante la pausa')))
    expect(p).toMatchObject({ code: 'seduta-in-pausa', text: 'detto durante la pausa', visitId: A.visitId, patientId: A.patientId })
    expect(p.result.runId).toBe(run)
    await m.resume(A)
    await m.close(A)
    expect(m.activeRun()).toBeUndefined()
    const c = rejected(await m.deliverDictation(result(run, 'dopo la chiusura')))
    expect(c.code).toBe('seduta-chiusa')
    expect(c.text).toBe('dopo la chiusura')
    expect((await m.get(A.visitId))!.segments).toHaveLength(0)
  })

  it('testo vuoto → rifiuto testo-vuoto', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const run = await m.beginDictation(A.visitId, A.patientId)
    expect(rejected(await m.deliverDictation(result(run, '   '))).code).toBe('testo-vuoto')
  })

  it('beginDictation: errori di seduta', async () => {
    const { m } = setup()
    await expectCode(m.beginDictation(A.visitId, A.patientId), 'seduta-inesistente')
    await m.start(A.visitId, A.patientId)
    await expectCode(m.beginDictation(A.visitId, B.patientId), 'paziente-diverso')
    await m.pause(A)
    await expectCode(m.beginDictation(A.visitId, A.patientId), 'seduta-in-pausa')
    await m.close(A)
    await expectCode(m.beginDictation(A.visitId, A.patientId), 'seduta-chiusa')
    expect(m.activeRun()).toBeUndefined()
  })

  it('doppia pressione su "detta": l’ultima corsa è quella attiva, entrambe instradate', async () => {
    const { m } = setup(new SlowRepo())
    await m.start(A.visitId, A.patientId)
    await m.start(B.visitId, B.patientId)
    // risposte in disordine: la chiamata più recente vince comunque
    const [r1, r2] = await Promise.all([m.beginDictation(A.visitId, A.patientId), m.beginDictation(B.visitId, B.patientId)])
    expect(m.activeRun()!.runId).toBe(r2)
    expect(m.getRun(r1)!.endedAt).toBeDefined()
    expect(accepted(await m.deliverDictation(result(r1, 'x'))).visitId).toBe(A.visitId)
    expect(accepted(await m.deliverDictation(result(r2, 'y'))).visitId).toBe(B.visitId)
  })

  it('corse dimenticate oltre maxRuns → corsa-sconosciuta, la corsa attiva mai', async () => {
    let n = 0
    const m = new ChairSessionManager({ maxRuns: 3, newId: () => `r${++n}` })
    await m.start(A.visitId, A.patientId)
    const runs: string[] = []
    for (let i = 0; i < 5; i++) runs.push(await m.beginDictation(A.visitId, A.patientId))
    expect(rejected(await m.deliverDictation(result(runs[0], 'vecchio'))).code).toBe('corsa-sconosciuta')
    accepted(await m.deliverDictation(result(runs[4], 'attuale')))
    accepted(await m.deliverDictation(result(runs[2], 'ricordata')))
  })

  it('errori non di dominio del repository: esito errore-salvataggio col testo (revisione finale #2), poi si riprova', async () => {
    const repo = new InMemoryChairRepository()
    const { m } = setup(repo)
    await m.start(A.visitId, A.patientId)
    const run = await m.beginDictation(A.visitId, A.patientId)
    vi.spyOn(repo, 'put').mockRejectedValueOnce(new Error('disco pieno'))
    expect(rejected(await m.deliverDictation(result(run, 'x')))).toMatchObject({ code: 'errore-salvataggio', text: 'x', error: new Error('disco pieno') })
    // il risultato non è segnato come consegnato: riprovare funziona
    accepted(await m.deliverDictation(result(run, 'x')))
  })
})

describe('scenari di carico', () => {
  it('20 sedute consecutive con dettatura e appunti a mano, nessuna contaminazione', async () => {
    const { m } = setup()
    for (let i = 0; i < 20; i++) {
      // pazienti omonimi a coppie: stesso "nome", id diversi
      const ref = { visitId: `v-${i}`, patientId: `p-${i}` }
      await m.start(ref.visitId, ref.patientId)
      const run = await m.beginDictation(ref.visitId, ref.patientId)
      for (let k = 0; k < 5; k++) accepted(await m.deliverDictation(result(run, `seduta ${i} voce ${k}`, { at: k })))
      await m.segments.add(ref, { text: `seduta ${i} a mano`, source: 'tastiera' })
      m.endDictation(run)
      await m.close(ref)
    }
    const all = await m.list()
    expect(all).toHaveLength(20)
    for (const s of all) {
      const i = s.visitId.slice(2)
      expect(s.status).toBe('chiusa')
      expect(activeSegments(s)).toHaveLength(6)
      expect(s.segments.every((x) => x.visitId === s.visitId && x.patientId === s.patientId && x.text.startsWith(`seduta ${i} `))).toBe(true)
    }
  })

  it('50 appunti dettati nella stessa seduta, poi riordino, cancellazioni e undo', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const run = await m.beginDictation(A.visitId, A.patientId)
    const outs = await Promise.all(Array.from({ length: 50 }, (_, i) => m.deliverDictation(result(run, `frammento ${i}`, { at: i }))))
    expect(outs.every((o) => o.ok)).toBe(true)
    let s = (await m.get(A.visitId))!
    expect(activeSegments(s).map((x) => x.text)).toEqual(Array.from({ length: 50 }, (_, i) => `frammento ${i}`))
    const ids = activeSegments(s).map((x) => x.id)
    await m.segments.reorder(A, [...ids].reverse())
    for (const id of ids.slice(0, 10)) await m.segments.remove(A, id)
    s = (await m.get(A.visitId))!
    expect(activeSegments(s)).toHaveLength(40)
    expect(activeSegments(s)[0].text).toBe('frammento 49')
    for (let i = 0; i < 11; i++) await m.undo(A)
    s = (await m.get(A.visitId))!
    expect(activeSegments(s).map((x) => x.text)).toEqual(Array.from({ length: 50 }, (_, i) => `frammento ${i}`))
  })
})

describe('revisione finale #2 — deliverDictation non rifiuta mai e non perde il testo', () => {
  /** Repository che fallisce il salvataggio con un errore qualsiasi (disco pieno, quota, bug). */
  class FailingRepo extends InMemoryChairRepository {
    fail = false
    async put(s: ChairSession) {
      if (this.fail) throw new Error('QuotaExceededError (sintetico)')
      return super.put(s)
    }
  }
  class FailingGetRepo extends InMemoryChairRepository {
    fail = false
    async get(id: string) {
      if (this.fail) throw new TypeError('IndexedDB chiuso (sintetico)')
      return super.get(id)
    }
  }

  it('put che lancia un errore non-ChairError → { ok:false, code:"errore-salvataggio", text, result, error }', async () => {
    const repo = new FailingRepo()
    const { m } = setup(repo)
    await m.start(A.visitId, A.patientId)
    const runId = await m.beginDictation(A.visitId, A.patientId)
    repo.fail = true
    const res = result(runId, 'Non sanguina al 26, forse 4 mm')
    const o = rejected(await m.deliverDictation(res))
    expect(o.code).toBe('errore-salvataggio')
    expect(o.text).toBe('Non sanguina al 26, forse 4 mm')
    expect(o.result).toBe(res)
    expect(o.error).toBeInstanceOf(Error)
    expect(o).toMatchObject({ visitId: A.visitId, patientId: A.patientId })
    // la coda della seduta non resta bloccata: il prossimo risultato passa
    repo.fail = false
    accepted(await m.deliverDictation(result(runId, 'Placca 20%', { at: 5_001 })))
    expect(await m.joinedText(A.visitId)).toBe('Placca 20%')
  })

  it('get che lancia (TypeError) → errore-salvataggio, mai una promessa rifiutata', async () => {
    const repo = new FailingGetRepo()
    const { m } = setup(repo)
    await m.start(A.visitId, A.patientId)
    const runId = await m.beginDictation(A.visitId, A.patientId)
    repo.fail = true
    await expect(m.deliverDictation(result(runId, 'BOP 12%'))).resolves.toMatchObject({ ok: false, code: 'errore-salvataggio', text: 'BOP 12%' })
  })
})

describe('revisione finale #5 — beginDictationSync: runId sincrono dentro il tocco', () => {
  it('restituisce subito il runId (nessuna attesa) e la corsa è già attiva', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const runId = m.beginDictationSync(A.visitId, A.patientId)
    expect(typeof runId).toBe('string')
    expect(m.activeRun()).toMatchObject({ runId, visitId: A.visitId, patientId: A.patientId })
    accepted(await m.deliverDictation(result(runId, 'Tasca 5 mm sul 16')))
    expect(await m.joinedText(A.visitId)).toBe('Tasca 5 mm sul 16')
  })

  it('una nuova corsa sincrona chiude la precedente; i risultati in ritardo vanno alla seduta della LORO corsa', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    await m.start(B.visitId, B.patientId)
    const ra = m.beginDictationSync(A.visitId, A.patientId)
    const rb = m.beginDictationSync(B.visitId, B.patientId)
    expect(m.getRun(ra)!.endedAt).toBeDefined()
    expect(m.activeRun()!.runId).toBe(rb)
    accepted(await m.deliverDictation(result(ra, 'Detto per A')))
    accepted(await m.deliverDictation(result(rb, 'Detto per B')))
    expect(await m.joinedText(A.visitId)).toBe('Detto per A')
    expect(await m.joinedText(B.visitId)).toBe('Detto per B')
  })

  it('seduta in pausa, chiusa, inesistente o paziente diverso: il controllo avviene alla consegna, il testo torna indietro', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    await m.pause(A)
    const r1 = m.beginDictationSync(A.visitId, A.patientId)
    expect(rejected(await m.deliverDictation(result(r1, 'uno')))).toMatchObject({ code: 'seduta-in-pausa', text: 'uno' })
    const r2 = m.beginDictationSync('v-nessuna', A.patientId)
    expect(rejected(await m.deliverDictation(result(r2, 'due')))).toMatchObject({ code: 'seduta-inesistente', text: 'due' })
    await m.resume(A)
    const r3 = m.beginDictationSync(A.visitId, B.patientId)
    expect(rejected(await m.deliverDictation(result(r3, 'tre')))).toMatchObject({ code: 'paziente-diverso', text: 'tre' })
    expect(await m.joinedText(A.visitId)).toBe('')
  })

  it('beginDictation asincrona e sincrona insieme: vince l’ultima chiamata', async () => {
    const { m } = setup()
    await m.start(A.visitId, A.patientId)
    const pa = m.beginDictation(A.visitId, A.patientId)
    const rs = m.beginDictationSync(A.visitId, A.patientId)
    const ra = await pa
    expect(m.activeRun()!.runId).toBe(rs)
    expect(m.getRun(ra)!.endedAt).toBeDefined()
  })
})
