/**
 * Adattatore Web Speech (Fase 1, Agente 2): riconoscimento della piattaforma, ambiente, preparazione del
 * locale, consenso Safari, visibilità. Finti costruttori, nessun audio, nessuna rete.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectCapabilities } from '../../domain/chair/dictation'
import {
  ONLINE_KEY,
  createWebSpeechRecognizer,
  ensureLocalRecognition,
  isStandalone,
  onlineDictationAllowed,
  platformOf,
  probeAvailability,
  readDictationEnv,
  setOnlineDictation,
  speechCtor,
  syncDictationEnv,
  watchPageVisibility,
  type SRCtor,
  type SpeechWindow,
} from './webSpeech'
import { UA, fakeCtor } from './testing/fakeWebSpeech'

afterEach(() => localStorage.clear())

describe('piattaforma dallo user agent', () => {
  it.each([
    ['iphoneSafari', 0, { isIOS: true, isAndroid: false, isWebKit: true }],
    ['iphoneChrome', 0, { isIOS: true, isAndroid: false, isWebKit: true }],
    ['ipadDesktop', 5, { isIOS: true, isAndroid: false, isWebKit: true }],
    ['macSafari', 0, { isIOS: false, isAndroid: false, isWebKit: true }],
    ['androidChrome', 5, { isIOS: false, isAndroid: true, isWebKit: false }],
    ['androidSamsung', 5, { isIOS: false, isAndroid: true, isWebKit: false }],
    ['androidFirefox', 5, { isIOS: false, isAndroid: true, isWebKit: false }],
    ['desktopChrome', 0, { isIOS: false, isAndroid: false, isWebKit: false }],
    ['desktopEdge', 0, { isIOS: false, isAndroid: false, isWebKit: false }],
    ['desktopFirefox', 0, { isIOS: false, isAndroid: false, isWebKit: false }],
  ] as const)('%s', (ua, maxTouchPoints, expected) => {
    expect(platformOf({ userAgent: UA[ua], maxTouchPoints })).toEqual(expected)
  })

  it('senza navigator: niente di riconosciuto', () => {
    expect(platformOf(undefined)).toEqual({ isIOS: false, isAndroid: false, isWebKit: false })
  })
})

describe('web app sulla Home', () => {
  it('navigator.standalone (iOS) o display-mode standalone', () => {
    expect(isStandalone({ navigator: { standalone: true } })).toBe(true)
    expect(isStandalone({ matchMedia: () => ({ matches: true }) })).toBe(true)
    expect(isStandalone({ matchMedia: () => ({ matches: false }) })).toBe(false)
    expect(isStandalone({ matchMedia: () => { throw new Error('no') } })).toBe(false)
    expect(isStandalone(undefined)).toBe(false)
  })
})

describe('ambiente e matrice di compatibilità (adattatore + rilevamento)', () => {
  const w = (ua: string, ctor?: SRCtor, extra: Partial<SpeechWindow> = {}, prefixed = false): SpeechWindow => ({
    ...(prefixed ? { webkitSpeechRecognition: ctor } : { SpeechRecognition: ctor }),
    navigator: { userAgent: ua, maxTouchPoints: /iPhone|iPad/.test(ua) ? 5 : 0 },
    ...extra,
  })

  it('iPhone Safari, scheda: webkitSpeechRecognition senza available() → online possibile, solo col consenso', async () => {
    const env = await readDictationEnv(w(UA.iphoneSafari, fakeCtor({ available: null }).ctor, {}, true))
    expect(env).toMatchObject({ hasSpeechRecognition: true, hasAvailableApi: false, availability: undefined, isIOS: true, isWebKit: true, standalone: false, consentOnline: false })
    const c = detectCapabilities(env)
    expect(c).toMatchObject({ preferred: 'tastiera', onlinePossible: true })
    setOnlineDictation(true)
    expect(detectCapabilities(await readDictationEnv(w(UA.iphoneSafari, fakeCtor({ available: null }).ctor, {}, true))).preferred).toBe('safari-online')
  })

  it('iPhone web app sulla Home: standalone riconosciuto, stesse regole', async () => {
    const env = await readDictationEnv(w(UA.iphoneSafari, fakeCtor({ available: null }).ctor, { navigator: { userAgent: UA.iphoneSafari, maxTouchPoints: 5, standalone: true } }, true))
    expect(env.standalone).toBe(true)
    expect(detectCapabilities(env)).toMatchObject({ preferred: 'tastiera', onlinePossible: true })
  })

  it('Chrome Android: costruttore con o senza available() → mai disponibile, mai "Safari"', async () => {
    for (const f of [fakeCtor({ available: null }), fakeCtor({ available: ['unavailable'] })]) {
      const c = detectCapabilities(await readDictationEnv(w(UA.androidChrome, f.ctor, {}, true)))
      expect(c).toMatchObject({ preferred: 'tastiera', onlinePossible: false, localPossible: false })
    }
  })

  it('Chrome/Edge desktop: locale disponibile, da scaricare, o assente', async () => {
    const f = fakeCtor({ available: ['available'] })
    const env = await readDictationEnv(w(UA.desktopChrome, f.ctor))
    expect(f.calls).toEqual(['available:it-IT:true']) // si chiede sempre processLocally, mai il riconoscimento online
    expect(detectCapabilities(env).preferred).toBe('webspeech-local')
    expect(detectCapabilities(await readDictationEnv(w(UA.desktopEdge, fakeCtor({ available: ['downloadable'] }).ctor))).engines['webspeech-local'].reason).toBe('locale-da-scaricare')
    expect(detectCapabilities(await readDictationEnv(w(UA.desktopEdge, fakeCtor({ available: ['unavailable'] }).ctor))).preferred).toBe('tastiera')
    expect((await readDictationEnv(w(UA.desktopChrome, fakeCtor({ available: ['available'], throws: true }).ctor))).availability).toBe('errore')
  })

  it('Firefox desktop senza Web Speech e browser senza API: tastiera', async () => {
    const env = await readDictationEnv(w(UA.desktopFirefox, undefined))
    expect(env).toMatchObject({ hasSpeechRecognition: false, hasAvailableApi: false })
    expect(detectCapabilities(env).preferred).toBe('tastiera')
    expect(detectCapabilities(await readDictationEnv(undefined)).preferred).toBe('tastiera')
  })

  it('syncDictationEnv non chiede available() (primo disegno senza attese)', () => {
    const f = fakeCtor({ available: ['available'] })
    expect(syncDictationEnv(w(UA.desktopChrome, f.ctor))).toMatchObject({ hasAvailableApi: true, availability: undefined })
    expect(f.calls).toEqual([])
  })

  it('speechCtor: standard prima del prefisso webkit', () => {
    const a = fakeCtor().ctor
    const b = fakeCtor().ctor
    expect(speechCtor({ SpeechRecognition: a, webkitSpeechRecognition: b })).toBe(a)
    expect(speechCtor({ webkitSpeechRecognition: b })).toBe(b)
    expect(speechCtor(undefined)).toBeUndefined()
  })
})

describe('preparazione del riconoscimento locale', () => {
  it('available → true senza scaricare; downloadable → install poi verifica; install fallito → false', async () => {
    const a = fakeCtor({ available: ['available'] })
    expect(await ensureLocalRecognition(a.ctor)).toBe(true)
    expect(a.calls).toEqual(['available:it-IT:true'])
    const d = fakeCtor({ available: ['downloadable', 'available'] })
    const onDownload = vi.fn()
    expect(await ensureLocalRecognition(d.ctor, onDownload)).toBe(true)
    expect(onDownload).toHaveBeenCalledTimes(1)
    expect(d.calls).toEqual(['available:it-IT:true', 'install', 'available:it-IT:true'])
    expect(await ensureLocalRecognition(fakeCtor({ available: ['downloading'], install: false }).ctor)).toBe(false)
    expect(await ensureLocalRecognition(fakeCtor({ available: ['downloadable', 'unavailable'] }).ctor)).toBe(false)
  })

  it('API assente, eccezioni, unavailable → false', async () => {
    expect(await ensureLocalRecognition(undefined)).toBe(false)
    expect(await ensureLocalRecognition(fakeCtor({ available: null }).ctor)).toBe(false)
    expect(await ensureLocalRecognition(fakeCtor({ available: ['available'], throws: true }).ctor)).toBe(false)
    expect(await ensureLocalRecognition(fakeCtor({ available: ['unavailable'] }).ctor)).toBe(false)
    expect(await probeAvailability(undefined)).toBeUndefined()
  })
})

describe('riconoscitore reale (C10)', () => {
  it('locale: italiano, continuo, intermedi, processLocally richiesto; nessun controllo finto sulla proprietà', () => {
    const f = fakeCtor({ available: ['available'] })
    const r = createWebSpeechRecognizer(f.ctor, 'webspeech-local')
    expect(f.instances[0]).toMatchObject({ lang: 'it-IT', continuous: true, interimResults: true, processLocally: true })
    expect(r).toBe(f.instances[0])
  })

  it('Safari online: processLocally non viene impostato (sarebbe una promessa falsa)', () => {
    const f = fakeCtor({ available: null })
    createWebSpeechRecognizer(f.ctor, 'safari-online')
    expect('processLocally' in f.instances[0]).toBe(false)
  })

  it('il codice non contiene più il controllo finto processLocally !== true', () => {
    const files = import.meta.glob(['../useDictation.ts', './webSpeech.ts', '../../domain/chair/dictation.ts'], { query: '?raw', import: 'default', eager: true })
    expect(Object.keys(files)).toHaveLength(3)
    for (const src of Object.values(files)) expect(src).not.toMatch(/processLocally\s*!==\s*true/)
  })

  it('un riconoscitore senza abort() ne riceve uno che chiama stop()', () => {
    const f = fakeCtor()
    ;(f.ctor as unknown as { prototype: { abort?: unknown } }).prototype.abort = undefined
    const r = createWebSpeechRecognizer(f.ctor, 'webspeech-local')
    r.abort()
    expect(f.instances[0].calls).toEqual(['stop'])
  })
})

describe('consenso alla dettatura online di Safari', () => {
  it('spento finché l’utente non lo accende; si spegne', () => {
    expect(onlineDictationAllowed()).toBe(false)
    setOnlineDictation(true)
    expect(localStorage.getItem(ONLINE_KEY)).toBe('1')
    expect(onlineDictationAllowed()).toBe(true)
    setOnlineDictation(false)
    expect(localStorage.getItem(ONLINE_KEY)).toBeNull()
  })

  it('leggere l’ambiente non accende mai il consenso', async () => {
    await readDictationEnv({ webkitSpeechRecognition: fakeCtor({ available: null }).ctor, navigator: { userAgent: UA.iphoneSafari } })
    expect(localStorage.getItem(ONLINE_KEY)).toBeNull()
  })
})

describe('visibilità della pagina', () => {
  it('visibilitychange hidden, pagehide e freeze chiamano onHidden; visible no; dopo lo stop più niente', () => {
    const onHidden = vi.fn()
    const off = watchPageVisibility(onHidden)
    const vis = vi.spyOn(document, 'visibilityState', 'get')
    vis.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(onHidden).not.toHaveBeenCalled()
    vis.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pagehide'))
    document.dispatchEvent(new Event('freeze'))
    expect(onHidden).toHaveBeenCalledTimes(3)
    off()
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pagehide'))
    expect(onHidden).toHaveBeenCalledTimes(3)
    vis.mockRestore()
  })
})
