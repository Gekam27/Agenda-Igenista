/**
 * useDictation sul controller di Fase 1 (Agente 2): stessa API usata da Chair.tsx, C9 (niente testo perso
 * all'arresto, allo smontaggio, all'uscita della pagina), C10, consenso Safari, Android. Finti costruttori.
 */
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as legacy from '../useDictation'
import { KEYBOARD_HINT, ONLINE_KEY, dictationSupported, onlineDictationPossible, setOnlineDictation, useDictation } from '../useDictation'
import type { DictationResult } from '../../domain/chair/types'
import { UA, fakeCtor } from './testing/fakeWebSpeech'
import type { SRCtor } from './webSpeech'

type W = { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }
function install(ua: string, ctor?: SRCtor, prefixed = false) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
  const w = window as unknown as W
  delete w.SpeechRecognition
  delete w.webkitSpeechRecognition
  if (ctor) w[prefixed ? 'webkitSpeechRecognition' : 'SpeechRecognition'] = ctor
}

afterEach(() => {
  cleanup()
  install(navigator.userAgent)
  localStorage.clear()
})

function hook(ua: string, f: ReturnType<typeof fakeCtor> | undefined, prefixed = false) {
  install(ua, f?.ctor, prefixed)
  const got: [string, DictationResult][] = []
  const r = renderHook(() => useDictation(useCallback((t: string, res: DictationResult) => void got.push([t, res]), [])))
  return { ...r, got, texts: () => got.map(([t]) => t) }
}

describe('useDictation — stessa API pubblica di prima', () => {
  it('esporta ancora tutto ciò che usano Chair.tsx e i test', () => {
    for (const k of ['tidyDictation', 'ensureLocalRecognition', 'ONLINE_KEY', 'onlineDictationAllowed', 'setOnlineDictation', 'onlineDictationPossible', 'dictationSupported', 'KEYBOARD_HINT', 'useDictation'])
      expect(legacy).toHaveProperty(k)
    expect(ONLINE_KEY).toBe('dettatura-online-consenso')
  })

  it('restituisce { listening, interim, error, preparing, start, stop, supported, onlinePossible }', () => {
    const { result } = hook(UA.desktopChrome, fakeCtor({ available: ['available'] }))
    expect(result.current).toMatchObject({ listening: false, interim: '', error: undefined, preparing: false, supported: true, onlinePossible: false })
    expect(typeof result.current.start).toBe('function')
    expect(typeof result.current.stop).toBe('function')
  })
})

describe('useDictation — motore locale (Chrome/Edge desktop)', () => {
  it('ascolta, mostra l’intermedio, consegna i definitivi con il trattamento dichiarato dal browser', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => h.result.current.start())
    expect(h.result.current.listening).toBe(true)
    expect(f.instances[0]).toMatchObject({ lang: 'it-IT', processLocally: true })
    act(() => f.instances[0].interim('placca abbondante'))
    expect(h.result.current.interim).toBe('placca abbondante')
    act(() => f.instances[0].final('placca abbondante virgola sanguinamento'))
    expect(h.got).toEqual([['Placca abbondante, sanguinamento', expect.objectContaining({ engine: 'webspeech-local', processing: 'dichiarato-dal-browser', incomplete: false })]])
    expect(h.result.current.processing).toBe('dichiarato-dal-browser')
  })

  it('italiano da scaricare: preparing durante lo scaricamento, poi ascolto', async () => {
    let done!: (v: boolean) => void
    // QA giro 2: nessuna sonda all'apertura, quindi available() risponde solo a ensureLocalRecognition (prima/dopo install).
    const f = fakeCtor({ available: ['downloadable', 'available'] })
    Object.assign(f.ctor, { install: () => new Promise<boolean>((r) => (done = r)) })
    const h = hook(UA.desktopEdge, f)
    let started!: Promise<boolean>
    act(() => void (started = h.result.current.start()))
    await waitFor(() => expect(h.result.current.preparing).toBe(true))
    await act(async () => {
      done(true)
      await started
    })
    expect(h.result.current).toMatchObject({ preparing: false, listening: true })
  })

  it('italiano non disponibile: nessun riconoscitore, errore con il rimando alla tastiera', async () => {
    const f = fakeCtor({ available: ['unavailable'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => h.result.current.start())
    expect(f.instances).toHaveLength(0)
    expect(h.result.current.error).toBe(KEYBOARD_HINT)
    await waitFor(() => expect(h.result.current.supported).toBe(false))
  })

  it('doppia pressione di start: un solo riconoscitore', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => Promise.all([h.result.current.start(), h.result.current.start()]))
    expect(f.instances).toHaveLength(1)
    await act(() => h.result.current.start())
    expect(f.instances).toHaveLength(1)
  })

  it('microfono negato: messaggio italiano', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => h.result.current.start())
    act(() => f.instances[0].error('not-allowed'))
    expect(h.result.current).toMatchObject({ listening: false, error: 'Il microfono non è consentito: abilitalo nelle impostazioni del browser.' })
  })

  it('pausa e ripresa restano nella stessa corsa', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => h.result.current.start())
    let paused!: Promise<void>
    act(() => void (paused = h.result.current.pause()))
    expect(h.result.current.state).toBe('in-pausa')
    expect(h.result.current.listening).toBe(true)
    await act(async () => {
      f.instances[0].end()
      await paused
    })
    act(() => void h.result.current.resume())
    act(() => f.instances[0].final('dopo la pausa'))
    expect(h.got[0][1].runId).toBeTruthy()
    expect(h.result.current.state).toBe('ascolto')
  })
})

