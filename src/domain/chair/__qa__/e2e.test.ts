/**
 * QA Fase 1, giro 2 — prova END-TO-END di ChairSessionManager + DictationController insieme, con le API vere
 * (import statici, tipi controllati) e un riconoscitore finto comandato a mano (src/domain/chair/testing).
 *
 * Il collegamento è quello che farà la UI: runId = manager.beginDictation(seduta), controller.start({ runId }),
 * onResult → manager.deliverDictation. Invariante verificata in ogni prova: OGNI risultato consegnato dal
 * controller finisce o come appunto nella seduta del suo runId, o come rifiuto che riporta lo stesso testo
 * (niente perso), e nessun appunto finisce nella seduta di un altro paziente (niente instradato male).
 * Dati esclusivamente sintetici.
 */
import { describe, expect, it } from 'vitest'
import { ChairSessionManager, type DeliveryOutcome } from '../manager'
import { activeSegments, type ChairSession } from '../session'
import { DictationController } from '../dictation'
import { FakeClock, FakeRecognizer } from '../testing/fakeRecognizer'
import type { DictationResult } from '../types'
import { PATIENTS } from './fakes'

interface Ref {
  visitId: string
  patientId: string
}

function rig() {
  const clock = new FakeClock()
  clock.t = Date.UTC(2026, 11, 22, 9, 0, 0)
  let n = 0
  const m = new ChairSessionManager({ now: clock.now, newId: () => `e2e-${++n}` })
  const recs: FakeRecognizer[] = []
  const results: DictationResult[] = []
  const outcomes: DeliveryOutcome[] = []
  const pairs: { result: DictationResult; outcome: DeliveryOutcome }[] = []
  const pending: Promise<unknown>[] = []
  const c = new DictationController({
    createRecognizer: () => {
      const r = new FakeRecognizer()
      recs.push(r)
      return r
    },
    onResult: (r) => {
      results.push(r)
      pending.push(
        m.deliverDictation(r).then((o) => {
          outcomes.push(o)
          pairs.push({ result: r, outcome: o })
        }),
      )
    },
    timers: clock,
  })
  const last = () => recs[recs.length - 1]
  const open = async (visitId: string, patientId: string): Promise<Ref> => {
    await m.start(visitId, patientId)
    return { visitId, patientId }
  }
  /** Come la UI: biglietto della corsa sulla seduta, poi avvio del controller. */
  const dictate = async (ref: Ref) => {
    const runId = await m.beginDictation(ref.visitId, ref.patientId)
    const started = c.start({ runId, engine: 'webspeech-local' })
    return { runId, started }
  }
  const drain = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.all(pending)
      await Promise.resolve()
    }
  }
  const texts = async (ref: Ref) => activeSegments((await m.get(ref.visitId)) as ChairSession).map((s) => s.text)
  const segs = async (ref: Ref) => activeSegments((await m.get(ref.visitId)) as ChairSession)
  /** Niente perso, niente instradato male: ogni risultato è un appunto della seduta del suo runId o un rifiuto col testo. */
  const expectNothingLost = async () => {
    await drain()
    expect(pairs.length).toBe(results.length)
    for (const { result, outcome } of pairs) {
      const run = m.getRun(result.runId)
      expect(run, `corsa ${result.runId} dimenticata`).toBeDefined()
      if (outcome.ok) {
        // Nella seduta della SUA corsa, con il suo testo.
        expect(outcome.visitId).toBe(run!.visitId)
        expect(outcome.segment.visitId).toBe(run!.visitId)
        expect(outcome.segment.patientId).toBe(run!.patientId)
        expect(outcome.segment.rawText).toBe(result.text)
        expect(outcome.segment.incomplete).toBe(result.incomplete)
      } else {
        // Rifiuto: il testo torna alla UI, intatto.
        expect(outcome.text).toBe(result.text)
        expect(outcome.visitId).toBe(run!.visitId)
      }
    }
    for (const s of await m.list()) {
      for (const seg of s.segments) {
        expect(seg.visitId).toBe(s.visitId)
        expect(seg.patientId).toBe(s.patientId)
      }
    }
  }
  return { clock, m, c, recs, last, results, outcomes, open, dictate, drain, texts, segs, expectNothingLost }
}

