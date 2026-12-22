/**
 * QA Fase 2 — funzionamento offline, nessuna rete, niente testo degli appunti in console, localStorage,
 * sessionStorage o messaggi tra schede. Ambiente jsdom (localStorage, BroadcastChannel).
 * Contratto: FASI2-3-CONTRATTO.md, Fase 2 punti 8 e 10; architettura §9.3.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Qa, live, openEnv, quotaError, settle } from './adapter'
import { captureConsole, failWrites, seedRef } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type StorageLike = { clear(): void; length: number; key(i: number): string | null; getItem(k: string): string | null }
const g = globalThis as unknown as { localStorage: StorageLike; sessionStorage: StorageLike }
const contents = (st: StorageLike) => JSON.stringify(Array.from({ length: st.length }, (_, i) => [st.key(i), st.getItem(st.key(i) ?? '')]))

const SECRET_C = 'kvofflineclinico'
const SECRET_P = 'zqofflinepersonale'

describe('Fase 2 · offline e tracce', () => {
  it('senza rete: avvio, appunti, pausa, ricarica, recupero e scarto funzionano; nessuna chiamata di rete', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new TypeError('offline')))
    vi.stubGlobal('fetch', fetchSpy)
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    const XHR = vi.fn()
    vi.stubGlobal('XMLHttpRequest', XHR)
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: `Clinico ${SECRET_C}` })
    await env.m.add(ref, { text: `Personale ${SECRET_P}`, visibility: 'personale' })
    await env.m.pause(ref)
    const env2 = await env.reload()
    expect((await env2.m.unfinished()).map((u) => u.visitId)).toEqual([ref.visitId])
    await env2.m.resume(ref)
    expect(live(await env2.m.get(ref.visitId))).toHaveLength(2)
    await env2.m.discard(ref)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(XHR).not.toHaveBeenCalled()
    delete (navigator as unknown as { onLine?: boolean }).onLine
  })

  it('console, localStorage, sessionStorage e messaggi tra schede non contengono mai testo degli appunti (anche negli errori)', async () => {
    const posted: string[] = []
    const RealBC = globalThis.BroadcastChannel
    if (RealBC) {
      vi.spyOn(RealBC.prototype, 'postMessage').mockImplementation(function (this: BroadcastChannel, msg: unknown) {
        posted.push(JSON.stringify(msg))
      })
    }
    g.localStorage.clear()
    g.sessionStorage.clear()
    const { logs } = await captureConsole(async () => {
      const env = await openEnv(qa)
      const { ref } = await seedRef(env.store)
      await env.m.start(ref)
      const a = await env.m.add(ref, { text: `Clinico ${SECRET_C}` })
      await env.m.add(ref, { text: `Personale ${SECRET_P}`, visibility: 'personale' })
      await env.m.update(ref, a.id, `Clinico modificato ${SECRET_C}`)
      // Percorsi d'errore: quota, cassaforte bloccata, riga danneggiata, paziente cancellato.
      const fault = failWrites(env.store, ['chairSessions'], quotaError)
      await settle(() => env.m.add(ref, { text: `Quota ${SECRET_C}` }))
      fault.heal()
      await settle(() => env.m.retryPending())
      env.store.vault.lock()
      await settle(() => env.m.add(ref, { text: `Bloccata ${SECRET_P}` }))
      await env.store.vault.unlock('frase segreta di prova qa23')
      await env.store.db.table('chairSessions').update(ref.visitId, { payload: 'v1.rotto' })
      const env2 = await env.reload()
      await settle(() => env2.m.get(ref.visitId))
      await settle(() => env2.m.unfinished())
      await env2.store.patients.remove(ref.patientId)
      await settle(() => env2.m.add(ref, { text: `Dopo cancellazione ${SECRET_P}` }))
    })
    for (const s of [SECRET_C, SECRET_P]) {
      expect(logs, 'console').not.toContain(s)
      expect(contents(g.localStorage), 'localStorage').not.toContain(s)
      expect(contents(g.sessionStorage), 'sessionStorage').not.toContain(s)
      expect(posted.join('\n'), 'BroadcastChannel').not.toContain(s)
    }
  })
})