describe('C9 — niente testo perso', () => {
  it('stop(): il definitivo che arriva dopo lo stop e l’intermedio rimasto arrivano a onText prima che la promessa si risolva', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => h.result.current.start())
    act(() => f.instances[0].final('primo appunto'))
    act(() => f.instances[0].interim('ultima frase'))
    let resolved = false
    let p!: Promise<void>
    act(() => void (p = h.result.current.stop().then(() => void (resolved = true))))
    expect(h.result.current.listening).toBe(false)
    expect(resolved).toBe(false)
    await act(async () => {
      f.instances[0].final('ultima frase della seduta')
      f.instances[0].interim('e poi')
      f.instances[0].end()
      await p
    })
    expect(h.got.map(([t, r]) => [t, r.incomplete])).toEqual([
      ['Primo appunto', false],
      ['Ultima frase della seduta', false],
      ['E poi', true],
    ])
  })

  it('revisione finale #7 — smontaggio durante l’ascolto: l’intermedio arriva a onText DENTRO la pulizia (sincrono)', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => h.result.current.start())
    act(() => f.instances[0].final('placca 20%'))
    act(() => f.instances[0].interim('frase a metà'))
    h.unmount()
    // nessuna attesa: alla fine di unmount() il testo è già stato consegnato all'ultimo onText
    expect(h.got.map(([t, r]) => [t, r.incomplete])).toEqual([
      ['Placca 20%', false],
      ['Frase a metà', true],
    ])
    expect(f.instances[0].calls).toContain('abort')
    // eventi tardivi del riconoscitore interrotto: ignorati (niente doppioni)
    f.instances[0].final('frase a metà completa')
    f.instances[0].end()
    expect(h.got).toHaveLength(2)
  })

  it('revisione finale #7 — smontaggio durante un arresto in corso (gesto indietro dopo "stop"): niente atteso, niente perso', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => h.result.current.start())
    act(() => f.instances[0].interim('frase sospesa'))
    let stopped!: Promise<void>
    act(() => void (stopped = h.result.current.stop()))
    h.unmount()
    expect(h.got.map(([t, r]) => [t, r.incomplete])).toEqual([['Frase sospesa', true]])
    await stopped
  })

  /** Stesso schema di src/pages/Chair.tsx: note nello stato, ref "latest" aggiornato in un effetto, "Fine" che salva. */
  function ChairLike({ save }: { save: (notes: string) => void }) {
    const [notes, setNotes] = useState('')
    const latest = useRef({ notes })
    useEffect(() => {
      latest.current = { notes }
    }, [notes])
    const dict = useDictation(useCallback((t: string) => setNotes((n) => (n ? `${n} ${t}` : t)), []))
    const finish = async () => {
      await dict.stop()
      save(latest.current.notes)
    }
    return (
      <>
        <button onClick={() => void dict.start()}>detta</button>
        <button onClick={() => void finish()}>fine</button>
        <p>{notes}</p>
      </>
    )
  }

  it('pagina tipo Chair: "Fine" mentre arriva l’ultima frase → la frase è nel salvataggio', async () => {
    const f = fakeCtor({ available: ['available'] })
    install(UA.desktopChrome, f.ctor)
    const save = vi.fn()
    render(<ChairLike save={save} />)
    await act(async () => screen.getByText('detta').click())
    await waitFor(() => expect(f.instances).toHaveLength(1))
    act(() => f.instances[0].final('sondaggio fatto'))
    act(() => f.instances[0].interim('nessun sanguinamento'))
    act(() => screen.getByText('fine').click())
    expect(save).not.toHaveBeenCalled()
    // Fuori da act(), come nel browser: React disegnerebbe più tardi, ma la pagina legge "latest" appena
    // stop() si risolve. Il testo deve essere già lì (flushSync durante l'arresto).
    const prev = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false
    try {
      f.instances[0].final('nessun sanguinamento sul 16')
      f.instances[0].end()
      await new Promise((r) => setTimeout(r, 0))
    } finally {
      ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prev
    }
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save).toHaveBeenCalledWith('Sondaggio fatto Nessun sanguinamento sul 16')
  })

  it('pagina tipo Chair: "Fine" con solo un intermedio e onend mai arrivato → l’intermedio è nel salvataggio', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const f = fakeCtor({ available: ['available'] })
      install(UA.desktopChrome, f.ctor)
      const save = vi.fn()
      render(<ChairLike save={save} />)
      await act(async () => screen.getByText('detta').click())
      await waitFor(() => expect(f.instances).toHaveLength(1))
      act(() => f.instances[0].interim('tasca di cinque millimetri'))
      act(() => screen.getByText('fine').click())
      await act(async () => void vi.advanceTimersByTime(1500))
      await waitFor(() => expect(save).toHaveBeenCalledWith('Tasca di cinque millimetri'))
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Safari (iPhone/iPad): online solo col consenso', () => {
  it('senza consenso: onlinePossible, non supportato; start non usa Safari e il consenso non si accende', async () => {
    const f = fakeCtor({ available: null })
    const h = hook(UA.iphoneSafari, f, true)
    expect(h.result.current).toMatchObject({ supported: false, onlinePossible: true })
    expect(onlineDictationPossible()).toBe(true)
    expect(dictationSupported()).toBe(false)
    await act(() => h.result.current.start())
    expect(f.instances).toHaveLength(0)
    expect(h.result.current.error).toBe(KEYBOARD_HINT)
    expect(localStorage.getItem(ONLINE_KEY)).toBeNull()
  })

  it('col consenso: start() sincrono dentro il tocco, trattamento "server", nessun processLocally', () => {
    setOnlineDictation(true)
    const f = fakeCtor({ available: null })
    const h = hook(UA.iphoneSafari, f, true)
    act(() => void h.result.current.start())
    expect(f.instances).toHaveLength(1)
    expect(f.instances[0].calls).toEqual(['start'])
    expect('processLocally' in f.instances[0]).toBe(false)
    act(() => f.instances[0].final('placca'))
    expect(h.got[0][1]).toMatchObject({ engine: 'safari-online', processing: 'server' })
  })

  it('senza internet: messaggio specifico di Safari', () => {
    setOnlineDictation(true)
    const f = fakeCtor({ available: null })
    const h = hook(UA.iphoneSafari, f, true)
    act(() => void h.result.current.start())
    act(() => f.instances[0].error('network'))
    expect(h.result.current.error).toMatch(/Senza internet la dettatura di Safari/)
  })
})

