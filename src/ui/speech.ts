// Sintesi vocale (Web Speech API): usa le voci italiane installate sul dispositivo.
// Il testo è composto dall'app; con le voci del telefono non esce dal dispositivo.
//
// Note per iPhone/iPad (Safari e app sulla Home):
// - la lettura deve partire dentro il tocco dell'utente (niente await prima di speak);
// - cancel() subito prima di speak() può far perdere la frase: si chiama solo se sta già parlando;
// - i testi lunghi si interrompono: il giornale si legge a pezzi (frasi), in coda;
// - con l'interruttore "silenzioso" attivo Safari non emette la voce.
import { useEffect, useState } from 'react'

export function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window
}

const FEMALE = ['alice', 'federica', 'paola', 'emma', 'elsa', 'isabella', 'bianca', 'carla', 'giulia', 'chiara', 'silvia', 'elena', 'cosima', 'fiammetta', 'imelda', 'irma', 'palmira', 'pierina']
const MALE = ['luca', 'diego', 'cosimo', 'giorgio', 'lorenzo', 'benigno', 'calogero', 'gianni', 'giuseppe', 'rinaldo', 'marco']

export type VoiceGender = 'femminile' | 'maschile' | undefined

export function voiceGender(v: SpeechSynthesisVoice): VoiceGender {
  const n = v.name.toLowerCase()
  if (/female|femmin|donna/.test(n) || FEMALE.some((x) => n.includes(x))) return 'femminile'
  if (/\bmale\b|maschil|uomo/.test(n) || MALE.some((x) => n.includes(x))) return 'maschile'
  return undefined
}

/** Voci italiane: prima quelle locali (offline), poi le altre. Senza doppioni di nome. */
export function italianVoices(): SpeechSynthesisVoice[] {
  if (!speechAvailable()) return []
  const it = window.speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().replace('_', '-').startsWith('it'))
  const sorted = [...it.filter((v) => v.localService), ...it.filter((v) => !v.localService)]
  const seen = new Set<string>()
  return sorted.filter((v) => (seen.has(v.name) ? false : (seen.add(v.name), true)))
}

/** Le voci arrivano in ritardo su alcuni browser: si aggiorna con "voiceschanged". */
export function useItalianVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState(italianVoices)
  useEffect(() => {
    if (!speechAvailable()) return
    const update = () => setVoices(italianVoices())
    window.speechSynthesis.addEventListener?.('voiceschanged', update)
    update()
    // Safari a volte non manda l'evento: riprova dopo un attimo.
    const t = setTimeout(update, 700)
    return () => {
      clearTimeout(t)
      window.speechSynthesis.removeEventListener?.('voiceschanged', update)
    }
  }, [])
  return voices
}

/** Divide il testo in pezzi brevi (frasi intere, max ~220 caratteri). */
export function chunkText(text: string, max = 220): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+["”»]?\s*|[^.!?]+$/g) ?? [text]
  const out: string[] = []
  let cur = ''
  for (const raw of sentences) {
    const s = raw.trim()
    if (!s) continue
    if (cur && (cur + ' ' + s).length > max) {
      out.push(cur)
      cur = s
    } else cur = cur ? `${cur} ${s}` : s
  }
  if (cur) out.push(cur)
  return out
}

export interface SpeakOptions {
  voiceURI?: string
  rate?: number
  onEnd?: () => void
  /** Avanzamento: pezzo corrente (da 0) sul totale. */
  onProgress?: (index: number, total: number) => void
}

// Riferimenti vivi alle frasi in coda: su Safari, se vengono raccolte dal GC, "onend" non arriva.
let live: SpeechSynthesisUtterance[] = []

/** Legge il testo con la voce scelta, a pezzi. Restituisce una funzione per fermarla. */
export function speak(text: string, opts: SpeakOptions = {}): () => void {
  const synth = window.speechSynthesis
  if (synth.speaking || synth.pending) synth.cancel()
  synth.resume() // Chrome/Android a volte resta in pausa
  const voices = italianVoices()
  const voice = voices.find((x) => x.voiceURI === opts.voiceURI) ?? voices[0]
  const rate = Math.min(1.3, Math.max(0.8, opts.rate ?? 1))
  const chunks = chunkText(text)
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    live = []
    opts.onEnd?.()
  }
  live = chunks.map((c, i) => {
    const u = new SpeechSynthesisUtterance(c)
    u.lang = voice?.lang ?? 'it-IT'
    if (voice) u.voice = voice
    u.rate = rate
    u.onstart = () => opts.onProgress?.(i, chunks.length)
    if (i === chunks.length - 1) u.onend = end
    u.onerror = (e) => {
      // "interrupted"/"canceled" arrivano quando si ferma a mano.
      if (e.error !== 'interrupted' && e.error !== 'canceled') end()
    }
    return u
  })
  // Tutte in coda subito, dentro il tocco dell'utente (requisito di iOS).
  for (const u of live) synth.speak(u)
  return () => {
    synth.cancel()
    end()
  }
}
