/**
 * Controller di dettatura (Fase 1, Agente 2): ogni transizione, C9, C10, errori, riavvii, doppie pressioni.
 * Solo finti riconoscitori e orologio finto: nessun browser, nessun audio, dati sintetici.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  DictationController,
  KEYBOARD_HINT,
  detectCapabilities,
  dictationError,
  errorMessage,
  processingLabel,
  processingOf,
  type DictationControllerOptions,
  type DictationEnv,
  type DictationErrorCode,
  type DictationState,
} from './dictation'
import type { DictationResult, EngineId } from './types'
import { FakeClock, FakeRecognizer } from './testing/fakeRecognizer'

function setup(extra: Partial<DictationControllerOptions> = {}) {
  const clock = new FakeClock()
  const recs: FakeRecognizer[] = []
  const results: DictationResult[] = []
  const states: DictationState[] = []
  let visible = true
  const ctrl = new DictationController({
    createRecognizer: () => {
      const r = new FakeRecognizer()
      recs.push(r)
      return r
    },
    prepare: async () => true,
    onResult: (r) => results.push(r),
    isVisible: () => visible,
    timers: clock,
    ...extra,
  })
  ctrl.subscribe((s) => {
    if (states[states.length - 1] !== s.state) states.push(s.state)
  })
  const rec = () => recs[recs.length - 1]
  return { ctrl, clock, recs, rec, results, states, setVisible: (v: boolean) => (visible = v), texts: () => results.map((r) => r.text) }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

async function listening(engine: EngineId = 'webspeech-local', extra: Partial<DictationControllerOptions> = {}) {
  const s = setup(extra)
  expect(await s.ctrl.start({ runId: 'run-1', engine })).toBe(true)
  return s
}

describe('controller — avvio e stati', () => {
  it('motore locale: inattivo → preparazione → ascolto, con trattamento dichiarato dal browser', async () => {
    const s = setup()
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
    const p = s.ctrl.start({ runId: 'r', engine: 'webspeech-local' })
    expect(s.ctrl.getSnapshot().state).toBe('preparazione')
    expect(s.recs).toHaveLength(0)
    expect(await p).toBe(true)
    const snap = s.ctrl.getSnapshot()
    expect(snap).toMatchObject({ state: 'ascolto', runId: 'r', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' })
    expect(s.rec().calls).toEqual(['start'])
    expect(s.states).toEqual(['preparazione', 'ascolto'])
  })

  it('Safari online: parte in modo sincrono (dentro il tocco), senza preparazione, trattamento "server"', () => {
    const prepare = vi.fn(async () => true)
    const s = setup({ prepare })
    void s.ctrl.start({ runId: 'r', engine: 'safari-online' })
    // nessun await: il riconoscitore è già partito
    expect(s.rec().calls).toEqual(['start'])
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', processing: 'server' })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('locale non disponibile (prepare false o eccezione): errore con il rimando alla tastiera, nessun riconoscitore', async () => {
    for (const prepare of [async () => false, async () => Promise.reject(new Error('rotto'))]) {
      const s = setup({ prepare })
      expect(await s.ctrl.start({ runId: 'r', engine: 'webspeech-local' })).toBe(false)
      expect(s.ctrl.getSnapshot().state).toBe('errore')
      expect(s.ctrl.getSnapshot().error).toMatchObject({ code: 'locale-non-disponibile', message: KEYBOARD_HINT })
      expect(s.recs).toHaveLength(0)
    }
  })

  it('scaricamento dell’italiano: downloading visibile durante la preparazione, poi spento', async () => {
    let finish!: (v: boolean) => void
    const s = setup({ prepare: (_e, onDownload) => { onDownload(); return new Promise((r) => (finish = r)) } })
    const p = s.ctrl.start({ runId: 'r', engine: 'webspeech-local' })
    await flush()
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'preparazione', downloading: true })
    finish(true)
    expect(await p).toBe(true)
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', downloading: false })
  })

  it('stop durante la preparazione: annulla, e la preparazione finita dopo non apre il microfono', async () => {
    let finish!: (v: boolean) => void
    const s = setup({ prepare: () => new Promise((r) => (finish = r)) })
    const p = s.ctrl.start({ runId: 'r', engine: 'webspeech-local' })
    await s.ctrl.stop()
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
    finish(true)
    expect(await p).toBe(false)
    expect(s.recs).toHaveLength(0)
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
  })

  // QA giro 2: la doppia pressione è la STESSA corsa (useDictation riusa il runId in corso); una corsa diversa
  // è un cambio di seduta/paziente e viene provata sotto.
  it('doppia pressione di start: in preparazione stessa promessa e una sola preparazione; in ascolto niente', async () => {
    const prepare = vi.fn(async () => true)
    const s = setup({ prepare })
    const a = s.ctrl.start({ runId: 'r1', engine: 'webspeech-local' })
    const b = s.ctrl.start({ runId: 'r1', engine: 'webspeech-local' })
    expect(b).toBe(a)
    expect(await a).toBe(true)
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(s.recs).toHaveLength(1)
    expect(s.ctrl.getSnapshot().runId).toBe('r1')
    const t = setup()
    void t.ctrl.start({ runId: 'x', engine: 'safari-online' })
    expect(await t.ctrl.start({ runId: 'x', engine: 'safari-online' })).toBe(false)
    expect(t.recs).toHaveLength(1)
    expect(t.rec().calls).toEqual(['start'])
  })

  it('start con un runId diverso mentre ascolta (cambio paziente): chiude la vecchia corsa col vecchio runId, poi parte la nuova', async () => {
    const s = setup()
    void s.ctrl.start({ runId: 'A', engine: 'safari-online' })
    const recA = s.rec()
    recA.final('placca 18')
    recA.interim('sanguinamento')
    const started = s.ctrl.start({ runId: 'B', engine: 'safari-online' })
    // revisione finale #1: niente attesa, il nuovo riconoscitore parte subito; il vecchio finisce col runId A
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', runId: 'B' })
    recA.end()
    expect(await started).toBe(true)
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', runId: 'B' })
    s.rec().final('placca 1')
    expect(s.results.map((r) => [r.runId, r.text, r.incomplete])).toEqual([
      ['A', 'Placca 18', false],
      ['A', 'Sanguinamento', true],
      ['B', 'Placca 1', false],
    ])
    // In preparazione: la preparazione vecchia è annullata, parte solo la nuova corsa.
    const releases: ((v: boolean) => void)[] = []
    const prepare = vi.fn(() => new Promise<boolean>((r) => releases.push(r)))
    const p = setup({ prepare })
    const first = p.ctrl.start({ runId: 'P1', engine: 'webspeech-local' })
    const second = p.ctrl.start({ runId: 'P2', engine: 'webspeech-local' })
    expect(releases).toHaveLength(2) // la nuova preparazione parte subito, senza aspettare
    releases[0](true)
    expect(await first).toBe(false)
    releases[1](true)
    expect(await second).toBe(true)
    expect(p.ctrl.getSnapshot().runId).toBe('P2')
    expect(p.recs).toHaveLength(1)
  })

  it('createRecognizer o start() che lanciano: errore "avvio-fallito"', async () => {
    const s = setup({ createRecognizer: () => { throw new Error('no') } })
    expect(await s.ctrl.start({ runId: 'r', engine: 'safari-online' })).toBe(false)
    expect(s.ctrl.getSnapshot().error?.code).toBe('avvio-fallito')
    const t = setup({ createRecognizer: () => Object.assign(new FakeRecognizer(), { failStart: true }) })
    expect(await t.ctrl.start({ runId: 'r', engine: 'safari-online' })).toBe(false)
    expect(t.ctrl.getSnapshot()).toMatchObject({ state: 'errore', error: { code: 'avvio-fallito', message: 'La dettatura non è partita: riprova.' } })
  })

  it('dallo stato errore si riparte con start(), e clearError torna a inattivo', async () => {
    const s = await listening()
    s.rec().error('audio-capture')
    expect(s.ctrl.getSnapshot().state).toBe('errore')
    s.ctrl.clearError()
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'inattivo', error: undefined })
    s.rec().error('audio-capture') // evento di un riconoscitore staccato: ignorato
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
    expect(await s.ctrl.start({ runId: 'run-2', engine: 'webspeech-local' })).toBe(true)
    expect(s.recs).toHaveLength(2)
  })

  it('subscribe: avvisa a ogni cambiamento e smette quando richiesto', async () => {
    const s = setup()
    const seen: string[] = []
    const off = s.ctrl.subscribe((snap) => seen.push(snap.state))
    await s.ctrl.start({ runId: 'r', engine: 'safari-online' })
    off()
    const p = s.ctrl.stop()
    s.rec().end()
    await p
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
    expect(seen).toContain('ascolto')
    expect(seen).not.toContain('arresto')
  })
})

describe('controller — risultati', () => {
  it('ogni definitivo diventa un DictationResult (tidyDictation, runId, motore, ora); gli intermedi solo da mostrare', async () => {
    const s = await listening()
    s.clock.t = 1234
    s.rec().interim('placca abbondante')
    expect(s.ctrl.getSnapshot().interim).toBe('placca abbondante')
    expect(s.results).toHaveLength(0)
    s.rec().final('placca abbondante virgola sanguinamento punto')
    expect(s.ctrl.getSnapshot().interim).toBe('')
    expect(s.results).toEqual([
      { text: 'Placca abbondante, sanguinamento.', engine: 'webspeech-local', processing: 'dichiarato-dal-browser', incomplete: false, runId: 'run-1', at: 1234 },
    ])
  })

  it('un definitivo ripetuto nell’elenco cumulativo non viene consegnato due volte', async () => {
    const s = await listening()
    s.rec().final('tasca quattro millimetri sul trentasei')
    s.rec().resend()
    s.rec().final('sanguinamento al sondaggio')
    s.rec().resend()
    expect(s.results).toHaveLength(2)
  })

  it('definitivi vuoti o solo spazi: nessun risultato', async () => {
    const s = await listening()
    s.rec().final('   ')
    s.rec().final('')
    expect(s.results).toHaveLength(0)
  })

  it('numeri, negazioni e incertezze arrivano intatti', async () => {
    const s = await listening()
    s.rec().final('non sanguina sul 36')
    s.rec().final('forse tasca di 5 mm, da ricontrollare')
    expect(s.texts()).toEqual(['Non sanguina sul 36', 'Forse tasca di 5 mm, da ricontrollare'])
  })

  it('ogni risultato segnala attività (niente blocco automatico a metà frase)', async () => {
    const onActivity = vi.fn()
    const s = await listening('webspeech-local', { onActivity })
    s.rec().interim('a')
    s.rec().final('a b')
    expect(onActivity).toHaveBeenCalledTimes(2)
  })

  it('un destinatario che lancia non ferma la dettatura: l’errore va a onDeliveryError', async () => {
    const onDeliveryError = vi.fn()
    let n = 0
    const s = await listening('webspeech-local', { onResult: () => { if (n++ === 0) throw new Error('rifiutato') }, onDeliveryError })
    s.rec().final('primo')
    s.rec().final('secondo')
    expect(onDeliveryError).toHaveBeenCalledTimes(1)
    expect(onDeliveryError.mock.calls[0][1]).toMatchObject({ text: 'Primo' })
    expect(n).toBe(2)
    expect(s.ctrl.getSnapshot().state).toBe('ascolto')
  })

  it('setResultHandler: i risultati successivi vanno al nuovo destinatario', async () => {
    const s = await listening()
    const other: string[] = []
    s.rec().final('uno')
    s.ctrl.setResultHandler((r) => other.push(r.text))
    s.rec().final('due')
    expect(s.texts()).toEqual(['Uno'])
    expect(other).toEqual(['Due'])
  })

  it('50 appunti di fila nella stessa corsa: tutti consegnati, in ordine, una volta sola', async () => {
    const s = await listening()
    for (let i = 0; i < 50; i++) {
      s.rec().interim(`appunto ${i}`)
      s.rec().final(`appunto numero ${i}`)
      if (i % 10 === 9) { s.rec().error('no-speech'); s.rec().end(); s.clock.advance(3000) }
    }
    expect(s.results).toHaveLength(50)
    expect(s.texts()[49]).toBe('Appunto numero 49')
    expect(new Set(s.texts()).size).toBe(50)
  })
})

describe('istante dei risultati (QA giro 2)', () => {
  it('at strettamente crescente anche nello stesso millisecondo: risultati identici restano distinguibili', async () => {
    const s = await listening()
    s.clock.t = 5000
    s.rec().results.push({ transcript: 'placca 1', isFinal: true }, { transcript: 'placca 1', isFinal: true })
    s.rec().resend()
    s.rec().final('placca 1')
    expect(s.results.map((r) => r.at)).toEqual([5000, 5001, 5002])
    s.clock.t = 9000
    s.rec().final('placca 2')
    expect(s.results[3].at).toBe(9000)
  })
})

describe('C9 — niente testo perso all’arresto', () => {
  it('un definitivo arrivato dopo stop() e prima di onend viene consegnato; stop() si risolve solo dopo onend', async () => {
    const s = await listening()
    s.rec().interim('ultima frase della')
    let done = false
    const p = s.ctrl.stop().then(() => (done = true))
    expect(s.ctrl.getSnapshot().state).toBe('arresto')
    expect(s.rec().calls).toEqual(['start', 'stop'])
    await flush()
    expect(done).toBe(false)
    s.rec().final('ultima frase della seduta')
    s.rec().end()
    await p
    expect(done).toBe(true)
    expect(s.results).toEqual([expect.objectContaining({ text: 'Ultima frase della seduta', incomplete: false })])
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
    expect(s.states).toEqual(['preparazione', 'ascolto', 'arresto', 'inattivo'])
  })

  it('un intermedio rimasto senza definitivo all’onend viene consegnato come incomplete: true', async () => {
    const s = await listening()
    s.rec().final('primo appunto')
    s.rec().interim('tasca di sei millimetri sul')
    const p = s.ctrl.stop()
    s.rec().end()
    await p
    expect(s.results.map((r) => [r.text, r.incomplete])).toEqual([['Primo appunto', false], ['Tasca di sei millimetri sul', true]])
  })

  it('se onend non arriva: dopo 1500 ms si consegna l’intermedio, si interrompe il riconoscitore e si risolve', async () => {
    const s = await listening()
    s.rec().interim('frase in sospeso')
    let done = false
    const p = s.ctrl.stop().then(() => (done = true))
    s.clock.advance(1499)
    await flush()
    expect(done).toBe(false)
    s.clock.advance(1)
    await p
    expect(s.results).toEqual([expect.objectContaining({ text: 'Frase in sospeso', incomplete: true })])
    expect(s.rec().calls).toEqual(['start', 'stop', 'abort'])
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
  })

  it('risultati in ritardo dopo il tempo massimo: ignorati (niente doppioni), contati in ignoredLate', async () => {
    const s = await listening()
    s.rec().interim('frase')
    const p = s.ctrl.stop()
    s.clock.advance(1500)
    await p
    s.rec().final('frase completa')
    s.rec().error('network')
    s.rec().end()
    expect(s.results).toHaveLength(1)
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'inattivo', ignoredLate: 2 })
  })

  it('doppia pressione di stop: stessa promessa, un solo stop() al riconoscitore; stop da inattivo si risolve subito', async () => {
    const s = await listening()
    const a = s.ctrl.stop()
    const b = s.ctrl.stop()
    expect(b).toBe(a)
    s.rec().end()
    await a
    expect(s.rec().calls.filter((c) => c === 'stop')).toHaveLength(1)
    await expect(s.ctrl.stop()).resolves.toBeUndefined()
    expect(s.clock.pending()).toBe(0)
  })

  it('start durante l’arresto: aspetta la fine, poi parte una nuova corsa; i risultati vecchi restano col vecchio runId', async () => {
    const s = await listening()
    const stopping = s.ctrl.stop()
    const again = s.ctrl.start({ runId: 'run-2', engine: 'webspeech-local' })
    s.recs[0].final('fine della prima')
    s.recs[0].end()
    await stopping
    expect(await again).toBe(true)
    s.rec().final('inizio della seconda')
    expect(s.results.map((r) => [r.runId, r.text])).toEqual([['run-1', 'Fine della prima'], ['run-2', 'Inizio della seconda']])
    expect(s.recs).toHaveLength(2)
  })

  it('pagina nascosta (handleHidden): consegna e ferma, senza riavvio', async () => {
    const s = await listening()
    s.rec().interim('appunto a metà')
    const p = s.ctrl.handleHidden()
    // revisione finale #3: sincrono, niente attesa di onend (in background i timer si fermano)
    expect(s.results).toEqual([expect.objectContaining({ incomplete: true, text: 'Appunto a metà' })])
    s.rec().end()
    await p
    expect(s.results).toHaveLength(1)
    expect(s.rec().calls).toEqual(['start', 'abort'])
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
  })

  it('stop in pausa (pausa già conclusa): si risolve subito', async () => {
    const s = await listening()
    const p = s.ctrl.pause()
    s.rec().end()
    await p
    await s.ctrl.stop()
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
    expect(s.clock.pending()).toBe(0)
  })

  it('stop mentre la pausa aspetta onend: risolve pausa e arresto insieme', async () => {
    const s = await listening()
    const paused = s.ctrl.pause()
    const stopped = s.ctrl.stop()
    s.rec().final('detto prima della pausa')
    s.rec().end()
    await Promise.all([paused, stopped])
    expect(s.texts()).toEqual(['Detto prima della pausa'])
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
  })
})

describe('cancel() — scartare la frase in corso (QA giro 2)', () => {
  it('l’intermedio non viene consegnato; i definitivi già consegnati restano; il riconoscitore è annullato', async () => {
    const s = await listening()
    s.rec().final('placca 1')
    s.rec().interim('frase sbagliata da buttare')
    s.ctrl.cancel()
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'inattivo', interim: '' })
    expect(s.texts()).toEqual(['Placca 1'])
    expect(s.rec().calls).toContain('abort')
    // Eventi in ritardo del riconoscitore annullato: ignorati, niente consegna.
    s.rec().final('frase sbagliata da buttare')
    s.rec().end()
    expect(s.texts()).toEqual(['Placca 1'])
    expect(s.ctrl.getSnapshot().ignoredLate).toBeGreaterThan(0)
    expect(s.clock.pending()).toBe(0)
  })

  it('durante l’arresto: stop() si risolve subito e l’intermedio non è consegnato', async () => {
    const s = await listening()
    s.rec().interim('da scartare')
    let done = false
    const p = s.ctrl.stop().then(() => (done = true))
    s.ctrl.cancel()
    await p
    expect(done).toBe(true)
    expect(s.results).toEqual([])
    expect(s.clock.pending()).toBe(0)
  })

  it('durante la preparazione: la preparazione è annullata, nessun riconoscitore', async () => {
    let release!: (v: boolean) => void
    const s = setup({ prepare: () => new Promise<boolean>((r) => (release = r)) })
    const p = s.ctrl.start({ runId: 'r', engine: 'webspeech-local' })
    s.ctrl.cancel()
    release(true)
    expect(await p).toBe(false)
    expect(s.recs).toHaveLength(0)
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
  })

  it('in pausa e doppia pressione: nessun errore; da inattivo o errore non fa niente', async () => {
    const s = await listening()
    s.rec().interim('detta prima della pausa')
    const paused = s.ctrl.pause()
    s.rec().end() // la pausa salva l'intermedio come incompleto: è già consegnato, resta
    await paused
    s.ctrl.cancel()
    s.ctrl.cancel()
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
    expect(s.results.map((r) => [r.text, r.incomplete])).toEqual([['Detta prima della pausa', true]])
    const e = await listening()
    e.rec().error('audio-capture')
    e.ctrl.cancel()
    expect(e.ctrl.getSnapshot().state).toBe('errore')
  })

  it('dopo cancel si riparte normalmente con start()', async () => {
    const s = await listening()
    s.rec().interim('via')
    s.ctrl.cancel()
    expect(await s.ctrl.start({ runId: 'run-2', engine: 'webspeech-local' })).toBe(true)
    s.rec().final('richiamo tra 4 mesi')
    expect(s.results.map((r) => [r.runId, r.text])).toEqual([['run-2', 'Richiamo tra 4 mesi']])
  })
})

describe('pausa e ripresa', () => {
  it('pausa: ferma il riconoscimento ma tiene la corsa; i definitivi in arrivo sono consegnati; ripresa sullo stesso riconoscitore', async () => {
    const s = await listening()
    const p = s.ctrl.pause()
    expect(s.ctrl.getSnapshot().state).toBe('in-pausa')
    s.rec().final('detto prima')
    s.rec().end()
    await p
    expect(s.texts()).toEqual(['Detto prima'])
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'in-pausa', runId: 'run-1' })
    expect(s.ctrl.resume()).toBe(true)
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', runId: 'run-1', restarts: 0 })
    expect(s.recs).toHaveLength(1)
    expect(s.rec().calls).toEqual(['start', 'stop', 'start'])
    s.rec().final('detto dopo')
    expect(s.results.map((r) => r.runId)).toEqual(['run-1', 'run-1'])
  })

  it('pausa senza onend: dopo 1500 ms intermedio salvato, e alla ripresa un riconoscitore nuovo', async () => {
    const s = await listening()
    s.rec().interim('mezza frase')
    const p = s.ctrl.pause()
    s.clock.advance(1500)
    await p
    expect(s.results).toEqual([expect.objectContaining({ incomplete: true })])
    expect(s.ctrl.resume()).toBe(true)
    expect(s.recs).toHaveLength(2)
    expect(s.rec().calls).toEqual(['start'])
  })

  it('ripresa prima che la pausa finisca: riparte all’onend, non conta come riavvio automatico', async () => {
    const s = await listening()
    const p = s.ctrl.pause()
    expect(s.ctrl.resume()).toBe(true)
    s.rec().end()
    await p
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', restarts: 0 })
    expect(s.rec().calls).toEqual(['start', 'stop', 'start'])
  })

  it('ripresa prima della pausa, e onend che non arriva: dopo il tempo massimo riparte su un riconoscitore nuovo', async () => {
    const s = await listening()
    const p = s.ctrl.pause()
    s.ctrl.resume()
    s.clock.advance(1500)
    await p
    expect(s.recs).toHaveLength(2)
    expect(s.ctrl.getSnapshot().state).toBe('ascolto')
  })

  it('doppie pressioni: pausa in pausa e ripresa in ascolto non fanno niente; pausa da inattivo nemmeno', async () => {
    const s = await listening()
    expect(s.ctrl.resume()).toBe(true)
    const a = s.ctrl.pause()
    const b = s.ctrl.pause()
    expect(b).toBe(a)
    s.rec().end()
    await a
    expect(s.rec().calls).toEqual(['start', 'stop'])
    const t = setup()
    await t.ctrl.pause()
    expect(t.ctrl.resume()).toBe(false)
    expect(t.ctrl.getSnapshot().state).toBe('inattivo')
  })
})

describe('riavvio automatico dopo il silenzio', () => {
  it('no-speech + onend mentre si vuole ascoltare: riparte sullo stesso riconoscitore', async () => {
    const s = await listening()
    s.rec().error('no-speech')
    expect(s.ctrl.getSnapshot().state).toBe('ascolto')
    s.rec().end()
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', restarts: 1 })
    expect(s.rec().calls).toEqual(['start', 'start'])
    expect(s.recs).toHaveLength(1)
  })

  it('un intermedio rimasto a un onend di silenzio non si perde (incompleto) e l’ascolto riparte', async () => {
    const s = await listening()
    s.rec().interim('parola sospesa')
    s.rec().end()
    expect(s.results).toEqual([expect.objectContaining({ incomplete: true })])
    expect(s.ctrl.getSnapshot().state).toBe('ascolto')
  })

  it('al massimo 5 riavvii in 10 s, poi errore "troppi-riavvii"', async () => {
    const s = await listening()
    for (let i = 0; i < 5; i++) {
      s.clock.advance(1000)
      s.rec().end()
      expect(s.ctrl.getSnapshot().state).toBe('ascolto')
    }
    s.clock.advance(1000)
    s.rec().end()
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'errore', restarts: 5, error: { code: 'troppi-riavvii' } })
    expect(s.rec().calls.filter((c) => c === 'start')).toHaveLength(6)
  })

  it('riavvii distanziati (più di 10 s per ogni 5): nessun limite', async () => {
    const s = await listening()
    for (let i = 0; i < 30; i++) {
      s.clock.advance(2100)
      s.rec().end()
    }
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', restarts: 30 })
  })

  it('pagina non visibile: niente riavvio, si ferma', async () => {
    const s = await listening()
    s.setVisible(false)
    s.rec().end()
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
    expect(s.rec().calls).toEqual(['start'])
  })

  it('start() che lancia al riavvio (riconoscitore in stato strano): se ne crea uno nuovo', async () => {
    const s = await listening()
    s.recs[0].running = true // il browser crede di essere ancora avviato
    s.recs[0].onend?.()
    expect(s.recs).toHaveLength(2)
    expect(s.recs[0].calls).toContain('abort')
    expect(s.ctrl.getSnapshot().state).toBe('ascolto')
  })

  it('onend inatteso senza volontà di ascoltare: torna inattivo', async () => {
    const s = await listening()
    // simula una pausa conclusa e poi un onend spurio dello stesso riconoscitore
    const p = s.ctrl.pause()
    s.rec().end()
    await p
    s.rec().end()
    expect(s.ctrl.getSnapshot().state).toBe('in-pausa')
  })
})

describe('errori e interruzioni', () => {
  const fatal: DictationErrorCode[] = ['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported', 'bad-grammar', 'phrases-not-supported']
  for (const code of fatal) {
    it(`${code}: stato errore con messaggio italiano, intermedio salvato come incompleto, niente riavvio`, async () => {
      const s = await listening()
      s.rec().interim('frase interrotta')
      s.rec().error(code)
      const snap = s.ctrl.getSnapshot()
      expect(snap.state).toBe('errore')
      expect(snap.error).toEqual({ code, message: errorMessage(code, 'webspeech-local'), raw: code })
      expect(snap.error!.message.length).toBeGreaterThan(10)
      expect(s.results).toEqual([expect.objectContaining({ text: 'Frase interrotta', incomplete: true })])
      s.rec().end()
      expect(s.rec().calls).toEqual(['start', 'abort'])
      expect(s.ctrl.getSnapshot().state).toBe('errore')
    })
  }

  it('codice sconosciuto: "sconosciuto" con il codice originale', () => {
    expect(dictationError('strano-nuovo')).toEqual({ code: 'sconosciuto', message: 'La dettatura si è interrotta.', raw: 'strano-nuovo' })
  })

  it('network: messaggio diverso per Safari online e per il motore locale', () => {
    expect(errorMessage('network', 'safari-online')).toMatch(/Senza internet la dettatura di Safari/)
    expect(errorMessage('network', 'webspeech-local')).toBe(KEYBOARD_HINT)
  })

  it('aborted (interruzione di sistema) non è un errore: segue onend e si riparte', async () => {
    const s = await listening()
    s.rec().error('aborted')
    s.rec().end()
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', restarts: 1 })
  })

  it('microfono perso a metà frase: l’ultima frase resta (incompleta), il resto già consegnato, si può ripartire', async () => {
    const s = await listening()
    s.rec().final('sondaggio completato')
    s.rec().interim('tasca di cinque millimetri sul ventisei')
    s.rec().error('audio-capture')
    expect(s.results.map((r) => [r.text, r.incomplete])).toEqual([
      ['Sondaggio completato', false],
      ['Tasca di cinque millimetri sul ventisei', true],
    ])
    expect(s.ctrl.getSnapshot().error?.message).toBe('Nessun microfono trovato.')
    expect(await s.ctrl.start({ runId: 'run-2', engine: 'webspeech-local' })).toBe(true)
    expect(s.recs).toHaveLength(2)
  })

  it('errore durante l’arresto: stop() si risolve comunque e lo stato resta errore (da mostrare)', async () => {
    const s = await listening()
    const p = s.ctrl.stop()
    s.rec().error('network')
    await p
    expect(s.ctrl.getSnapshot().state).toBe('errore')
    expect(s.clock.pending()).toBe(0)
  })

  it('errore durante la pausa: la pausa si risolve', async () => {
    const s = await listening()
    const p = s.ctrl.pause()
    s.rec().error('audio-capture')
    await p
    expect(s.ctrl.getSnapshot().state).toBe('errore')
  })
})

describe('C10 — trattamento dichiarato, mai verificato', () => {
  it('processingOf: locale = dichiarato dal browser, Safari = server', () => {
    expect(processingOf('webspeech-local')).toBe('dichiarato-dal-browser')
    expect(processingOf('safari-online')).toBe('server')
  })

  it('le etichette e i messaggi non affermano mai come fatto che l’audio resta sul telefono', () => {
    const texts = [
      processingLabel('dichiarato-dal-browser'),
      processingLabel('server'),
      processingLabel('sconosciuto'),
      ...(['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported', 'bad-grammar', 'phrases-not-supported', 'locale-non-disponibile', 'avvio-fallito', 'troppi-riavvii', 'sconosciuto'] as const).flatMap(
        (c) => [errorMessage(c, 'webspeech-local'), errorMessage(c, 'safari-online')],
      ),
    ]
    for (const t of texts) expect(t).not.toMatch(/sul telefono|resta sul|verificat[oa] sul|garantit/i)
    expect(processingLabel('dichiarato-dal-browser')).toMatch(/secondo il browser/)
  })
})

describe('capacità del dispositivo — matrice', () => {
  const base: DictationEnv = { hasSpeechRecognition: false, hasAvailableApi: false, availability: undefined, isWebKit: false, isIOS: false, isAndroid: false, standalone: false, consentOnline: false }
  const env = (p: Partial<DictationEnv>): DictationEnv => ({ ...base, ...p })
  const iosSafari = env({ hasSpeechRecognition: true, isWebKit: true, isIOS: true })

  it('iPhone Safari (scheda): niente locale, Safari online solo col consenso, altrimenti tastiera', () => {
    const c = detectCapabilities(iosSafari)
    expect(c.engines['webspeech-local']).toMatchObject({ available: false, reason: 'solo-online' })
    expect(c.engines['safari-online']).toMatchObject({ available: false, needsConsent: true, processing: 'server', reason: 'consenso-mancante' })
    expect(c).toMatchObject({ preferred: 'tastiera', onlinePossible: true, localPossible: false })
    const ok = detectCapabilities({ ...iosSafari, consentOnline: true })
    expect(ok.engines['safari-online']).toMatchObject({ available: true, reason: 'consenso-dato' })
    expect(ok.preferred).toBe('safari-online')
  })

  it('iPhone web app sulla Home (standalone): stesse regole della scheda', () => {
    const tab = detectCapabilities(iosSafari)
    const pwa = detectCapabilities({ ...iosSafari, standalone: true })
    expect(pwa).toEqual(tab)
  })

  it('iPhone senza Web Speech (es. WebView vecchia): solo tastiera', () => {
    const c = detectCapabilities(env({ isWebKit: true, isIOS: true }))
    expect(c).toMatchObject({ preferred: 'tastiera', onlinePossible: false })
    expect(c.engines['safari-online'].reason).toBe('nessuna-api')
  })

  it('Chrome Android: riconoscimento solo online → non disponibile, mai "Safari", tastiera', () => {
    for (const availability of [undefined, 'unavailable', 'errore'] as const) {
      for (const hasAvailableApi of [false, true]) {
        const c = detectCapabilities(env({ hasSpeechRecognition: true, hasAvailableApi, availability: hasAvailableApi ? availability : undefined, isAndroid: true }))
        expect(c.engines['webspeech-local'].available).toBe(false)
        expect(c.engines['safari-online'].available).toBe(false)
        expect(c).toMatchObject({ preferred: 'tastiera', onlinePossible: false })
      }
    }
    // anche con il consenso salvato (es. da un vecchio iPhone sincronizzato): su Android mai Safari online
    expect(detectCapabilities(env({ hasSpeechRecognition: true, isAndroid: true, consentOnline: true })).engines['safari-online'].available).toBe(false)
  })

  it('Android che un giorno dichiarasse il locale: si usa, ma resta "dichiarato dal browser"', () => {
    const c = detectCapabilities(env({ hasSpeechRecognition: true, hasAvailableApi: true, availability: 'available', isAndroid: true }))
    expect(c.engines['webspeech-local']).toMatchObject({ available: true, processing: 'dichiarato-dal-browser' })
  })

  it('Chrome/Edge desktop con italiano locale: motore locale preferito', () => {
    const c = detectCapabilities(env({ hasSpeechRecognition: true, hasAvailableApi: true, availability: 'available' }))
    expect(c.engines['webspeech-local']).toMatchObject({ available: true, reason: 'locale-dichiarato', processing: 'dichiarato-dal-browser', needsConsent: false })
    expect(c).toMatchObject({ preferred: 'webspeech-local', localPossible: true, onlinePossible: false })
  })

  it('Chrome/Edge desktop con italiano da scaricare: possibile (install al tocco), non ancora disponibile', () => {
    for (const availability of ['downloadable', 'downloading'] as const) {
      const c = detectCapabilities(env({ hasSpeechRecognition: true, hasAvailableApi: true, availability }))
      expect(c.engines['webspeech-local']).toMatchObject({ available: false, reason: 'locale-da-scaricare' })
      expect(c).toMatchObject({ preferred: 'webspeech-local', localPossible: true })
    }
  })

  it('Chrome/Edge desktop senza italiano locale: tastiera (il riconoscimento online non si usa)', () => {
    const c = detectCapabilities(env({ hasSpeechRecognition: true, hasAvailableApi: true, availability: 'unavailable' }))
    expect(c.engines['webspeech-local'].reason).toBe('locale-non-disponibile')
    expect(c).toMatchObject({ preferred: 'tastiera', onlinePossible: false })
    expect(detectCapabilities(env({ hasSpeechRecognition: true, hasAvailableApi: true, availability: 'errore' })).preferred).toBe('tastiera')
  })

  it('Chrome desktop vecchio (riconoscimento senza available()): solo online → tastiera', () => {
    const c = detectCapabilities(env({ hasSpeechRecognition: true }))
    expect(c.engines['webspeech-local'].reason).toBe('solo-online')
    expect(c.preferred).toBe('tastiera')
  })

  it('Firefox desktop: senza API → tastiera; dalla 161 con locale dichiarato → locale', () => {
    expect(detectCapabilities(env({})).engines['webspeech-local'].reason).toBe('nessuna-api')
    expect(detectCapabilities(env({})).preferred).toBe('tastiera')
    expect(detectCapabilities(env({ hasSpeechRecognition: true, hasAvailableApi: true, availability: 'available' })).preferred).toBe('webspeech-local')
  })

  it('Safari su Mac: come iPhone (online solo col consenso)', () => {
    const c = detectCapabilities(env({ hasSpeechRecognition: true, isWebKit: true }))
    expect(c).toMatchObject({ onlinePossible: true, preferred: 'tastiera' })
  })

  it('Safari futuro con locale dichiarato: il locale vince, Safari online non si propone', () => {
    const c = detectCapabilities(env({ hasSpeechRecognition: true, hasAvailableApi: true, availability: 'available', isWebKit: true, isIOS: true, consentOnline: true }))
    expect(c).toMatchObject({ preferred: 'webspeech-local', onlinePossible: false })
    expect(c.engines['safari-online'].available).toBe(false)
  })

  it('la tastiera è sempre disponibile e il suo trattamento è "sconosciuto"', () => {
    for (const e of [base, iosSafari, env({ hasSpeechRecognition: true, hasAvailableApi: true, availability: 'available' })]) {
      expect(detectCapabilities(e).engines.tastiera).toEqual({ id: 'tastiera', available: true, processing: 'sconosciuto', needsConsent: false, reason: 'sempre' })
    }
  })

  it('il consenso non è mai acceso dal rilevamento (funzione pura, ambiente immutato)', () => {
    const e = Object.freeze({ ...iosSafari })
    detectCapabilities(e)
    expect(e.consentOnline).toBe(false)
  })
})

describe('revisione finale #1/#6 — nuovo tocco durante l’arresto: riconoscitore nuovo avviato DENTRO il tocco', () => {
  it('Safari online: start durante l’arresto crea e avvia il nuovo riconoscitore in modo sincrono', () => {
    const s = setup()
    void s.ctrl.start({ runId: 'A', engine: 'safari-online' })
    s.rec().final('placca 18')
    s.rec().interim('sanguinamento al 16')
    void s.ctrl.stop()
    expect(s.ctrl.getSnapshot().state).toBe('arresto')
    void s.ctrl.start({ runId: 'B', engine: 'safari-online' })
    // nessun await: il secondo riconoscitore esiste ed è già partito
    expect(s.recs).toHaveLength(2)
    expect(s.recs[1].calls).toEqual(['start'])
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', runId: 'B' })
  })

  it('i risultati in ritardo del vecchio riconoscitore restano col VECCHIO runId; nulla perso, nessun doppione', async () => {
    const s = setup()
    void s.ctrl.start({ runId: 'A', engine: 'safari-online' })
    const old = s.rec()
    old.final('placca 18')
    old.interim('sanguinamento al')
    const stopped = s.ctrl.stop()
    void s.ctrl.start({ runId: 'B', engine: 'safari-online' })
    const fresh = s.rec()
    fresh.interim('tasca')
    old.final('sanguinamento al 16') // definitivo in ritardo della vecchia corsa
    fresh.final('tasca 5 mm sul 26')
    old.end()
    await stopped // stop() si risolve quando la vecchia corsa ha consegnato tutto (C9)
    expect(s.results.map((r) => [r.runId, r.text, r.incomplete])).toEqual([
      ['A', 'Placca 18', false],
      ['A', 'Sanguinamento al 16', false],
      ['B', 'Tasca 5 mm sul 26', false],
    ])
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', runId: 'B', interim: '' })
    // dopo onend la vecchia corsa è chiusa: eventi successivi ignorati
    old.final('fantasma')
    expect(s.results.map((r) => r.text)).not.toContain('Fantasma')
  })

  it('vecchio riconoscitore che non chiude: dopo il tempo massimo l’intermedio diventa incompleto col vecchio runId', async () => {
    const s = setup()
    void s.ctrl.start({ runId: 'A', engine: 'safari-online' })
    const old = s.rec()
    old.interim('non sanguina, forse 4 mm')
    const stopped = s.ctrl.stop()
    void s.ctrl.start({ runId: 'B', engine: 'safari-online' })
    s.clock.advance(1500)
    await stopped
    expect(s.results.map((r) => [r.runId, r.text, r.incomplete])).toEqual([['A', 'Non sanguina, forse 4 mm', true]])
    expect(old.calls).toContain('abort')
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', runId: 'B' })
  })

  it('il nuovo start() lancia perché il vecchio tiene il microfono: si chiude il vecchio (intermedio salvato) e si riprova nello stesso tocco', () => {
    let n = 0
    const s = setup({
      createRecognizer: () => {
        const r = new FakeRecognizer()
        if (++n === 2) r.failStart = true
        s.recs.push(r)
        return r
      },
    })
    void s.ctrl.start({ runId: 'A', engine: 'safari-online' })
    s.rec().interim('mobilità grado 1')
    void s.ctrl.stop()
    void s.ctrl.start({ runId: 'B', engine: 'safari-online' })
    expect(s.recs).toHaveLength(3)
    expect(s.recs[2].calls).toEqual(['start'])
    expect(s.results.map((r) => [r.runId, r.text, r.incomplete])).toEqual([['A', 'Mobilità grado 1', true]])
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'ascolto', runId: 'B' })
  })

  it('cambio corsa mentre ascolta (cambio paziente): anche qui il nuovo riconoscitore parte subito', () => {
    const s = setup()
    void s.ctrl.start({ runId: 'A', engine: 'safari-online' })
    s.rec().interim('paziente A')
    void s.ctrl.start({ runId: 'B', engine: 'safari-online' })
    expect(s.recs).toHaveLength(2)
    expect(s.recs[0].calls).toEqual(['start', 'stop'])
    expect(s.recs[1].calls).toEqual(['start'])
    s.recs[0].end()
    expect(s.results.map((r) => [r.runId, r.text, r.incomplete])).toEqual([['A', 'Paziente A', true]])
  })

  it('doppia pressione durante l’arresto con lo stesso nuovo runId: un solo avvio (idempotente)', async () => {
    const s = setup()
    void s.ctrl.start({ runId: 'A', engine: 'safari-online' })
    void s.ctrl.stop()
    void s.ctrl.start({ runId: 'B', engine: 'safari-online' })
    expect(await s.ctrl.start({ runId: 'B', engine: 'safari-online' })).toBe(false)
    expect(s.recs).toHaveLength(2)
    expect(s.recs[1].calls).toEqual(['start'])
  })
})

/** `process` di Node (vitest), senza i tipi di Node nel progetto. */
const proc = (globalThis as unknown as { process: { on(e: string, f: () => void): void; off(e: string, f: () => void): void } }).process