describe('Android (Chrome): mai la dettatura online, mai il foglio "Safari"', () => {
  it('costruttore senza available(): onlinePossible false (prima era true: foglio "Safari/Apple" sbagliato)', () => {
    const h = hook(UA.androidChrome, fakeCtor({ available: null }), true)
    expect(h.result.current).toMatchObject({ supported: false, onlinePossible: false })
    expect(onlineDictationPossible()).toBe(false)
  })

  it('available() che risponde unavailable: dopo la sonda supported false → Chair apre la tastiera', async () => {
    const f = fakeCtor({ available: ['unavailable'] })
    const h = hook(UA.androidChrome, f)
    // QA giro 2: available() non si chiama all'apertura (in Chromium senza servizio vocale fa cadere la pagina).
    expect(f.calls.filter((c) => c.startsWith('available'))).toHaveLength(0)
    // Primo tocco: la sonda risponde unavailable → messaggio con il rimando alla tastiera, nessun riconoscitore.
    await act(() => h.result.current.start())
    expect(f.instances).toHaveLength(0)
    expect(h.result.current.error).toBe(KEYBOARD_HINT)
    await waitFor(() => expect(h.result.current.supported).toBe(false))
    expect(h.result.current.onlinePossible).toBe(false)
  })

  it('aprire la schermata non chiama available() (QA giro 2: e2e Chromium cadeva all’apertura di In poltrona)', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20))
    })
    expect(f.calls).toEqual([])
    expect(h.result.current.supported).toBe(true)
  })

  it('anche con un consenso Safari salvato, su Android start non usa il riconoscimento online', async () => {
    setOnlineDictation(true)
    const f = fakeCtor({ available: null })
    const h = hook(UA.androidChrome, f, true)
    await act(() => h.result.current.start())
    expect(f.instances).toHaveLength(0)
    expect(h.result.current.error).toBe(KEYBOARD_HINT)
  })
})

