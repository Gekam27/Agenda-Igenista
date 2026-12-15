import { describe, expect, it } from 'vitest'
import { chunkText, pickVoice, voiceQuality } from './speech'

describe('lettura a pezzi', () => {
  it('divide per frasi intere senza perdere testo', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Frase numero ${i}, con un po' di testo.`).join(' ')
    const chunks = chunkText(text)
    expect(chunks.length).toBeGreaterThan(3)
    expect(chunks.every((c) => c.length <= 220)).toBe(true)
    expect(chunks.join(' ')).toBe(text)
  })
})

describe('scelta della voce', () => {
  const v = (name: string, voiceURI: string, localService = true) => ({ name, voiceURI, lang: 'it-IT', localService, default: false }) as SpeechSynthesisVoice
  const alice = v('Alice', 'com.apple.voice.compact.it-IT.Alice')
  const aliceEnh = v('Alice (Migliorata)', 'com.apple.voice.enhanced.it-IT.Alice')
  const federicaPrem = v('Federica (Premium)', 'com.apple.voice.premium.it-IT.Federica')
  const eddy = v('Eddy (italiano (Italia))', 'com.apple.eloquence.it-IT.Eddy')

  it('riconosce la qualità', () => {
    expect(voiceQuality(alice)).toBe('standard')
    expect(voiceQuality(aliceEnh)).toBe('migliorata')
    expect(voiceQuality(federicaPrem)).toBe('premium')
    expect(voiceQuality(eddy)).toBe('robotica')
  })

  it('senza scelta prende la migliore; con una scelta vecchia passa alla versione migliorata', () => {
    const sorted = [eddy, alice, aliceEnh, federicaPrem].sort((a, b) => ['premium', 'migliorata', 'standard', 'robotica'].indexOf(voiceQuality(a)) - ['premium', 'migliorata', 'standard', 'robotica'].indexOf(voiceQuality(b)))
    expect(pickVoice(sorted)?.name).toBe('Federica (Premium)')
    expect(pickVoice(sorted, alice.voiceURI)?.name).toBe('Alice (Migliorata)')
    expect(pickVoice(sorted, eddy.voiceURI)?.name).toBe('Eddy (italiano (Italia))')
  })
})
