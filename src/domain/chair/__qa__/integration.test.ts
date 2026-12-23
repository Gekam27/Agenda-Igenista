/**
 * QA Fase 1 — integrazione controller di dettatura + ChairSessionManager (come li collegherà la UI):
 * cambio paziente durante la dettatura, pausa durante la dettatura, chiusura con frammenti in volo,
 * omonimi, interruzione improvvisa. I risultati seguono SEMPRE il runId della corsa in cui sono nati.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DictationResult } from '../types'
import { createQaController, type DeliverOutcome, type QaController, type Ref } from './adapter'
import { harness, expectInvariants, type Harness } from './harness'
import { PATIENTS, flushMicrotasks, loose, makeRecognizerCtor, type FakeCtor, type FakeCtorOptions } from './fakes'

interface Rig {
  h: Harness
  ctl: QaController
  ctor: FakeCtor
  outcomes: DeliverOutcome[]
  pending: Promise<unknown>[]
  /** Come farebbe la UI: begin sulla seduta, start del controller con quel runId. */
  dictate(ref: Ref): Promise<string>
  drain(): Promise<void>
}

async function rig(opts: FakeCtorOptions = {}): Promise<Rig> {
  const h = await harness()
  const ctor = makeRecognizerCtor(opts)
  const outcomes: DeliverOutcome[] = []
  const pending: Promise<unknown>[] = []
  const ctl = await createQaController({
    createRecognizer: () => new ctor(),
    onFinal: (r: DictationResult) => {
      pending.push(h.m.deliver(r).then((o) => outcomes.push(o)))
    },
  })
  return {
    h,
    ctl,
    ctor,
    outcomes,
    pending,
    dictate: async (ref) => {
      const run = await h.m.beginDictation(ref)
      await ctl.start(run)
      await flushMicrotasks()
      return run
    },
    drain: async () => {
      await flushMicrotasks(10)
      await Promise.all(pending)
    },
  }
}

async function settleTimers(p: Promise<unknown>, maxMs = 4000): Promise<void> {
  let done = false
  void p.then(() => (done = true), () => (done = true))
  for (let ms = 0; !done && ms < maxMs; ms += 50) await vi.advanceTimersByTimeAsync(50)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})
afterEach(() => vi.useRealTimers())

describe('QA integrazione — cambio paziente durante la dettatura', () => {
  it('frase a metà su A, si apre B: l’ultimo frammento va ad A, le frasi nuove a B', async () => {
    const r = await rig({ onStop: 'finalize-then-end', stopLatencyMs: 600 })
    const a = await r.h.open(PATIENTS.a)
    await r.dictate(a)
    r.ctor.last().final('non presenta tartaro')
    r.ctor.last().interim('sanguinamento al sondaggio 18')
    // Tocco su un altro paziente: la UI ferma (senza attendere!) e apre subito B.
    const stopping = r.ctl.stop()
    const b = await r.h.open(PATIENTS.b)
    await settleTimers(stopping)
    await r.dictate(b)
    r.ctor.last().final('placca 1')
    await r.drain()
    expect((await r.h.texts(a)).map(loose)).toEqual(['non presenta tartaro', 'sanguinamento al sondaggio 18'])
    expect((await r.h.texts(b)).map(loose)).toEqual(['placca 1'])
    expectInvariants(await r.h.session(a))
    expectInvariants(await r.h.session(b))
  })

  it('omonimi: dettatura su omonimo 1, passaggio a omonimo 2 con frammenti in volo, nessuna contaminazione', async () => {
    const r = await rig({ onStop: 'hang' })
    const o1 = await r.h.open(PATIENTS.omonimo1)
    await r.dictate(o1)
    const rec1 = r.ctor.last()
    rec1.interim('tasca 6 mm sul 17')
    await settleTimers(r.ctl.stop())
    const o2 = await r.h.open(PATIENTS.omonimo2)
    await r.dictate(o2)
    rec1.lateFinal('tasca 6 mm sul 17, anzi 5 mm') // il vecchio riconoscitore parla ancora
    if (r.ctor.last() !== rec1) r.ctor.last().final('recessione di 2 mm sul 31')
    await r.drain()
    const t2 = (await r.h.texts(o2)).map(loose)
    expect(t2.some((t) => t.includes('tasca 6 mm'))).toBe(false)
    const t1 = (await r.h.texts(o1)).map(loose)
    expect(t1[0]).toBe('tasca 6 mm sul 17')
    const s1 = await r.h.session(o1)
    expect(s1.segments[0].incomplete).toBe(true)
  })
})

