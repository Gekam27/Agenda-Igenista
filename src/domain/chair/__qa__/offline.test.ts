/**
 * QA Fase 1 — connessione assente: il motore degli appunti e il controller con motore locale lavorano senza
 * rete e non la chiamano mai; il motore online (Safari) senza rete va in errore 'network' senza perdere frammenti
 * e la UI può ripiegare sulla tastiera.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DictationResult } from '../types'
import { active, createQaController, dictationResult } from './adapter'
import { harness } from './harness'
import { CLINICAL_PHRASES, PATIENTS, fakeSegmentId, flushMicrotasks, loose, makeRecognizerCtor } from './fakes'

const g = globalThis as unknown as Record<string, unknown>
let netCalls: string[]

beforeEach(() => {
  netCalls = []
  const deny = (name: string) =>
    function (this: unknown, ...args: unknown[]) {
      netCalls.push(`${name}:${String(args[0])}`)
      throw new TypeError('Failed to fetch (QA: rete assente)')
    }
  vi.stubGlobal('fetch', vi.fn(deny('fetch')))
  vi.stubGlobal('XMLHttpRequest', vi.fn(deny('XMLHttpRequest')))
  vi.stubGlobal('WebSocket', vi.fn(deny('WebSocket')))
  vi.stubGlobal('EventSource', vi.fn(deny('EventSource')))
  if (g.navigator) {
    try {
      Object.defineProperty(g.navigator as object, 'onLine', { configurable: true, get: () => false })
    } catch {
      /* ambiente senza navigator modificabile */
    }
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('QA senza connessione — motore degli appunti', () => {
  it('seduta completa offline (aggiunte, dettatura, modifiche, riordino, annulla, pausa, chiusura) senza chiamate di rete', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    const ids: string[] = []
    for (const t of CLINICAL_PHRASES.slice(0, 8)) {
      const id = fakeSegmentId()
      ids.push(id)
      await h.m.add(ref, { id, text: t, source: 'tastiera' })
    }
    await h.m.deliver(dictationResult(run, 'Frase dettata senza rete'))
    await h.m.update(ref, ids[0], 'Non presenta tartaro sopragengivale né sottogengivale')
    await h.m.reorder(ref, active(await h.session(ref)).map((x) => x.id).reverse())
    await h.m.undo(ref)
    await h.m.pause(ref)
    await h.m.resume(ref)
    await h.m.close(ref)
    expect((await h.texts(ref)).length).toBe(9)
    expect(netCalls).toEqual([])
  })
})

describe('QA senza connessione — dettatura', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  })

  it('motore locale offline: ascolta e consegna, nessuna chiamata di rete', async () => {
    const ctor = makeRecognizerCtor()
    const finals: DictationResult[] = []
    const ctl = await createQaController({ createRecognizer: () => new ctor(), onFinal: (r) => finals.push(r) })
    await ctl.start('qa-run-off')
    await flushMicrotasks()
    ctor.last().final('placca 18')
    expect(finals.map((f) => loose(f.text))).toEqual(['placca 18'])
    expect(netCalls).toEqual([])
  })

  it('motore online (Safari) senza rete: errore "network" con messaggio che indirizza alla tastiera, frammento salvato', async () => {
    const ctor = makeRecognizerCtor({ noLocalApi: true })
    const finals: DictationResult[] = []
    const ctl = await createQaController({ createRecognizer: () => new ctor(), engine: 'safari-online', processing: 'server', onFinal: (r) => finals.push(r) })
    await ctl.start('qa-run-off')
    await flushMicrotasks()
    ctor.last().interim('non utilizza il filo')
    ctor.last().error('network')
    ctor.last().end()
    await vi.advanceTimersByTimeAsync(2000)
    expect(ctl.state()).toBe('errore')
    expect(ctl.error()?.code).toBe('network')
    expect(ctl.error()?.message).toMatch(/tastiera|internet|rete|connessione/i)
    expect(finals.map((f) => [loose(f.text), f.incomplete, f.processing])).toEqual([['non utilizza il filo', true, 'server']])
    // nessun riavvio automatico dopo un errore di rete
    expect(ctor.instances.reduce((n, r) => n + r.startCalls, 0)).toBe(1)
  })
})