describe('E2E manager + controller — percorso base', () => {
  it('beginDictation → definitivi → stop: appunti nella seduta della corsa, provenienza dichiarata dal browser', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    const { runId, started } = await r.dictate(a)
    expect(await started).toBe(true)
    r.last().final('non presenta tartaro sopragengivale')
    r.last().final('tasca 4,5 mm distale del 46')
    const stopped = r.c.stop()
    r.last().end()
    await stopped
    await r.drain()
    expect(await r.texts(a)).toEqual(['Non presenta tartaro sopragengivale', 'Tasca 4,5 mm distale del 46'])
    for (const s of await r.segs(a)) {
      expect(s.source).toBe('voce-locale')
      expect(s.processing).toBe('dichiarato-dal-browser')
      expect(s.engine).toBe('webspeech-local')
      expect(s.incomplete).toBe(false)
    }
    expect(r.results.every((x) => x.runId === runId)).toBe(true)
    await r.expectNothingLost()
  })
})

describe('E2E manager + controller — cambio paziente durante la frase', () => {
  it('start su B mentre si ascolta A con una frase a metà: la frase resta ad A, le nuove vanno a B', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    const b = await r.open('e2e-vis-b', PATIENTS.b.id)
    const runA = await r.dictate(a)
    await runA.started
    const recA = r.last()
    recA.final('placca 18')
    recA.interim('sanguinamento al sondaggio 18%')
    // La UI apre B e avvia la dettatura SENZA fermare prima (tocco diretto sull'altro paziente).
    const runB = await r.dictate(b)
    recA.end() // il browser chiude il vecchio ascolto
    expect(await runB.started).toBe(true)
    expect(r.c.getSnapshot().runId).toBe(runB.runId)
    r.last().final('placca 1')
    await r.drain()
    expect(await r.texts(a)).toEqual(['Placca 18', 'Sanguinamento al sondaggio 18%'])
    expect(await r.texts(b)).toEqual(['Placca 1'])
    expect((await r.segs(a))[1].incomplete).toBe(true)
    await r.expectNothingLost()
  })

  it('stop non atteso, poi B: il definitivo tardivo di A (prima del tempo massimo) va ad A, mai a B', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    const b = await r.open('e2e-vis-b', PATIENTS.b.id)
    await (await r.dictate(a)).started
    const recA = r.last()
    recA.interim('tasca 6 mm sul 17')
    const stopping = r.c.stop()
    const runB = await r.dictate(b) // start durante l'arresto: aspetta la fine
    r.clock.advance(400)
    recA.final('tasca 6 mm sul 17, anzi 5 mm')
    recA.end()
    await stopping
    expect(await runB.started).toBe(true)
    r.last().final('richiamo tra 4 mesi')
    await r.drain()
    expect(await r.texts(a)).toEqual(['Tasca 6 mm sul 17, anzi 5 mm'])
    expect(await r.texts(b)).toEqual(['Richiamo tra 4 mesi'])
    await r.expectNothingLost()
  })

  it('omonimi: stesso nome, id diversi; il cambio a metà frase non contamina', async () => {
    const r = rig()
    const o1 = await r.open('e2e-vis-o1', PATIENTS.omonimo1.id)
    const o2 = await r.open('e2e-vis-o2', PATIENTS.omonimo2.id)
    await (await r.dictate(o1)).started
    r.last().interim('non utilizza il filo interdentale')
    const s2 = await r.dictate(o2)
    r.recs[0].end()
    await s2.started
    r.last().final('mobilità di grado 1 sul 41')
    await r.drain()
    expect(await r.texts(o1)).toEqual(['Non utilizza il filo interdentale'])
    expect(await r.texts(o2)).toEqual(['Mobilità di grado 1 sul 41'])
    await r.expectNothingLost()
  })
})

