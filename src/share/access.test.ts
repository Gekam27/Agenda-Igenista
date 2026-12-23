import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshStore } from '../test/helpers'
import type { ShareRecord } from '../data/types'

/**
 * Il client Supabase vero contro un server finto, per vedere cosa succede quando la rete manca,
 * la sessione non ha il secondo fattore o l'account è un altro. Le regole RLS in quei casi non
 * danno errore: semplicemente non toccano nessuna riga (vedi supabase/tests/20_isolamento.sql).
 */
const USER = '11111111-1111-4111-8111-111111111111'
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
function session(aal: 'aal1' | 'aal2') {
  const exp = Math.floor(Date.now() / 1000) + 3600
  const user = { id: USER, aud: 'authenticated', role: 'authenticated', email: 'a@example.com', app_metadata: {}, user_metadata: {}, created_at: '', factors: [{ id: 'f', factor_type: 'totp', status: 'verified', created_at: '', updated_at: '' }] }
  const access_token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER, exp, aal, amr: [{ method: 'password', timestamp: 1 }] })}.c2ln`
  return { access_token, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp, user }
}
const KEY = 'agenda-sync-auth'
let calls: string[]
/** Righe che l'aggiornamento di shared_cards tocca davvero. */
let touched: { id: string }[]
let offline: boolean
/** Rete ferma: la richiesta parte e non risponde mai. */
let stalled: (url: string) => boolean

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://finto.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon')
  localStorage.clear()
  calls = []
  touched = []
  offline = false
  stalled = () => false
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (stalled(url)) return new Promise<Response>(() => undefined)
    if (offline) throw new TypeError('Failed to fetch')
    if (url.includes('/logout')) return new Response(null, { status: 204 })
    if (url.includes('/shared_cards')) {
      const wantsRows = /representation/.test(new Headers(init?.headers).get('prefer') ?? '')
      return new Response(wantsRows ? JSON.stringify(touched) : null, { status: wantsRows ? 200 : 204, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
const login = (aal: 'aal1' | 'aal2') => localStorage.setItem(KEY, JSON.stringify(session(aal)))

describe('revoca di un link', () => {
  it('riuscita: il server ha toccato la riga', async () => {
    login('aal2')
    touched = [{ id: 'link-1' }]
    const { revokeShareLink } = await import('./link')
    await expect(revokeShareLink('link-1')).resolves.toBeUndefined()
  })
  it('sessione senza secondo fattore: errore, non "revocato"', async () => {
    login('aal1')
    const { revokeShareLink } = await import('./link')
    await expect(revokeShareLink('link-1')).rejects.toThrow(/Accedi di nuovo/)
  })
  it('link creato con un altro account (zero righe): errore, non "revocato"', async () => {
    login('aal2')
    const { revokeShareLink } = await import('./link')
    await expect(revokeShareLink('link-1')).rejects.toThrow(/account/)
  })
})

describe('uscita dal cloud', () => {
  it('senza rete la sessione sparisce comunque dal dispositivo', async () => {
    login('aal2')
    const { currentSession, signOut } = await import('../sync/cloud')
    expect((await currentSession())?.userId).toBe(USER)
    offline = true
    await signOut()
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(await currentSession()).toBeNull()
  })
  it('rete ferma: non resta ad aspettare, e la sessione sparisce', async () => {
    login('aal2')
    const { signOut } = await import('../sync/cloud')
    stalled = () => true
    const start = Date.now()
    await signOut()
    expect(Date.now() - start).toBeLessThan(4500)
    expect(localStorage.getItem(KEY)).toBeNull()
  }, 10_000)
  it('rete ferma e accesso scaduto: sparisce lo stesso', async () => {
    const s = session('aal2')
    localStorage.setItem(KEY, JSON.stringify({ ...s, expires_at: 1, expires_in: 0 }))
    stalled = () => true
    const { signOut } = await import('../sync/cloud')
    await signOut()
    expect(localStorage.getItem(KEY)).toBeNull()
  }, 10_000)
  it('foglio di accesso chiuso su un dispositivo non collegato: la sessione non resta', async () => {
    login('aal1')
    const { dropUnlinkedSession } = await import('../sync/leave')
    await dropUnlinkedSession()
    expect(localStorage.getItem(KEY)).toBeNull()
  })
  it('foglio di accesso chiuso su un dispositivo collegato: resta solo il suo account', async () => {
    const { store } = await import('../data')
    const { dropUnlinkedSession } = await import('../sync/leave')
    const meta = (userId: string) => store.db.table('syncMeta').put({ id: 'sync', userId, cursor: 0 })
    login('aal1')
    await meta(USER)
    await dropUnlinkedSession()
    expect(localStorage.getItem(KEY)).not.toBeNull()
    await meta('un-altro')
    await dropUnlinkedSession()
    expect(localStorage.getItem(KEY)).toBeNull()
    await store.db.table('syncMeta').clear()
  })
})

describe('cancellazione di un paziente con link ancora attivi', () => {
  const share = (over: Partial<ShareRecord>) => ({
    date: '2026-12-20', recipient: 'Dott. Neri', recipientRole: 'dentista' as const, fields: [], photoIds: [], visitCount: 1,
    method: 'link' as const, fileName: 'x.pdf', linkExpiresAt: new Date(Date.now() + 86_400_000).toISOString(), ...over,
  })
  async function setup() {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'Giulia', lastName: 'Prova', studioIds: [] })
    await store.shares.add(share({ patientId: p.id, linkId: 'attivo' }) as never)
    await store.shares.add(share({ patientId: p.id, linkId: 'scaduto', linkExpiresAt: '2026-01-01T00:00:00.000Z' }) as never)
    await store.shares.add(share({ patientId: p.id, linkId: 'revocato', linkRevokedAt: '2026-12-21T00:00:00.000Z' }) as never)
    return { store, p }
  }
  it('prima revoca i link attivi (solo quelli), poi cancella', async () => {
    login('aal2')
    touched = [{ id: 'attivo' }]
    const { store, p } = await setup()
    const { deletePatient } = await import('./deletePatient')
    const ask = vi.fn(() => true)
    expect(await deletePatient(store, p.id, ask)).toBe(true)
    expect(ask).not.toHaveBeenCalled()
    expect(calls.filter((c) => c.startsWith('PATCH')).map((c) => /id=eq\.(\w+)/.exec(c)?.[1])).toEqual(['attivo'])
    expect(await store.patients.get(p.id)).toBeUndefined()
  })
  it('se non riesce a revocare chiede, e un no non cancella niente', async () => {
    login('aal2')
    offline = true
    const { store, p } = await setup()
    const { deletePatient } = await import('./deletePatient')
    const ask = vi.fn((_: string) => false)
    expect(await deletePatient(store, p.id, ask)).toBe(false)
    expect(ask.mock.calls[0][0]).toMatch(/link/)
    expect(await store.patients.get(p.id)).toBeDefined()
    expect(await deletePatient(store, p.id, () => true)).toBe(true)
    expect(await store.patients.get(p.id)).toBeUndefined()
  })
  it('rinuncia dopo una revoca riuscita a metà: il registro segna quella riuscita', async () => {
    login('aal2')
    touched = [{ id: 'attivo' }]
    const { store, p } = await setup()
    await store.shares.add(share({ patientId: p.id, linkId: 'fermo' }) as never)
    stalled = (url) => url.includes('eq.fermo')
    const { deletePatient } = await import('./deletePatient')
    expect(await deletePatient(store, p.id, () => false)).toBe(false)
    const log = await store.shares.byPatient(p.id)
    expect(log.find((s) => s.linkId === 'attivo')?.linkRevokedAt).toBeTruthy()
    expect(log.find((s) => s.linkId === 'fermo')?.linkRevokedAt).toBeUndefined()
  }, 20_000)
})
