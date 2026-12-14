// Sintesi vocale (Web Speech API): usa le voci italiane installate sul telefono.
// Solo voci "locali" quando ce ne sono: il testo del giornale non esce dal telefono.
import { useEffect, useState } from 'react'

export function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window
}

/** Voci italiane, prima quelle locali (funzionano offline). */
export function italianVoices(): SpeechSynthesisVoice[] {
  if (!speechAvailable()) return []
  const it = window.speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('it'))
  const local = it.filter((v) => v.localService)
  return local.length ? local : it
}

/** Le voci arrivano in ritardo su alcuni browser: si aggiorna con "voiceschanged". */
export function useItalianVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState(italianVoices)
  useEffect(() => {
    if (!speechAvailable()) return
    const update = () => setVoices(italianVoices())
    window.speechSynthesis.addEventListener('voiceschanged', update)
    update()
    return () => window.speechSynthesis.removeEventListener('voiceschanged', update)
  }, [])
  return voices
}

export interface SpeakOptions {
  voiceURI?: string
  rate?: number
  onEnd?: () => void
}

/** Legge il testo con la voce scelta. Restituisce una funzione per fermarla. */
export function speak(text: string, opts: SpeakOptions = {}): () => void {
  const synth = window.speechSynthesis
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'it-IT'
  u.rate = Math.min(1.3, Math.max(0.8, opts.rate ?? 1))
  const voices = italianVoices()
  const v = voices.find((x) => x.voiceURI === opts.voiceURI) ?? voices[0]
  if (v) u.voice = v
  let ended = false
  const end = () => {
    if (!ended) {
      ended = true
      opts.onEnd?.()
    }
  }
  u.onend = end
  u.onerror = end
  synth.speak(u)
  return () => {
    synth.cancel()
    end()
  }
}
