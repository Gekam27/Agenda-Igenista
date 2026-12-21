import { useCallback, useEffect, useRef, useState } from 'react'
import { markActivity } from '../platform/activity'
import { numberValue, spokenPunctuation } from '../domain/spokenPunctuation'

/**
 * Dettatura con la Web Speech API del browser (italiano).
 *
 * Privacy (revisione di sicurezza, dicembre 2026): SOLO riconoscimento sul
 * dispositivo (processLocally = true). Se il browser non lo offre, la
 * dettatura nell'app non parte e si rimanda al microfono della tastiera:
 * l'audio non deve mai passare dai server di Apple o Google tramite l'app.
 *
 * Eccezione scelta da Mario (19/12/2026): su iPhone/iPad, dove Safari non ha
 * processLocally, si può accendere la dettatura "online" di Safari solo dopo
 * un consenso esplicito salvato su questo dispositivo (ONLINE_KEY). Spegnibile.
 */

// Tipi minimi: la Web Speech API non è ancora nei tipi DOM di TypeScript.
interface SRResult { isFinal: boolean; 0: { transcript: string } }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SR {
  lang: string
  continuous: boolean
  interimResults: boolean
  processLocally?: boolean
  onresult: ((e: SREvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
}
type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable'
type SROptions = { langs: string[]; processLocally: boolean }
type SRCtor = (new () => SR) & {
  available?: (o: SROptions) => Promise<Availability>
  install?: (o: SROptions) => Promise<boolean>
}

function ctor(): SRCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

/** C'è un riconoscimento vocale che può lavorare solo sul telefono (non è detto che l'italiano sia già scaricato). */
export const dictationSupported = () => typeof window !== 'undefined' && typeof ctor()?.available === 'function'

/** Consenso alla dettatura di Safari, che può mandare l'audio ai server di Apple. Solo su questo dispositivo. */
export const ONLINE_KEY = 'dettatura-online-consenso'
export const onlineDictationAllowed = () => typeof localStorage !== 'undefined' && localStorage.getItem(ONLINE_KEY) === '1'
export function setOnlineDictation(on: boolean) {
  if (on) localStorage.setItem(ONLINE_KEY, '1')
  else localStorage.removeItem(ONLINE_KEY)
}
/** Il browser ha un riconoscimento vocale, ma solo via server (es. Safari su iPhone). */
export const onlineDictationPossible = () => typeof window !== 'undefined' && !!ctor() && !dictationSupported()

export const KEYBOARD_HINT =
  'Su questo telefono la dettatura dell’app non può funzionare senza internet, quindi è spenta per privacy. Tocca il campo delle note e usa il microfono della tastiera.'

/**
 * Prepara il riconoscimento italiano sul dispositivo, scaricandolo se serve.
 * true = si può dettare senza che l'audio esca dal telefono.
 */
export async function ensureLocalRecognition(C: SRCtor | undefined, onDownload?: () => void): Promise<boolean> {
  if (!C?.available) return false
  const opts = { langs: ['it-IT'], processLocally: true }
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

/**
 * Punteggiatura detta a voce: "punto", "virgola", "due punti", "a capo". Le parole restano parole
 * quando fanno parte della frase ("punto di contatto", "due punti di sanguinamento", "in punto"),
 * e "quattro virgola cinque" diventa "4,5": stessa regola di "Sistema le note" (src/domain/spokenPunctuation).
 */
export function tidyDictation(text: string): string {
  // Un decimale può arrivare diviso fra due risultati finali ("tasca quattro virgola" + "cinque millimetri"):
  // "virgola" in fondo dopo un numero, o all'inizio prima di un numero, resta parola, così il riordino
  // delle note, che vede i pezzi uniti, può ancora formare "4,5 mm".
  let body = text
  let head = ''
  let tail = ''
  const t = /(?<![\p{L}\d])(\d+|\p{L}+)\s+virgola\s*$/iu.exec(body.slice(-80))
  if (t && numberValue(t[1]) !== undefined) {
    body = body.slice(0, body.length - t[0].length + t[1].length)
    tail = ' virgola'
  }
  const h = /^\s*virgola\s+(\d+|\p{L}+)(?![\p{L}\d])/iu.exec(body.slice(0, 80))
  if (h && numberValue(h[1]) !== undefined) {
    body = body.slice(h[0].length - h[1].length)
    head = 'virgola '
  }
  const out = spokenPunctuation(body)
    .replace(/(?<!\s)\s+([.,;:])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .trim()
  const cased = out.replace(/(^|[.\n]\s*)([a-zà-ù])/g, (all, p: string, c: string, at: number) => (head && at === 0 ? all : p + c.toUpperCase()))
  return head + cased + tail
}

const ERRORS: Record<string, string> = {
  'not-allowed': 'Il microfono non è consentito: abilitalo nelle impostazioni del browser.',
  'service-not-allowed': 'La dettatura non è disponibile in questo browser.',
  'audio-capture': 'Nessun microfono trovato.',
  network: KEYBOARD_HINT,
  'language-not-supported': 'Italiano non disponibile per la dettatura.',
}

export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string>()
  const [preparing, setPreparing] = useState(false)
  const rec = useRef<SR | null>(null)
  const want = useRef(false)
  const cb = useRef(onText)
  useEffect(() => {
    cb.current = onText
  }, [onText])

  const stop = useCallback(() => {
    want.current = false
    rec.current?.stop()
    setListening(false)
    setInterim('')
  }, [])

  const start = useCallback(async () => {
    const C = ctor()
    setError(undefined)
    // Dettatura online (Safari su iPhone) solo col consenso: si parte subito, senza attese,
    // perché Safari vuole start() dentro il tocco.
    const online = !!C && !dictationSupported() && onlineDictationAllowed()
    if (!online) {
      const local = await ensureLocalRecognition(C, () => setPreparing(true)).finally(() => setPreparing(false))
      if (!C || !local) return setError(KEYBOARD_HINT)
    }
    const r = new C!()
    r.lang = 'it-IT'
    r.continuous = true
    r.interimResults = true
    if (!online) {
      r.processLocally = true
      // Un browser che ignora la richiesta (proprietà assente) potrebbe usare i server: non si parte.
      if (r.processLocally !== true) return setError(KEYBOARD_HINT)
    }
    r.onresult = (e) => {
      let partial = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        markActivity() // parlare conta come attività: niente blocco a metà dettatura
        if (res.isFinal) cb.current(tidyDictation(res[0].transcript))
        else partial += res[0].transcript
      }
      setInterim(partial)
    }
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return
      want.current = false
      if (online && e.error === 'network') return setError('Senza internet la dettatura di Safari non funziona: usa il microfono della tastiera.')
      setError(ERRORS[e.error] ?? 'La dettatura si è interrotta.')
    }
    // Safari e Chrome chiudono dopo qualche secondo di silenzio: si riparte finché serve.
    r.onend = () => {
      if (want.current) {
        try {
          r.start()
          return
        } catch {
          /* già avviato */
        }
      }
      setListening(false)
      setInterim('')
    }
    rec.current = r
    want.current = true
    try {
      r.start()
    } catch {
      want.current = false
      return setError('La dettatura non è partita: riprova.')
    }
    setListening(true)
  }, [])

  useEffect(() => () => {
    want.current = false
    rec.current?.stop()
  }, [])

  return { listening, interim, error, preparing, start, stop, supported: dictationSupported(), onlinePossible: onlineDictationPossible() }
}