describe('QA integrazione — pausa e chiusura con frammenti in volo', () => {
  it('pausa della seduta mentre il riconoscitore consegna ancora: il testo torna come rifiuto, non si perde', async () => {
    const r = await rig({ onStop: 'finalize-then-end', stopLatencyMs: 300 })
    const a = await r.h.open(PATIENTS.a)
    await r.dictate(a)
    r.ctor.last().interim('forse ipersensibilità sul 21')
    await r.h.m.pause(a) // la seduta va in pausa PRIMA che il controller si fermi
    await settleTimers(r.ctl.stop())
    await r.drain()
    const rejected = r.outcomes.filter((o) => !o.accepted)
    expect(rejected).toHaveLength(1)
    if (!rejected[0].accepted) {
      expect(rejected[0].code).toBe('seduta-in-pausa')
      expect(loose(rejected[0].text)).toBe('forse ipersensibilità sul 21')
    }
    expect(await r.h.texts(a)).toEqual([])
  })

  it('chiusura della seduta con stop non atteso: il frammento torna come rifiuto seduta-chiusa con il testo', async () => {
    const r = await rig({ onStop: 'drop-then-end', stopLatencyMs: 200 })
    const a = await r.h.open(PATIENTS.a)
    await r.dictate(a)
    r.ctor.last().interim('richiamo tra 4 mesi')
    const stopping = r.ctl.stop()
    await r.h.m.close(a)
    await settleTimers(stopping)
    await r.drain()
    const last = r.outcomes.at(-1)
    expect(last?.accepted).toBe(false)
    if (last && !last.accepted) {
      expect(last.code).toBe('seduta-chiusa')
      expect(loose(last.text)).toBe('richiamo tra 4 mesi')
    }
  })

  it('stop atteso PRIMA della chiusura (ordine corretto per la UI): il frammento entra come incompleto', async () => {
    const r = await rig({ onStop: 'drop-then-end', stopLatencyMs: 200 })
    const a = await r.h.open(PATIENTS.a)
    await r.dictate(a)
    r.ctor.last().interim('richiamo tra 4 mesi')
    await settleTimers(r.ctl.stop())
    await r.drain()
    await r.h.m.close(a)
    const s = await r.h.session(a)
    expect(s.segments.map((x) => [loose(x.text), x.incomplete])).toEqual([['richiamo tra 4 mesi', true]])
  })

  it('pausa del controller e ripresa: tutto nella stessa seduta, in ordine', async () => {
    const r = await rig({ onStop: 'finalize-then-end' })
    const a = await r.h.open(PATIENTS.a)
    await r.dictate(a)
    r.ctor.last().final('placca 1')
    await settleTimers(r.ctl.pause())
    await settleTimers(r.ctl.resume())
    await flushMicrotasks()
    r.ctor.last().final('placca 18')
    await r.drain()
    expect((await r.h.texts(a)).map(loose)).toEqual(['placca 1', 'placca 18'])
  })
})

describe('QA integrazione — interruzione improvvisa', () => {
  it('app in background a metà frase, poi ritorno e nuova dettatura sulla stessa seduta', async () => {
    const r = await rig({ onStop: 'drop-then-end' })
    const a = await r.h.open(PATIENTS.a)
    await r.dictate(a)
    r.ctor.last().interim('due punti di sanguinamento sul 16')
    await settleTimers(r.ctl.hide())
    await r.drain()
    await r.dictate(a)
    r.ctor.last().final('indice di placca 35%')
    await r.drain()
    const s = await r.h.session(a)
    expect(s.segments.map((x) => [loose(x.text), x.incomplete])).toEqual([
      ['due punti di sanguinamento sul 16', true],
      ['indice di placca 35%', false],
    ])
  })

  it('microfono perso a metà: frammento salvato, poi ripiego manuale sulla stessa seduta', async () => {
    const r = await rig()
    const a = await r.h.open(PATIENTS.a)
    await r.dictate(a)
    r.ctor.last().interim('mobilità di grado 1')
    r.ctor.last().error('audio-capture')
    r.ctor.last().end()
    await vi.advanceTimersByTimeAsync(2000)
    await r.drain()
    expect(r.ctl.state()).toBe('errore')
    await r.h.m.add(a, { id: 'qa-seg-manuale-1', text: 'Mobilità di grado 1 sul 41', source: 'tastiera' })
    const s = await r.h.session(a)
    expect(s.segments.map((x) => [loose(x.text), x.source])).toEqual([
      ['mobilità di grado 1', 'voce-locale'],
      ['mobilità di grado 1 sul 41', 'tastiera'],
    ])
  })
})
