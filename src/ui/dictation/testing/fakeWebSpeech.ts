/**
 * Finti costruttori Web Speech e user agent reali per i test dell'adattatore e del hook (solo test e QA).
 */
import type { Availability } from '../../../domain/chair/dictation'
import { FakeRecognizer } from '../../../domain/chair/testing/fakeRecognizer'
import type { SRCtor } from '../webSpeech'

export type FakeSRInstance = FakeRecognizer & { lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean }

/** User agent di riferimento (dicembre 2026). */
export const UA = {
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1',
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15',
  androidChrome: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  androidSamsung: 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0',
  desktopChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  desktopEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  desktopFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
}

/** Finto costruttore Web Speech: `available` null = API assente; l'ultimo stato si ripete. */
export function fakeCtor(opts: { available?: Availability[] | null; install?: boolean; throws?: boolean } = {}) {
  const states = [...(opts.available ?? [])]
  const instances: FakeSRInstance[] = []
  const calls: string[] = []
  class C extends FakeRecognizer {
    lang = ''
    continuous = false
    interimResults = false
    constructor() {
      super()
      instances.push(this)
    }
  }
  const ctor = C as unknown as SRCtor
  if (opts.available !== null) {
    Object.assign(ctor, {
      available: async (o: { langs: string[]; processLocally: boolean }) => {
        calls.push(`available:${o.langs.join()}:${o.processLocally}`)
        if (opts.throws) throw new Error('rotto')
        return states.length > 1 ? states.shift()! : (states[0] ?? 'unavailable')
      },
      install: async () => {
        calls.push('install')
        return opts.install ?? true
      },
    })
  }
  return { ctor, instances, calls }
}