describe('revisione finale #2 — onResult che restituisce una promessa rifiutata', () => {
  it('nessun rifiuto non gestito: l’errore arriva a onDeliveryError col risultato', async () => {
    const errors: [unknown, string][] = []
    const unhandled = vi.fn()
    proc.on('unhandledRejection', unhandled)
    try {
      const s = setup({
        onResult: () => Promise.reject(new Error('repository giù (sintetico)')),
        onDeliveryError: (err, r) => errors.push([err, r.text]),
      })
      await s.ctrl.start({ runId: 'r', engine: 'webspeech-local' })
      s.rec().final('placca 30%')
      await flush()
      await flush()
      expect(errors).toEqual([[new Error('repository giù (sintetico)'), 'Placca 30%']])
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      proc.off('unhandledRejection', unhandled)
    }
  })

  it('senza onDeliveryError il rifiuto viene comunque gestito (niente rifiuto non gestito)', async () => {
    const unhandled = vi.fn()
    proc.on('unhandledRejection', unhandled)
    try {
      const s = setup({ onResult: () => Promise.reject(new Error('x')) })
      await s.ctrl.start({ runId: 'r', engine: 'webspeech-local' })
      s.rec().final('uno')
      await flush()
      await flush()
      expect(unhandled).not.toHaveBeenCalled()
      expect(s.ctrl.getSnapshot().state).toBe('ascolto')
    } finally {
      proc.off('unhandledRejection', unhandled)
    }
  })
})

