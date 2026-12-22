/**
 * QA Fase 1 — controller di dettatura con riconoscitore finto: intermedi/definitivi, C9 (nessuna perdita
 * degli ultimi frammenti), interruzioni improvvise, microfono indisponibile o perso, doppia pressione,
 * riavvio dopo il silenzio (max 5 in 10 s, solo pagina visibile), corsa legata al runId.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DictationResult, EngineId, Processing } from '../types'
import { createQaController, type ControllerState } from './adapter'
import { flushMicrotasks, loose, makeRecognizerCtor, type FakeCtorOptions, type FakeRecognizer } from './fakes'

interface Setup {
  ctl: Awaited<ReturnType<typeof createQaController>>
  finals: DictationResult[]
  interims: string[]
  states: ControllerState[]
  recognizers: FakeRecognizer[]
  rec(): FakeRecognizer
  visible: { value: boolean }
}

async function setup(opts: FakeCtorOptions = {}, engine: EngineId = 'webspeech-local', processing: Processing = 'dichiarato-dal-browser'): Promise<Setup> {
  const Ctor = makeRecognizerCtor(opts)
  const finals: DictationResult[] = []
  const interims: string[] = []
  const states: ControllerState[] = []
  const visible = { value: true }
  const ctl = await createQaController({
    createRecognizer: () => new Ctor(),
    engine,
    processing,
    onFinal: (r) => finals.push(r),
    onInterim: (t) => interims.push(t),
    onState: (s) => states.push(s),
    isVisible: () => visible.value,
  })
  return { ctl, finals, interims, states, recognizers: Ctor.instances, rec: () => Ctor.last(), visible }
}

/** Attende la risoluzione di una promise facendo avanzare i timer finti a passi. */
async function settle<T>(p: Promise<T>, maxMs = 5000, step = 100): Promise<{ done: boolean; ms: number }> {
  let done = false
  void p.then(() => (done = true), () => (done = true))
  let ms = 0
  await flushMicrotasks()
  while (!done && ms < maxMs) {
    await vi.advanceTimersByTimeAsync(step)
    ms += step
  }
  return { done, ms }
}

const running = (s: Setup) => s.recognizers.filter((r) => r.running).length

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(Date.UTC(2026, 11, 22, 9, 0, 0))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('QA controller — intermedi e definitivi', () => {
  it('gli intermedi vanno solo alla UI; i definitivi diventano DictationResult con runId, motore, provenienza', async () => {
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    expect(s.ctl.state()).toBe('ascolto')
    const r = s.rec()
    expect(r.lang).toBe('it-IT')
    expect(r.continuous).toBe(true)
    expect(r.interimResults).toBe(true)
    r.interim('non presenta')
    r.interim('non presenta tartaro')
    r.final('non presenta tartaro')
    r.interim('sanguinamento')
    r.final('sanguinamento al sondaggio 18%')
    expect(s.interims.some((t) => loose(t).includes('non presenta'))).toBe(true)
    expect(s.finals.map((f) => loose(f.text))).toEqual(['non presenta tartaro', 'sanguinamento al sondaggio 18%'])
    for (const f of s.finals) {
      expect(f).toMatchObject({ runId: 'qa-run-1', engine: 'webspeech-local', processing: 'dichiarato-dal-browser', incomplete: false })
      expect(typeof f.at).toBe('number')
    }
  })

  it('motore locale: il controller chiede processLocally al browser (C10: senza un finto controllo di rilettura)', async () => {
    const s = await setup({ processLocallyAlwaysTrue: false })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    expect(s.rec().processLocally).toBe(true)
  })

  it('motore Safari online: provenienza "server" su ogni risultato, processLocally non richiesto', async () => {
    const s = await setup({ noLocalApi: true }, 'safari-online', 'server')
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    expect(s.rec().processLocally).not.toBe(true)
    s.rec().final('riferisce dolore al freddo')
    expect(s.finals[0]).toMatchObject({ engine: 'safari-online', processing: 'server', runId: 'qa-run-1' })
  })

  it('un definitivo vuoto o di soli spazi non diventa un risultato', async () => {
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().final('   ')
    s.rec().final('')
    expect(s.finals).toHaveLength(0)
  })
})