describe('browser senza Web Speech (Firefox desktop, Firefox Android…)', () => {
  it('non supportato, niente online, start → rimando alla tastiera', async () => {
    const h = hook(UA.desktopFirefox, undefined)
    expect(h.result.current).toMatchObject({ supported: false, onlinePossible: false })
    await act(() => h.result.current.start())
    expect(h.result.current.error).toBe(KEYBOARD_HINT)
  })
})

describe('revisione finale — flushNow, doppio tocco durante l’arresto, promesse rifiutate', () => {
  it('#3 flushNow(): consegna subito l’intermedio come incompleto e ferma', async () => {
    const f = fakeCtor({ available: ['available'] })
    const h = hook(UA.desktopChrome, f)
    await act(() => h.result.current.start())
    act(() => f.instances[0].interim('BOP 12%'))
    act(() => h.result.current.flushNow())
    expect(h.got.map(([t, r]) => [t, r.incomplete])).toEqual([['BOP 12%', true]])
    expect(h.result.current.listening).toBe(false)
  })

  it('#1/#6 Safari online: "Detta" durante l’arresto avvia il riconoscitore DENTRO il tocco; doppio tocco = una sola corsa', () => {
    const f = fakeCtor({ available: null })
    install(UA.iphoneSafari, f.ctor, true)
    localStorage.setItem(ONLINE_KEY, '1')
    const got: DictationResult[] = []
    const h = renderHook(() => useDictation(useCallback((_t: string, r: DictationResult) => void got.push(r), [])))
    act(() => void h.result.current.start())
    expect(f.instances).toHaveLength(1)
    act(() => f.instances[0].interim('placca al'))
    act(() => void h.result.current.stop())
    expect(h.result.current.state).toBe('arresto')
    // secondo tocco su "Detta" prima di onend (e prima di 1,5 s): nessun await
    act(() => void h.result.current.start())
    expect(f.instances).toHaveLength(2)
    expect(f.instances[1].calls).toEqual(['start'])
    // terzo tocco ravvicinato: stessa corsa, nessun riconoscitore in più
    act(() => void h.result.current.start())
    expect(f.instances).toHaveLength(2)
    act(() => f.instances[0].final('placca al 16'))
    act(() => f.instances[1].final('tasca 5 mm'))
    act(() => f.instances[0].end())
    expect(got.map((r) => r.text)).toEqual(['Placca al 16', 'Tasca 5 mm'])
    expect(got[0].runId).not.toBe(got[1].runId)
    expect(new Set(got.map((r) => r.runId)).size).toBe(2)
  })

  it('#2 onText che restituisce una promessa rifiutata: nessun rifiuto non gestito, errore registrato', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const f = fakeCtor({ available: ['available'] })
      install(UA.desktopChrome, f.ctor)
      const h = renderHook(() => useDictation(useCallback(() => Promise.reject(new Error('salvataggio fallito (sintetico)')), [])))
      await act(() => h.result.current.start())
      await act(async () => {
        f.instances[0].final('placca 30%')
        await new Promise((r) => setTimeout(r, 0))
      })
      expect(err).toHaveBeenCalledWith('Dettatura: risultato non consegnato', expect.any(Error))
      expect(h.result.current.listening).toBe(true)
    } finally {
      err.mockRestore()
    }
  })
})
