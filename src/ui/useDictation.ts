import { useCallback, useEffect, useRef, useState } from 'react'
import { markActivity } from '../platform/activity'

/**
 * Dettatura con la Web Speech API del browser (italiano).
 *
 * Privacy: dove il browser lo permette si chiede il riconoscimento sul
 * dispositivo (processLocally); altrimenti l'audio può passare dai server di
 * Apple o Google. Per questo la prima volta si mostra un avviso.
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
type SRCtor = (new () => SR) & { available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> }

function ctor(): SRCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

export const dictationSupported = () => typeof window !== 'undefined' && !!ctor()

/** Punteggiatura detta a voce: "punto", "virgola", "a capo". */
export function tidyDictation(text: string): string {
  const t = text
    .replace(/\s*\b(punto e virgola)\b/gi, ';')
    .replace(/\s*\b(virgola)\b/gi, ',')
    .replace(/\s*\b(due punti)\b/gi, ':')
    .replace(/\s*\b(punto)\b/gi, '.')
    .replace(/\s*\b(a capo|nuova riga)\b\s*/gi, '\n')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim()
  return t.replace(/(^|[.\n]\s*)([a-zà-ù])/g, (_, p: string, c: string) => p + c.toUpperCase())
}

const ERRORS: Record<string, string> = {
  'not-allowed': 'Il microfono non è consentito: abilitalo nelle impostazioni del browser.',
  'service-not-allowed': 'La dettatura non è disponibile in questo browser.',
  'audio-capture': 'Nessun microfono trovato.',
  network: 'La dettatura richiede la rete su questo telefono.',
  'language-not-supported': 'Italiano non disponibile per la dettatura.',
}

export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string>()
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
    if (!C) return setError('La dettatura non è disponibile in questo browser: usa il microfono della tastiera.')
    setError(undefined)
    const r = new C()
    r.lang = 'it-IT'
    r.continuous = true
    r.interimResults = true
    try {
      if (C.available && (await C.available({ langs: ['it-IT'], processLocally: true })) === 'available') r.processLocally = true
    } catch {
      /* non supportato: si usa il servizio del browser */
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
    r.start()
    setListening(true)
  }, [])

  useEffect(() => () => {
    want.current = false
    rec.current?.stop()
  }, [])

  return { listening, interim, error, start, stop, supported: dictationSupported() }
}