describe('QA controller — C9: nessuna perdita all’arresto', () => {
  it('stop() si risolve solo dopo onend; il definitivo arrivato nel frattempo è consegnato (una volta)', async () => {
    const s = await setup({ onStop: 'finalize-then-end', stopLatencyMs: 400 })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().interim('tasca quattro virgola cinque millimetri')
    const p = s.ctl.stop()
    let resolved = false
    void p.then(() => (resolved = true))
    await vi.advanceTimersByTimeAsync(300)
    expect(resolved).toBe(false)
    const { done } = await settle(p)
    expect(done).toBe(true)
    expect(s.finals).toHaveLength(1)
    expect(s.finals[0].incomplete).toBe(false)
    expect(s.finals[0].runId).toBe('qa-run-1')
    expect(s.ctl.state()).toBe('inattivo')
  })

  it('intermedio senza definitivo all’arresto → consegnato con incomplete: true', async () => {
    const s = await setup({ onStop: 'drop-then-end', stopLatencyMs: 200 })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().final('placca 18')
    s.rec().interim('recessione di 2 mm sul 31')
    const { done } = await settle(s.ctl.stop())
    expect(done).toBe(true)
    expect(s.finals.map((f) => [loose(f.text), f.incomplete])).toEqual([
      ['placca 18', false],
      ['recessione di 2 mm sul 31', true],
    ])
  })

  it('onend che non arriva mai: stop() si risolve entro il tempo massimo (~1,5 s) e l’intermedio non si perde', async () => {
    const s = await setup({ onStop: 'hang' })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().interim('mobilità di grado 1 sul 41')
    const { done, ms } = await settle(s.ctl.stop(), 5000, 50)
    expect(done).toBe(true)
    expect(ms).toBeGreaterThanOrEqual(1000)
    expect(ms).toBeLessThanOrEqual(2500)
    expect(s.finals.map((f) => [loose(f.text), f.incomplete])).toEqual([['mobilità di grado 1 sul 41', true]])
  })

  it('definitivo che arriva DOPO l’intermedio già salvato come incompleto: nessun doppione silenzioso con lo stesso runId', async () => {
    const s = await setup({ onStop: 'hang' })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    const r = s.rec()
    r.interim('indice di placca 35')
    await settle(s.ctl.stop(), 5000, 50)
    // Il browser consegna il definitivo in ritardo, dopo il tempo massimo.
    r.lateFinal('indice di placca 35%')
    r.end()
    await flushMicrotasks()
    for (const f of s.finals) expect(f.runId).toBe('qa-run-1')
    // O viene ignorato (l'incompleto resta da controllare) o arriva come definitivo: mai perso, mai attribuito ad altro.
    expect(s.finals.length).toBeGreaterThanOrEqual(1)
    expect(s.finals.length).toBeLessThanOrEqual(2)
  })

  it('app in background / pagehide a metà frase: l’intermedio è consegnato come incompleto', async () => {
    const s = await setup({ onStop: 'drop-then-end' })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().interim('non ho fatto air polishing perché')
    s.visible.value = false
    const { done } = await settle(s.ctl.hide())
    expect(done).toBe(true)
    expect(s.finals.map((f) => [loose(f.text), f.incomplete, f.runId])).toEqual([['non ho fatto air polishing perché', true, 'qa-run-1']])
    expect(running(s)).toBe(0)
  })

  it('niente audio nel controller: start/stop non toccano getUserMedia', async () => {
    const gum = vi.fn()
    const g = globalThis as unknown as { navigator?: { mediaDevices?: { getUserMedia?: unknown } } }
    const md = g.navigator?.mediaDevices
    if (md) md.getUserMedia = gum
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    await settle(s.ctl.stop())
    expect(gum).not.toHaveBeenCalled()
  })
})

