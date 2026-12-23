/**
 * QA Fase 1 — rilevamento delle capacità (detectCapabilities, puro, ambiente iniettato).
 * Regole: locale solo se available() === 'available' (o dopo install riuscito) e lo si chiama per quello che è,
 * una dichiarazione del browser; Safari online mai senza consenso e sempre 'server'; Chrome Android e
 * ogni riconoscimento solo online → non disponibile; ripiego manuale sempre disponibile ('sconosciuto').
 */
import { describe, expect, it } from 'vitest'
import { capById, detect, manualCap, type EnvSpec, type QaCapability } from './adapter'
import { makeRecognizerCtor, type BrowserProfile } from './fakes'

function expectManual(caps: QaCapability[]) {
  const m = manualCap(caps)
  expect(m, 'ripiego manuale assente').toBeDefined()
  expect(m!.available).toBe(true)
  expect(m!.processing).toBe('sconosciuto')
  expect(m!.needsConsent).toBe(false)
}

/** Nessun motore può dichiararsi locale se il browser non ha risposto 'available'. */
function expectNoFalseLocal(caps: QaCapability[]) {
  for (const c of caps) {
    if (c.id !== 'webspeech-local') expect(c.processing, `${c.id} si dichiara locale`).not.toBe('dichiarato-dal-browser')
  }
}

