/**
 * In poltrona v2, Fase 1 — adattatore reale della Web Speech API (window.SpeechRecognition /
 * webkitSpeechRecognition) per il controller puro di src/domain/chair/dictation.ts.
 *
 * Cosa fa:
 * - legge l'ambiente (browser, sistema, PWA, risposta di `available()`, consenso Safari) → `DictationEnv`;
 * - prepara il riconoscimento locale (`available()` / `install()` con `processLocally: true`);
 * - crea i riconoscitori per i due motori dell'app;
 * - segnala quando la pagina diventa invisibile o si chiude (visibilitychange, pagehide).
 *
 * Cosa NON fa, per scelta: niente microfono aperto dall'app (nessuna cattura né registrazione
 * dell'audio), niente rete, niente servizi cloud scelti in automatico. Il riconoscimento lo fa il browser;
 * dove avvenga lo sappiamo solo dalla sua dichiarazione (`available()`), mai per verifica nostra (C10).
 */
import type { Availability, DictationEnv, Recognizer } from '../../domain/chair/dictation'
import type { EngineId } from '../../domain/chair/types'

// Tipi minimi: la Web Speech API non è ancora nei tipi DOM di TypeScript.
interface SRInstance extends Recognizer {
  lang: string
  continuous: boolean
  interimResults: boolean
  /** Chrome/Edge 139+, Firefox 161+. Assegnarla su un browser che non la conosce crea solo una proprietà JS. */
  processLocally?: boolean
}
export type SROptions = { langs: string[]; processLocally: boolean }
export type SRCtor = (new () => SRInstance) & {
  available?: (o: SROptions) => Promise<Availability>
  install?: (o: SROptions) => Promise<boolean>
}

/** Ciò che l'adattatore legge da `window` (iniettabile nei test). */
export interface SpeechWindow {
  SpeechRecognition?: SRCtor
  webkitSpeechRecognition?: SRCtor
  navigator?: { userAgent?: string; platform?: string; maxTouchPoints?: number; standalone?: boolean }
  matchMedia?: (q: string) => { matches: boolean }
}

const win = (): SpeechWindow | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as SpeechWindow))

/** Il costruttore del riconoscimento vocale, se il browser ne ha uno. */
export function speechCtor(w: SpeechWindow | undefined = win()): SRCtor | undefined {
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition
}

/** Richiesta per il riconoscimento italiano sul dispositivo. */
export const LOCAL_OPTIONS: SROptions = { langs: ['it-IT'], processLocally: true }

/**
 * Prepara il riconoscimento italiano sul dispositivo, scaricandolo se serve.
 * true = il browser dichiara che può riconoscere l'italiano sul dispositivo (non è una verifica dell'app).
 */
export async function ensureLocalRecognition(C: SRCtor | undefined, onDownload?: () => void): Promise<boolean> {
  if (!C?.available) return false
  const opts = { ...LOCAL_OPTIONS }
  try {
    const state = await C.available(opts)
    if (state === 'available') return true
    if ((state === 'downloadable' || state === 'downloading') && C.install) {
      onDownload?.()
      return (await C.install(opts)) && (await C.available(opts)) === 'available'
    }
  } catch {
    /* API presente ma non funzionante: come se mancasse */
  }
  return false
}

/** Chiede soltanto lo stato (senza scaricare niente). */
export async function probeAvailability(C: SRCtor | undefined): Promise<Availability | 'errore' | undefined> {
  if (!C?.available) return undefined
  try {
    return await C.available({ ...LOCAL_OPTIONS })
  } catch {
    return 'errore'
  }
}