describe('E2E manager + controller — pausa, arresto, doppia pressione', () => {
  it('pausa del controller: l’intermedio non si perde; ripresa sulla stessa corsa, ordine conservato', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    const { runId } = await r.dictate(a)
    r.last().final('indice di placca 35%')
    r.last().interim('recessione di 2 mm')
    const paused = r.c.pause()
    r.last().end()
    await paused
    expect(r.c.getSnapshot().state).toBe('in-pausa')
    expect(r.c.resume()).toBe(true)
    r.last().final('sul 31')
    const stopped = r.c.stop()
    r.last().end()
    await stopped
    await r.drain()
    expect(await r.texts(a)).toEqual(['Indice di placca 35%', 'Recessione di 2 mm', 'Sul 31'])
    expect(r.results.every((x) => x.runId === runId)).toBe(true)
    await r.expectNothingLost()
  })

  it('seduta messa in pausa mentre il microfono consegna: rifiuto con il testo, nessun appunto, poi si riprende', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    await (await r.dictate(a)).started
    r.last().final('prima frase')
    await r.drain()
    await r.m.pause(a)
    r.last().final('detta durante la pausa')
    await r.drain()
    const rejected = r.outcomes.filter((o) => !o.ok)
    expect(rejected).toHaveLength(1)
    expect(rejected[0]).toMatchObject({ ok: false, code: 'seduta-in-pausa', text: 'Detta durante la pausa', visitId: a.visitId })
    expect(await r.texts(a)).toEqual(['Prima frase'])
    await r.m.resume(a)
    r.last().final('dopo la ripresa')
    await r.drain()
    expect(await r.texts(a)).toEqual(['Prima frase', 'Dopo la ripresa'])
    await r.expectNothingLost()
  })

  it('stop senza onend: dopo 1,5 s l’intermedio entra come incompleto; il definitivo tardivo non crea doppioni', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    await (await r.dictate(a)).started
    const rec = r.last()
    rec.interim('forse ipersensibilità sul 21')
    let done = false
    const stopped = r.c.stop().then(() => (done = true))
    r.clock.advance(1499)
    await Promise.resolve()
    expect(done).toBe(false)
    r.clock.advance(1)
    await stopped
    rec.final('forse ipersensibilità sul 21, da ricontrollare') // in ritardo: ignorato
    await r.drain()
    const segs = await r.segs(a)
    expect(segs.map((s) => [s.text, s.incomplete])).toEqual([['Forse ipersensibilità sul 21', true]])
    expect(r.c.getSnapshot().ignoredLate).toBeGreaterThan(0)
    await r.expectNothingLost()
  })

  it('doppio tocco su Detta (stessa corsa) e su Fine: un solo riconoscitore, una sola consegna', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    const runId = await r.m.beginDictation(a.visitId, a.patientId)
    const p1 = r.c.start({ runId, engine: 'webspeech-local' })
    const p2 = r.c.start({ runId, engine: 'webspeech-local' })
    await Promise.all([p1, p2])
    expect(r.recs).toHaveLength(1)
    r.last().interim('due punti di sanguinamento sul 16')
    const s1 = r.c.stop()
    const s2 = r.c.stop()
    r.last().end()
    await Promise.all([s1, s2])
    await r.drain()
    expect(await r.texts(a)).toEqual(['Due punti di sanguinamento sul 16'])
    expect(r.results).toHaveLength(1)
    await r.expectNothingLost()
  })

  it('chiusura della seduta con una frase in volo: il testo torna come rifiuto seduta-chiusa, non si perde', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    await (await r.dictate(a)).started
    r.last().interim('rimandato il fluoro')
    await r.m.close(a)
    const stopped = r.c.stop()
    r.last().end()
    await stopped
    await r.drain()
    expect(r.outcomes).toEqual([expect.objectContaining({ ok: false, code: 'seduta-chiusa', text: 'Rimandato il fluoro' })])
    await r.expectNothingLost()
  })

  it('20 sedute consecutive con dettatura e cambio a metà frase: ogni frase nella sua seduta', async () => {
    const r = rig()
    const refs: Ref[] = []
    for (let i = 0; i < 20; i++) refs.push(await r.open(`e2e-vis-${i}`, i % 2 ? PATIENTS.omonimo1.id : PATIENTS.omonimo2.id))
    for (let i = 0; i < 20; i++) {
      const prev = i > 0 ? r.last() : undefined
      const s = await r.dictate(refs[i])
      prev?.end()
      await s.started
      r.last().final(`seduta ${i} frase uno`)
      r.last().interim(`seduta ${i} frase due`)
    }
    const stopped = r.c.stop()
    r.last().end()
    await stopped
    await r.drain()
    for (let i = 0; i < 20; i++) expect(await r.texts(refs[i])).toEqual([`Seduta ${i} frase uno`, `Seduta ${i} frase due`])
    await r.expectNothingLost()
  })

  it('cancel a metà frase: la frase scartata non diventa un appunto, i definitivi restano, la corsa successiva è pulita', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-a', PATIENTS.a.id)
    await (await r.dictate(a)).started
    const rec = r.last()
    rec.final('non presenta tartaro')
    rec.interim('tasca 9 mm sul 46 no aspetta')
    r.c.cancel()
    rec.final('tasca 9 mm sul 46 no aspetta') // in ritardo dal riconoscitore annullato
    await (await r.dictate(a)).started
    r.last().final('tasca 4 mm sul 46')
    await r.drain()
    expect(await r.texts(a)).toEqual(['Non presenta tartaro', 'Tasca 4 mm sul 46'])
    await r.expectNothingLost()
  })

  it('50 appunti dettati nella stessa seduta, con riavvii dopo il silenzio: tutti presenti, in ordine, in tempi brevi', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-50', PATIENTS.c.id)
    await (await r.dictate(a)).started
    const t0 = performance.now()
    for (let i = 1; i <= 50; i++) {
      r.last().interim(`appunto ${i} tasca`)
      r.last().final(`appunto ${i} tasca ${i % 9} mm`)
      if (i % 10 === 0) {
        // silenzio: il browser chiude, il controller riparte (al più 5 volte in 10 s: si avanza l'orologio)
        r.clock.advance(3000)
        r.last().end()
      }
    }
    const stopped = r.c.stop()
    r.last().end()
    await stopped
    await r.drain()
    const ms = performance.now() - t0
    const texts = await r.texts(a)
    expect(texts).toHaveLength(50)
    expect(texts).toEqual(Array.from({ length: 50 }, (_, k) => `Appunto ${k + 1} tasca ${(k + 1) % 9} mm`))
    expect(r.c.getSnapshot().restarts).toBe(5)
    expect(ms, `50 appunti dettati in ${ms.toFixed(0)} ms`).toBeLessThan(2000)
    await r.expectNothingLost()
  })

  it('frase ripetuta: due definitivi identici nello stesso evento (stesso istante) diventano DUE appunti, nessuno scartato come doppione', async () => {
    const r = rig()
    const a = await r.open('e2e-vis-rip', PATIENTS.a.id)
    await (await r.dictate(a)).started
    const rec = r.last()
    // Il browser consegna in ritardo due risultati definitivi insieme, con lo stesso testo (frase detta due volte).
    rec.results.push({ transcript: 'sanguinamento al sondaggio', isFinal: true }, { transcript: 'sanguinamento al sondaggio', isFinal: true })
    rec.resend()
    // E due eventi separati nello stesso millisecondo, stesso testo.
    rec.final('placca 1')
    rec.final('placca 1')
    await r.drain()
    expect(await r.texts(a)).toEqual(['Sanguinamento al sondaggio', 'Sanguinamento al sondaggio', 'Placca 1', 'Placca 1'])
    expect(r.outcomes.every((o) => o.ok && !o.duplicate)).toBe(true)
    await r.expectNothingLost()
  })
})

