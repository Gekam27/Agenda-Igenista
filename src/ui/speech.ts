// Sintesi vocale (Web Speech API): usa la voce italiana del telefono.


export function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window
}

function italianVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('it'))
  // Preferisce le voci locali (funzionano senza rete, il testo non esce dal telefono).
  return voices.find((v) => v.localService) ?? voices[0]
}

/** Legge il testo con la voce italiana del telefono. Restituisce una funzione per fermarla. */
export function speak(text: string, handlers: { onEnd?: () => void } = {}): () => void {
  const synth = window.speechSynthesis
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'it-IT'
  u.rate = 1
  const v = italianVoice()
  if (v) u.voice = v
  u.onend = () => handlers.onEnd?.()
  u.onerror = () => handlers.onEnd?.()
  synth.speak(u)
  return () => {
    synth.cancel()
    handlers.onEnd?.()
  }
}