describe('revisione finale #3/#7 — stopNow(): consegna sincrona (pagehide, smontaggio)', () => {
  it('consegna SUBITO l’intermedio come incompleto, ferma, ignora gli eventi successivi', async () => {
    const s = await listening()
    s.rec().final('placca 20%')
    s.rec().interim('tasca 6 mm sul')
    s.ctrl.stopNow()
    expect(s.results.map((r) => [r.text, r.incomplete])).toEqual([
      ['Placca 20%', false],
      ['Tasca 6 mm sul', true],
    ])
    expect(s.ctrl.getSnapshot()).toMatchObject({ state: 'inattivo', interim: '' })
    expect(s.rec().calls).toContain('abort')
    s.rec().final('tasca 6 mm sul 17') // in ritardo: già salvato come incompleto, non si duplica
    expect(s.results).toHaveLength(2)
    expect(s.clock.pending()).toBe(0)
  })

  it('durante un arresto in corso: risolve stop() dopo aver consegnato tutto', async () => {
    const s = await listening()
    s.rec().interim('ultima frase')
    const p = s.ctrl.stop()
    s.ctrl.stopNow()
    await p
    expect(s.results.map((r) => [r.text, r.incomplete])).toEqual([['Ultima frase', true]])
  })

  it('handleHidden è sincrono: alla fine della chiamata le ultime parole sono già consegnate', () => {
    const s = setup()
    void s.ctrl.start({ runId: 'r', engine: 'safari-online' })
    s.rec().interim('appunto a metà')
    void s.ctrl.handleHidden()
    expect(s.results.map((r) => [r.text, r.incomplete])).toEqual([['Appunto a metà', true]])
    expect(s.ctrl.getSnapshot().state).toBe('inattivo')
  })

  it('consegna anche una vecchia corsa ancora in chiusura (dopo un nuovo tocco durante l’arresto)', () => {
    const s = setup()
    void s.ctrl.start({ runId: 'A', engine: 'safari-online' })
    s.rec().interim('vecchia')
    void s.ctrl.stop()
    void s.ctrl.start({ runId: 'B', engine: 'safari-online' })
    s.rec().interim('nuova')
    s.ctrl.stopNow()
    expect(s.results.map((r) => [r.runId, r.text, r.incomplete])).toEqual([
      ['A', 'Vecchia', true],
      ['B', 'Nuova', true],
    ])
  })
})

describe('revisione finale #8 — testi: quelli di prima restano identici (i testi sono di Codex)', () => {
  it('i messaggi che esistevano prima della Fase 1 non cambiano', () => {
    expect(errorMessage('not-allowed')).toBe('Il microfono non è consentito: abilitalo nelle impostazioni del browser.')
    expect(errorMessage('service-not-allowed')).toBe('La dettatura non è disponibile in questo browser.')
    expect(errorMessage('audio-capture')).toBe('Nessun microfono trovato.')
    expect(errorMessage('network')).toBe(KEYBOARD_HINT)
    expect(errorMessage('network', 'safari-online')).toBe('Senza internet la dettatura di Safari non funziona: usa il microfono della tastiera.')
    expect(errorMessage('language-not-supported')).toBe('Italiano non disponibile per la dettatura.')
    expect(errorMessage('avvio-fallito')).toBe('La dettatura non è partita: riprova.')
    expect(errorMessage('sconosciuto')).toBe('La dettatura si è interrotta.')
  })
})
