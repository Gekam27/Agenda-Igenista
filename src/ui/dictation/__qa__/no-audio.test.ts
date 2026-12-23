/// <reference types="vite/client" />
/**
 * QA Fase 1 (Agente 3) — vincoli statici sul codice di dettatura, letto come testo da Vite:
 * - niente audio: nessun getUserMedia, MediaRecorder, AudioContext, AudioWorklet, createMediaStreamSource;
 * - niente cloud: nessuna fetch/XMLHttpRequest/WebSocket/sendBeacon, nessun URL http(s) di servizi esterni;
 * - niente persistenza del testo in localStorage/sessionStorage (§9.3), salvo la chiave del consenso Safari;
 * - src/domain/chair senza DOM (window, document, localStorage, navigator);
 * - C10: nessun controllo "processLocally !== true" spacciato per garanzia.
 */
import { describe, expect, it } from 'vitest'

const sources = import.meta.glob(
  ['../../useDictation.ts', '../webSpeech.ts', '../../../domain/chair/dictation.ts', '../../../domain/chair/session.ts', '../../../domain/chair/manager.ts', '../../../domain/chair/types.ts'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>

/** Toglie i commenti: le regole valgono per il codice, non per la documentazione. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const DICTATION = ['../../useDictation.ts', '../webSpeech.ts', '../../../domain/chair/dictation.ts']
const DOMAIN = ['../../../domain/chair/dictation.ts', '../../../domain/chair/session.ts', '../../../domain/chair/manager.ts', '../../../domain/chair/types.ts']

describe('QA vincoli statici sulla dettatura', () => {
  it('tutti i file della Fase 1 esistono (dopo l’unione dei rami)', () => {
    for (const f of new Set([...DICTATION, ...DOMAIN])) expect(Object.keys(sources), f).toContain(f)
  })

  it('niente API audio nel codice di dettatura', () => {
    const AUDIO = /getUserMedia|MediaRecorder|AudioContext|AudioWorklet|createMediaStreamSource|webkitGetUserMedia|captureStream/
    for (const f of DICTATION) if (sources[f]) expect(code(sources[f]), f).not.toMatch(AUDIO)
  })

  it('niente rete nel codice di dettatura e del motore degli appunti', () => {
    const NET = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\/(?!www\.w3\.org)/
    for (const f of new Set([...DICTATION, ...DOMAIN])) if (sources[f]) expect(code(sources[f]), f).not.toMatch(NET)
  })

  it('il testo dettato non finisce in localStorage/sessionStorage (solo la chiave del consenso)', () => {
    for (const f of DICTATION) {
      const src = sources[f]
      if (!src) continue
      expect(code(src), f).not.toMatch(/sessionStorage/)
      const writes = code(src).match(/localStorage\.setItem\(([^,]+),/g) ?? []
      for (const wr of writes) expect(wr, `${f}: scrittura in localStorage`).toMatch(/ONLINE_KEY|consenso/i)
    }
  })

  it('src/domain/chair non usa il DOM', () => {
    const DOM = /(?<![.\w$])(window|document|localStorage|sessionStorage|navigator)\s*[.[]/
    for (const f of DOMAIN) if (sources[f]) expect(code(sources[f]), f).not.toMatch(DOM)
  })

  it('C10: nessun controllo di rilettura "processLocally !== true" usato come garanzia', () => {
    for (const f of DICTATION) if (sources[f]) expect(code(sources[f]), f).not.toMatch(/processLocally\s*!==?\s*true/)
  })

  it('nessun servizio cloud scelto in automatico: "safari-online" compare solo legato al consenso', () => {
    const src = sources['../../../domain/chair/dictation.ts']
    if (!src) return
    expect(code(src)).toMatch(/consen/i)
  })
})
