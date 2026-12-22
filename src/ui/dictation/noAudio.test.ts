/**
 * Niente audio, niente rete nel codice di dettatura (contratto Fase 1): nessuna cattura del microfono fatta
 * dall'app, nessuna registrazione, nessuna elaborazione audio, nessuna chiamata di rete. Il riconoscimento lo
 * fa il browser; l'app vede solo testo.
 */
import { describe, expect, it } from 'vitest'

const sources = import.meta.glob(['../../domain/chair/**/*.ts', './**/*.ts', '../useDictation.ts', '../../domain/tidyDictation.ts', '!**/*.test.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('dettatura senza audio e senza rete', () => {
  it('i file controllati ci sono tutti', () => {
    const names = Object.keys(sources)
    for (const f of ['../../domain/chair/dictation.ts', './webSpeech.ts', '../useDictation.ts', '../../domain/tidyDictation.ts']) expect(names).toContain(f)
  })

  for (const [file, src] of Object.entries(sources)) {
    it(`${file}: niente getUserMedia, MediaRecorder, AudioContext, fetch( e simili`, () => {
      const hits = src.split('\n').map((l, i) => [i + 1, l] as const).filter(([, l]) => /getUserMedia|MediaRecorder|AudioContext|AudioWorklet|createMediaStreamSource|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(l))
      expect(hits).toEqual([])
    })
  }

  it('il consenso a Safari online si scrive solo in setOnlineDictation (chiamata dalla UI dopo il "Sì")', () => {
    for (const [file, src] of Object.entries(sources)) {
      const writes = src.match(/localStorage\.setItem\(/g) ?? []
      if (file === './webSpeech.ts') expect(writes).toHaveLength(1)
      else expect(writes, file).toHaveLength(0)
      expect(src, file).not.toMatch(/setOnlineDictation\(true\)/)
    }
  })
})