describe('QA controller — doppia pressione', () => {
  it('start due volte di fila: un solo riconoscitore in ascolto', async () => {
    const s = await setup()
    await Promise.allSettled([s.ctl.start('qa-run-1'), s.ctl.start('qa-run-1')])
    await flushMicrotasks()
    expect(running(s)).toBe(1)
    expect(s.recognizers.reduce((n, r) => n + r.startCalls, 0)).toBe(1)
  })

  it('stop due volte: entrambe le promise si risolvono, una sola consegna dell’ultimo frammento', async () => {
    const s = await setup({ onStop: 'drop-then-end', stopLatencyMs: 200 })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().interim('richiamo tra 4 mesi')
    const p1 = s.ctl.stop()
    const p2 = s.ctl.stop()
    const r = await settle(Promise.all([p1, p2]))
    expect(r.done).toBe(true)
    expect(s.finals).toHaveLength(1)
  })

  it('pausa due volte e ripresa due volte: nessuna eccezione, un solo riconoscitore attivo dopo la ripresa', async () => {
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    await settle(Promise.all([s.ctl.pause(), s.ctl.pause()]))
    expect(s.ctl.state()).toBe('in-pausa')
    expect(running(s)).toBe(0)
    await settle(Promise.all([s.ctl.resume(), s.ctl.resume()]))
    await flushMicrotasks()
    expect(s.ctl.state()).toBe('ascolto')
    expect(running(s)).toBe(1)
  })

  it('stop durante la preparazione (start non ancora in ascolto) non lascia un riconoscitore acceso', async () => {
    const s = await setup()
    const p = s.ctl.start('qa-run-1')
    const q = s.ctl.stop()
    await settle(Promise.allSettled([p, q]))
    await flushMicrotasks()
    expect(running(s)).toBe(0)
    expect(s.ctl.state()).toBe('inattivo')
  })

  it('resume senza pausa e pause da inattivo non avviano nulla', async () => {
    const s = await setup()
    await settle(s.ctl.pause().catch(() => {}))
    await settle(s.ctl.resume().catch(() => {}))
    expect(running(s)).toBe(0)
    expect(['inattivo', 'errore']).toContain(s.ctl.state())
  })
})

describe('QA controller — pausa e ripresa', () => {
  it('i frammenti in corso alla pausa non si perdono; dopo la ripresa i risultati hanno lo stesso runId', async () => {
    const s = await setup({ onStop: 'drop-then-end' })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().interim('usa lo scovolino')
    await settle(s.ctl.pause())
    expect(s.finals.map((f) => [loose(f.text), f.incomplete])).toEqual([['usa lo scovolino', true]])
    await settle(s.ctl.resume())
    await flushMicrotasks()
    s.rec().final('una volta al giorno')
    expect(s.finals.map((f) => f.runId)).toEqual(['qa-run-1', 'qa-run-1'])
  })
})