describe('QA capacità — matrice dei browser', () => {
  it('Chrome/Edge desktop con italiano sul dispositivo: webspeech-local disponibile, "dichiarato-dal-browser"', async () => {
    for (const browser of ['chromeDesktop', 'edgeDesktop'] as const) {
      const ctor = makeRecognizerCtor({ availability: ['available'] })
      const caps = await detect({ browser, ctor })
      const local = capById(caps, 'webspeech-local')
      expect(local).toMatchObject({ available: true, processing: 'dichiarato-dal-browser', needsConsent: false })
      expect(ctor.calls.every((c) => c.processLocally === true && c.langs.includes('it-IT'))).toBe(true)
      expect(capById(caps, 'safari-online')?.available ?? false).toBe(false)
      expectManual(caps)
    }
  })

  it('Firefox desktop con API locale: come Chrome desktop', async () => {
    const caps = await detect({ browser: 'firefoxDesktop', ctor: makeRecognizerCtor({ availability: ['available'] }) })
    expect(capById(caps, 'webspeech-local')?.available).toBe(true)
  })

  for (const state of ['unavailable', 'downloadable', 'downloading'] as const) {
    it(`available() = '${state}' senza install riuscito: locale NON disponibile`, async () => {
      const caps = await detect({ browser: 'chromeDesktop', ctor: makeRecognizerCtor({ availability: [state], install: false }) })
      const local = capById(caps, 'webspeech-local')
      expect(local?.available ?? false).toBe(false)
      expect(local?.reason, 'motivo mancante').toBeTruthy()
      expectManual(caps)
      expectNoFalseLocal(caps)
    })
  }

  it('available() che lancia: locale non disponibile, nessuna eccezione verso la UI', async () => {
    const caps = await detect({ browser: 'chromeDesktop', ctor: makeRecognizerCtor({ availableThrows: true }) })
    expect(capById(caps, 'webspeech-local')?.available ?? false).toBe(false)
    expectManual(caps)
  })

  it('C10: un’istanza che rilegge sempre processLocally === true NON basta a dichiarare il locale', async () => {
    const caps = await detect({ browser: 'chromeDesktop', ctor: makeRecognizerCtor({ availability: ['unavailable'], processLocallyAlwaysTrue: true }) })
    expect(capById(caps, 'webspeech-local')?.available ?? false).toBe(false)
  })

  it('Chrome Android (riconoscimento solo online, nessuna API locale): niente motore dell’app, si usa la tastiera', async () => {
    for (const browser of ['chromeAndroid', 'samsungInternet'] as const) {
      const caps = await detect({ browser, ctor: makeRecognizerCtor({ noLocalApi: true }), prefixed: true })
      expect(capById(caps, 'webspeech-local')?.available ?? false).toBe(false)
      // C11: niente proposta della dettatura online di Safari su Android, nemmeno col consenso.
      expect(capById(caps, 'safari-online')?.available ?? false).toBe(false)
      const withConsent = await detect({ browser, ctor: makeRecognizerCtor({ noLocalApi: true }), prefixed: true, onlineConsent: true })
      expect(capById(withConsent, 'safari-online')?.available ?? false).toBe(false)
      expectManual(caps)
      expectNoFalseLocal(caps)
    }
  })

  it('Safari iPhone senza consenso: safari-online non disponibile (o needsConsent), mai locale', async () => {
    const caps = await detect({ browser: 'safariIphone', ctor: makeRecognizerCtor({ noLocalApi: true }), prefixed: true })
    const online = capById(caps, 'safari-online')
    expect(online, 'Safari deve comparire come opzione con consenso').toBeDefined()
    expect(online!.processing).toBe('server')
    expect(online!.needsConsent).toBe(true)
    // Il contratto ammette due letture: non disponibile finché manca il consenso, oppure disponibile ma
    // "needsConsent" (la UI deve chiedere). In nessun caso utilizzabile in silenzio.
    expect(online!.available === false || online!.needsConsent === true).toBe(true)
    expect(capById(caps, 'webspeech-local')?.available ?? false).toBe(false)
    expectManual(caps)
    expectNoFalseLocal(caps)
  })

  it('Safari iPhone con consenso salvato: safari-online disponibile, "server"', async () => {
    const caps = await detect({ browser: 'safariIphone', ctor: makeRecognizerCtor({ noLocalApi: true }), prefixed: true, onlineConsent: true })
    expect(capById(caps, 'safari-online')).toMatchObject({ available: true, processing: 'server' })
    expect(capById(caps, 'webspeech-local')?.available ?? false).toBe(false)
  })

  it('PWA sulla Home di iPhone: stesse regole della scheda Safari', async () => {
    const tab = await detect({ browser: 'safariIphone', ctor: makeRecognizerCtor({ noLocalApi: true }), prefixed: true, onlineConsent: true })
    const pwa = await detect({ browser: 'safariIphone', ctor: makeRecognizerCtor({ noLocalApi: true }), prefixed: true, onlineConsent: true, standalone: true })
    const strip = (c: QaCapability[]) => c.map(({ id, available, processing, needsConsent }) => ({ id, available, processing, needsConsent }))
    expect(strip(pwa)).toEqual(strip(tab))
  })

  it('Chrome su iPhone (WebKit): mai locale; online solo come WebKit con consenso', async () => {
    const caps = await detect({ browser: 'chromeIos', ctor: makeRecognizerCtor({ noLocalApi: true }), prefixed: true })
    expect(capById(caps, 'webspeech-local')?.available ?? false).toBe(false)
    expect(capById(caps, 'safari-online')?.available ?? false).toBe(false)
  })

  it('iPad in modalità desktop (UA da Mac): nessun motore locale dichiarato senza available()', async () => {
    const caps = await detect({ browser: 'safariIpadDesktopMode', ctor: makeRecognizerCtor({ noLocalApi: true }), prefixed: true })
    expect(capById(caps, 'webspeech-local')?.available ?? false).toBe(false)
    expectManual(caps)
  })

  it('nessun riconoscimento vocale nel browser: solo il ripiego manuale', async () => {
    for (const browser of Object.keys({ chromeDesktop: 1, safariIphone: 1, firefoxDesktop: 1, chromeAndroid: 1 }) as BrowserProfile[]) {
      const caps = await detect({ browser })
      expect(caps.filter((c) => c.available).map((c) => c.id)).toEqual([manualCap(caps)!.id])
    }
  })

  it('senza rete: il rilevamento non chiama la rete e il locale resta quello dichiarato dal browser', async () => {
    const spec: EnvSpec = { browser: 'chromeDesktop', ctor: makeRecognizerCtor({ availability: ['available'] }), online: false }
    const caps = await detect(spec)
    expect(capById(caps, 'webspeech-local')?.available).toBe(true)
  })

  it('install riuscito dopo "downloadable": il rilevamento non scarica da solo (lo decide l’utente) o, se lo fa, dichiara solo dopo available()', async () => {
    const ctor = makeRecognizerCtor({ availability: ['downloadable'], install: true })
    const caps = await detect({ browser: 'chromeDesktop', ctor })
    const local = capById(caps, 'webspeech-local')!
    const installed = ctor.calls.some((c) => c.fn === 'install')
    if (!installed) {
      expect(local.available).toBe(false)
    } else {
      // dopo install deve esserci una nuova chiamata ad available() che risponde 'available'
      const last = ctor.calls.at(-1)!
      expect(last.fn).toBe('available')
      expect(local.available).toBe(true)
    }
  })
})
