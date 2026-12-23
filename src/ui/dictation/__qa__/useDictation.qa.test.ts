/**
 * QA Fase 1 (Agente 3) — useDictation con la STESSA API pubblica usata oggi da src/pages/Chair.tsx
 * ({ listening, interim, error, preparing, start, stop, supported, onlinePossible }), provata in jsdom con un
 * finto window.SpeechRecognition. Dati sintetici. Alcune prove falliscono sul codice di prima della Fase 1
 * (C9, C11, doppio avvio, riavvii senza limite, pagehide): sono le regressioni che la Fase 1 deve chiudere.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { setOnlineDictation, useDictation } from '../../useDictation'
import {
  USER_AGENTS,
  VENDORS,
  loose,
  makeRecognizerCtor,
  type BrowserProfile,
  type FakeCtor,
  type FakeCtorOptions,
} from '../../../domain/chair/__qa__/fakes'

type W = Record<string, unknown>
const w = window as unknown as W

function setBrowser(browser: BrowserProfile) {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => USER_AGENTS[browser] })
  Object.defineProperty(navigator, 'vendor', { configurable: true, get: () => VENDORS[browser] })
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => (/iPhone|Android/.test(USER_AGENTS[browser]) ? 5 : 0) })
}

function install(browser: BrowserProfile, opts: FakeCtorOptions | null, prefixed = false): FakeCtor | undefined {
  setBrowser(browser)
  delete w.SpeechRecognition
  delete w.webkitSpeechRecognition
  if (!opts) return undefined
  const C = makeRecognizerCtor(opts)
  w[prefixed ? 'webkitSpeechRecognition' : 'SpeechRecognition'] = C
  return C
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' })
}

const wait = (ms: number) => act(async () => {
  await new Promise((r) => setTimeout(r, ms))
})

function mount() {
  const texts: string[] = []
  const onText = vi.fn((t: string) => {
    texts.push(t)
  })
  const hook = renderHook(() => useDictation(onText))
  return { ...hook, texts, onText }
}

async function startHook(h: ReturnType<typeof mount>) {
  await act(async () => {
    await h.result.current.start()
  })
  await wait(0)
}

async function stopHook(h: ReturnType<typeof mount>) {
  await act(async () => {
    const p = h.result.current.stop() as unknown
    if (p && typeof (p as Promise<void>).then === 'function') await p
  })
}

const running = (C: FakeCtor) => C.instances.filter((r) => r.running).length

beforeEach(() => {
  localStorage.clear()
  setVisibility('visible')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete w.SpeechRecognition
  delete w.webkitSpeechRecognition
  localStorage.clear()
})

describe('QA useDictation — API pubblica invariata (Chair.tsx non cambia)', () => {
  it('restituisce gli stessi campi di oggi', () => {
    install('chromeDesktop', { availability: ['available'] })
    const h = mount()
    for (const k of ['listening', 'interim', 'error', 'preparing', 'start', 'stop', 'supported', 'onlinePossible']) {
      expect(h.result.current, k).toHaveProperty(k)
    }
    expect(typeof h.result.current.start).toBe('function')
    expect(typeof h.result.current.stop).toBe('function')
    expect(h.result.current.listening).toBe(false)
  })
})

describe('QA useDictation — Chrome/Edge desktop, riconoscimento sul dispositivo', () => {
  it('avvio, intermedi alla UI, definitivi a onText (passati da tidyDictation)', async () => {
    const C = install('chromeDesktop', { availability: ['available'] })!
    const h = mount()
    await startHook(h)
    expect(h.result.current.listening).toBe(true)
    const r = C.last()
    expect(r.lang).toBe('it-IT')
    expect(r.processLocally).toBe(true)
    act(() => {
      r.interim('non presenta')
    })
    expect(loose(h.result.current.interim)).toContain('non presenta')
    act(() => {
      r.final('non presenta tartaro punto')
    })
    expect(h.texts.map(loose)).toEqual(['non presenta tartaro'])
    expect(h.result.current.interim).toBe('')
  })

  it('doppio tocco su "Detta" (due start senza attendere): un solo riconoscitore in ascolto', async () => {
    const C = install('chromeDesktop', { availability: ['available'] })!
    const h = mount()
    await act(async () => {
      await Promise.all([h.result.current.start(), h.result.current.start()])
    })
    await wait(0)
    expect(running(C)).toBe(1)
  })

  it('doppio stop: nessuna eccezione, nessun frammento doppio', async () => {
    const C = install('chromeDesktop', { availability: ['available'], onStop: 'drop-then-end', stopLatencyMs: 20 })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().interim('placca 18')
    })
    await act(async () => {
      h.result.current.stop()
      h.result.current.stop()
    })
    await wait(300)
    expect(h.texts.filter((t) => loose(t) === 'placca 18').length).toBeLessThanOrEqual(1)
    expect(h.result.current.listening).toBe(false)
  })
})

describe('QA useDictation — C9: nessuna perdita degli ultimi frammenti', () => {
  it('definitivo arrivato dopo stop() e prima di onend: consegnato', async () => {
    const C = install('chromeDesktop', { availability: ['available'], onStop: 'finalize-then-end', stopLatencyMs: 50 })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().interim('tasca 4,5 mm distale del 46')
    })
    await stopHook(h)
    await wait(120)
    expect(h.texts.map(loose)).toEqual(['tasca 4,5 mm distale del 46'])
  })

  it('intermedio senza definitivo all’arresto: consegnato comunque (incompleto)', async () => {
    const C = install('chromeDesktop', { availability: ['available'], onStop: 'drop-then-end', stopLatencyMs: 50 })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().interim('forse ipersensibilità sul 21')
    })
    await stopHook(h)
    await wait(120)
    expect(h.texts.map(loose)).toEqual(['forse ipersensibilità sul 21'])
  })

  it('uscita dalla schermata (smontaggio) a metà frase: l’intermedio arriva a onText', async () => {
    const C = install('chromeDesktop', { availability: ['available'], onStop: 'drop-then-end', stopLatencyMs: 10 })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().interim('non ho fatto air polishing')
    })
    h.unmount()
    await wait(1700)
    expect(h.texts.map(loose)).toEqual(['non ho fatto air polishing'])
    expect(running(C)).toBe(0)
  })

  it('pagehide a metà frase: l’intermedio arriva a onText e il microfono si spegne', async () => {
    const C = install('chromeDesktop', { availability: ['available'], onStop: 'drop-then-end', stopLatencyMs: 10 })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().interim('richiamo tra 4 mesi')
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    await wait(1700)
    expect(h.texts.map(loose)).toEqual(['richiamo tra 4 mesi'])
    expect(running(C)).toBe(0)
    expect(h.result.current.listening).toBe(false)
  })

  it('app in background (visibilitychange → hidden) a metà frase: intermedio consegnato, niente riavvio', async () => {
    const C = install('chromeDesktop', { availability: ['available'], onStop: 'drop-then-end', stopLatencyMs: 10 })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().interim('due punti di sanguinamento sul 16')
    })
    act(() => {
      setVisibility('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await wait(1700)
    expect(h.texts.map(loose)).toEqual(['due punti di sanguinamento sul 16'])
    expect(running(C)).toBe(0)
  })

  it('onend che non arriva mai: lo stop non resta appeso oltre ~1,5 s e l’intermedio non si perde', async () => {
    const C = install('chromeDesktop', { availability: ['available'], onStop: 'hang' })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().interim('mobilità di grado 1 sul 41')
    })
    let resolved = false
    await act(async () => {
      const p = h.result.current.stop() as unknown
      if (p && typeof (p as Promise<void>).then === 'function') void (p as Promise<void>).then(() => (resolved = true))
      else resolved = true
    })
    await wait(1800)
    expect(resolved).toBe(true)
    expect(h.texts.map(loose)).toEqual(['mobilità di grado 1 sul 41'])
    expect(h.result.current.listening).toBe(false)
  })
})

describe('QA useDictation — microfono indisponibile e interruzioni', () => {
  for (const code of ['not-allowed', 'audio-capture', 'service-not-allowed', 'language-not-supported'] as const) {
    it(`errore "${code}": messaggio italiano, ascolto spento, nessun riavvio`, async () => {
      const C = install('chromeDesktop', { availability: ['available'], failOnStartWith: code })!
      const h = mount()
      await startHook(h)
      await wait(50)
      expect(h.result.current.error).toBeTruthy()
      expect(h.result.current.error).not.toBe(code)
      expect(h.result.current.listening).toBe(false)
      expect(C.instances.reduce((n, r) => n + r.startCalls, 0)).toBe(1)
    })
  }

  it('microfono perso a metà: il frammento in corso arriva a onText, poi errore', async () => {
    const C = install('chromeDesktop', { availability: ['available'] })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().final('placca 1')
      C.last().interim('placca 18 sul')
      C.last().error('audio-capture')
      C.last().end()
    })
    await wait(50)
    expect(h.texts.map(loose)).toEqual(['placca 1', 'placca 18 sul'])
    expect(h.result.current.error).toBeTruthy()
    expect(h.result.current.listening).toBe(false)
  })

  it('silenzio: si riparte da soli, ma al massimo 5 volte in 10 s', async () => {
    const C = install('chromeDesktop', { availability: ['available'] })!
    const h = mount()
    await startHook(h)
    for (let i = 0; i < 10; i++) {
      const live = C.instances.find((r) => r.running)
      if (!live) break
      act(() => {
        live.end()
      })
      await wait(20)
    }
    const starts = C.instances.reduce((n, r) => n + r.startCalls, 0)
    expect(starts).toBeLessThanOrEqual(6)
    expect(running(C)).toBe(0)
  })

  it('pagina nascosta: nessun riavvio dopo il silenzio', async () => {
    const C = install('chromeDesktop', { availability: ['available'] })!
    const h = mount()
    await startHook(h)
    setVisibility('hidden')
    act(() => {
      C.last().end()
    })
    await wait(50)
    expect(running(C)).toBe(0)
  })

  it('italiano non disponibile sul dispositivo: niente riconoscitore, messaggio che indirizza alla tastiera', async () => {
    const C = install('chromeDesktop', { availability: ['unavailable'] })!
    const h = mount()
    await startHook(h)
    expect(C.instances).toHaveLength(0)
    expect(h.result.current.error).toMatch(/tastiera/i)
  })
})

describe('QA useDictation — iPhone, Android, ripiego manuale, consenso', () => {
  it('Chrome Android (riconoscimento solo online): non supportato, niente proposta Safari (C11), nessun riconoscitore', async () => {
    const C = install('chromeAndroid', { noLocalApi: true }, true)!
    const h = mount()
    expect(h.result.current.supported).toBe(false)
    expect(h.result.current.onlinePossible).toBe(false)
    await startHook(h)
    expect(C.instances).toHaveLength(0)
  })

  it('Safari iPhone senza consenso: nessun riconoscitore creato (niente cloud senza consenso)', async () => {
    const C = install('safariIphone', { noLocalApi: true }, true)!
    const h = mount()
    expect(h.result.current.supported).toBe(false)
    expect(h.result.current.onlinePossible).toBe(true)
    await startHook(h)
    expect(C.instances).toHaveLength(0)
    expect(h.result.current.listening).toBe(false)
  })

  it('Safari iPhone con consenso: start() sincrono dentro il tocco, senza processLocally', async () => {
    setOnlineDictation(true)
    const C = install('safariIphone', { noLocalApi: true }, true)!
    const h = mount()
    act(() => {
      void h.result.current.start()
      // Safari vuole recognition.start() nello stesso tocco: nessun await prima.
      expect(C.instances).toHaveLength(1)
      expect(C.last().startCalls).toBe(1)
    })
    expect(C.last().processLocally).not.toBe(true)
    await wait(0)
    act(() => {
      C.last().final('riferisce dolore al freddo')
    })
    expect(h.texts.map(loose)).toEqual(['riferisce dolore al freddo'])
  })

  it('Safari con consenso ma senza rete: errore che indirizza alla tastiera', async () => {
    setOnlineDictation(true)
    const C = install('safariIphone', { noLocalApi: true }, true)!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().error('network')
      C.last().end()
    })
    await wait(20)
    expect(h.result.current.error).toMatch(/tastiera|internet/i)
    expect(h.result.current.listening).toBe(false)
  })

  it('browser senza riconoscimento vocale: non supportato, nessuna proposta online', () => {
    install('firefoxDesktop', null)
    const h = mount()
    expect(h.result.current.supported).toBe(false)
    expect(h.result.current.onlinePossible).toBe(false)
  })
})

describe('QA useDictation — niente audio', () => {
  it('un ciclo completo non chiama getUserMedia, MediaRecorder né AudioContext', async () => {
    const gum = vi.fn()
    const rec = vi.fn()
    const ctx = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } })
    vi.stubGlobal('MediaRecorder', rec)
    vi.stubGlobal('AudioContext', ctx)
    vi.stubGlobal('webkitAudioContext', ctx)
    const C = install('chromeDesktop', { availability: ['available'], stopLatencyMs: 5 })!
    const h = mount()
    await startHook(h)
    act(() => {
      C.last().interim('placca')
      C.last().final('placca 18')
    })
    await stopHook(h)
    await wait(30)
    h.unmount()
    expect(gum).not.toHaveBeenCalled()
    expect(rec).not.toHaveBeenCalled()
    expect(ctx).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