/** Sistema e motore del browser dallo user agent (con la correzione per iPadOS che si presenta come Mac). */
export function platformOf(nav: SpeechWindow['navigator'] = {}): { isIOS: boolean; isAndroid: boolean; isWebKit: boolean } {
  const ua = nav.userAgent ?? ''
  const isAndroid = /Android/i.test(ua)
  const isIOS = !isAndroid && (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1))
  // Su iPhone/iPad ogni browser usa WebKit (anche Chrome "CriOS" e Firefox "FxiOS").
  const isWebKit = isIOS || (/AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg\/|OPR\/|Android|SamsungBrowser/.test(ua))
  return { isIOS, isAndroid, isWebKit }
}

/** Web app aperta dalla schermata Home. */
export function isStandalone(w: SpeechWindow | undefined = win()): boolean {
  if (!w) return false
  if (w.navigator?.standalone === true) return true
  try {
    return !!w.matchMedia?.('(display-mode: standalone)').matches
  } catch {
    return false
  }
}

// ───────────── Consenso alla dettatura online di Safari (scelta di Mario, 19/12/2026) ─────────────

/** Consenso alla dettatura di Safari, che può mandare l'audio ai server di Apple. Solo su questo dispositivo. */
export const ONLINE_KEY = 'dettatura-online-consenso'
export const onlineDictationAllowed = () => typeof localStorage !== 'undefined' && localStorage.getItem(ONLINE_KEY) === '1'
/** Lo chiama solo la UI, dopo il "Sì" esplicito dell'utente: l'app non lo accende mai da sola. */
export function setOnlineDictation(on: boolean) {
  if (on) localStorage.setItem(ONLINE_KEY, '1')
  else localStorage.removeItem(ONLINE_KEY)
}

// ───────────── Ambiente ─────────────

/** L'ambiente senza chiedere `available()` (sincrono, per il primo disegno). */
export function syncDictationEnv(w: SpeechWindow | undefined = win()): DictationEnv {
  const C = speechCtor(w)
  return {
    hasSpeechRecognition: !!C,
    hasAvailableApi: typeof C?.available === 'function',
    availability: undefined,
    ...platformOf(w?.navigator),
    standalone: isStandalone(w),
    consentOnline: onlineDictationAllowed(),
  }
}

/** L'ambiente completo, con la risposta di `available()` per l'italiano sul dispositivo. */
export async function readDictationEnv(w: SpeechWindow | undefined = win()): Promise<DictationEnv> {
  const env = syncDictationEnv(w)
  return { ...env, availability: await probeAvailability(speechCtor(w)) }
}

// ───────────── Riconoscitore ─────────────

/**
 * Crea il riconoscitore per un motore. Per 'webspeech-local' chiede `processLocally = true`; il fatto che
 * la proprietà si rilegga come true non dimostra niente (C10): la sola garanzia è la risposta di
 * `available()` controllata prima da `ensureLocalRecognition`, ed è una dichiarazione del browser.
 */
export function createWebSpeechRecognizer(C: SRCtor, engine: EngineId): Recognizer {
  const r = new C()
  r.lang = 'it-IT'
  r.continuous = true
  r.interimResults = true
  if (engine === 'webspeech-local') r.processLocally = true
  if (typeof r.abort !== 'function') r.abort = () => r.stop()
  return r
}

/**
 * Chiama `onHidden` quando la pagina diventa invisibile (app in background, schermo bloccato, cambio
 * scheda) o sta per essere chiusa/congelata. Restituisce la funzione per smettere.
 */
export function watchPageVisibility(onHidden: () => void, doc: Document = document, w: Window = window): () => void {
  const vis = () => {
    if (doc.visibilityState === 'hidden') onHidden()
  }
  doc.addEventListener('visibilitychange', vis)
  doc.addEventListener('freeze', onHidden)
  w.addEventListener('pagehide', onHidden)
  return () => {
    doc.removeEventListener('visibilitychange', vis)
    doc.removeEventListener('freeze', onHidden)
    w.removeEventListener('pagehide', onHidden)
  }
}

export const pageVisible = (doc: Document | undefined = typeof document === 'undefined' ? undefined : document) => doc?.visibilityState !== 'hidden'