describe('QA controller — interruzioni e microfono', () => {
  const CODES = ['audio-capture', 'not-allowed', 'service-not-allowed', 'network', 'language-not-supported'] as const

  for (const code of CODES) {
    it(`errore all’avvio "${code}" → stato errore con codice e messaggio italiano, nessun riavvio`, async () => {
      const s = await setup({ failOnStartWith: code })
      await s.ctl.start('qa-run-1')
      await flushMicrotasks(10)
      await vi.advanceTimersByTimeAsync(2000)
      expect(s.ctl.state()).toBe('errore')
      const err = s.ctl.error()
      expect(err?.code).toBe(code)
      expect(err?.message).toBeTruthy()
      expect(err?.message).not.toBe(code)
      expect(err?.message).toMatch(/[àèéìòù]|non|microfono|dettatura|tastiera|internet|italiano/i)
      expect(s.recognizers.reduce((n, r) => n + r.startCalls, 0)).toBe(1)
    })
  }

  it('microfono perso a metà (audio-capture): ultimo intermedio consegnato come incompleto, stato errore', async () => {
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    const r = s.rec()
    r.final('placca 1')
    r.interim('placca 18 sul')
    r.error('audio-capture')
    r.end()
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(2000)
    expect(s.ctl.state()).toBe('errore')
    expect(s.finals.map((f) => [loose(f.text), f.incomplete])).toEqual([
      ['placca 1', false],
      ['placca 18 sul', true],
    ])
    expect(running(s)).toBe(0)
  })

  it('"no-speech" e "aborted" non sono errori per l’utente', async () => {
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().error('no-speech')
    s.rec().end()
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(100)
    expect(s.ctl.state()).not.toBe('errore')
  })

  it('silenzio: dopo onend il controller riparte da solo finché l’utente ascolta (pagina visibile)', async () => {
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().end()
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(500)
    await flushMicrotasks()
    expect(running(s)).toBe(1)
    expect(s.ctl.state()).toBe('ascolto')
    s.rec().final('richiamo tra 4 mesi')
    expect(s.finals.at(-1)?.runId).toBe('qa-run-1')
  })

  it('riavvio automatico al massimo 5 volte in 10 s, poi si ferma (niente ciclo infinito)', async () => {
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    for (let i = 0; i < 10; i++) {
      const live = s.recognizers.find((r) => r.running)
      if (!live) break
      live.end()
      await flushMicrotasks()
      await vi.advanceTimersByTimeAsync(200)
      await flushMicrotasks()
    }
    const starts = s.recognizers.reduce((n, r) => n + r.startCalls, 0)
    expect(starts).toBeLessThanOrEqual(6) // 1 avvio + 5 riavvii
    expect(running(s)).toBe(0)
    expect(s.ctl.state()).not.toBe('ascolto')
  })

  it('pagina nascosta: nessun riavvio dopo onend', async () => {
    const s = await setup()
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.visible.value = false
    s.rec().end()
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(2000)
    expect(running(s)).toBe(0)
    expect(s.recognizers.reduce((n, r) => n + r.startCalls, 0)).toBe(1)
  })

  it('start() del riconoscitore che lancia: niente eccezione non gestita, nessun ascolto fantasma', async () => {
    const s = await setup({ startThrows: true })
    await s.ctl.start('qa-run-1').catch(() => {})
    await flushMicrotasks()
    expect(['errore', 'inattivo']).toContain(s.ctl.state())
    expect(running(s)).toBe(0)
  })
})

describe('QA controller — corse e risultati in ritardo', () => {
  it('risultato in ritardo del riconoscitore della corsa 1 dopo start(corsa 2): mai etichettato con la corsa 2', async () => {
    const s = await setup({ onStop: 'hang' })
    await s.ctl.start('qa-run-paz-A')
    await flushMicrotasks()
    const recA = s.rec()
    await settle(s.ctl.stop(), 5000, 50)
    await s.ctl.start('qa-run-paz-B')
    await flushMicrotasks()
    recA.lateFinal('frase del paziente A')
    await flushMicrotasks()
    const wrong = s.finals.filter((f) => loose(f.text) === 'frase del paziente a' && f.runId !== 'qa-run-paz-A')
    expect(wrong).toEqual([])
    const recB = s.rec()
    if (recB !== recA) {
      recB.final('frase del paziente B')
      expect(s.finals.filter((f) => loose(f.text) === 'frase del paziente b').map((f) => f.runId)).toEqual(['qa-run-paz-B'])
    }
  })

  it('copione con ritardi: risultati sparsi nel tempo e stop in mezzo — ordine conservato, niente perso', async () => {
    const s = await setup({ onStop: 'finalize-then-end', stopLatencyMs: 300 })
    await s.ctl.start('qa-run-1')
    await flushMicrotasks()
    s.rec().play([
      { after: 100, do: 'interim', text: 'non presenta' },
      { after: 200, do: 'final', text: 'non presenta tartaro' },
      { after: 300, do: 'interim', text: 'tasca 4,5 mm' },
      { after: 100, do: 'final', text: 'tasca 4,5 mm distale del 46' },
      { after: 400, do: 'interim', text: 'forse ipersensibilità' },
    ])
    await vi.advanceTimersByTimeAsync(1150)
    await settle(s.ctl.stop())
    expect(s.finals.map((f) => loose(f.text))).toEqual(['non presenta tartaro', 'tasca 4,5 mm distale del 46', 'forse ipersensibilità'])
  })
})
