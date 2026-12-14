import { describe, expect, it } from 'vitest'
import { chunkText } from './speech'

describe('lettura a pezzi', () => {
  it('divide per frasi intere senza perdere testo', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Frase numero ${i}, con un po' di testo.`).join(' ')
    const chunks = chunkText(text)
    expect(chunks.length).toBeGreaterThan(3)
    expect(chunks.every((c) => c.length <= 220)).toBe(true)
    expect(chunks.join(' ')).toBe(text)
  })
})
