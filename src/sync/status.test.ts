// @vitest-environment node
/** Stato mostrato all'utente: rete, accesso scaduto, elementi fermi. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let session: () => Promise<unknown>
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getSession: () => session(),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null }) },
    },
  }),
}))

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://finto.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'finta')
})
afterEach(() => vi.unstubAllEnvs())

describe('sessione del cloud', () => {
  it('accesso scaduto e rinnovo caduto per la rete: errore di rete, non "accedi di nuovo"', async () => {
    const { currentSession } = await import('./cloud')
    const e = Object.assign(new Error('Load failed'), { name: 'AuthRetryableFetchError' })
    session = async () => ({ data: { session: null }, error: e })
    await expect(currentSession()).rejects.toThrow('Nessuna connessione con il cloud.')
  })

  it('accesso davvero finito: null (serve un nuovo accesso)', async () => {
    const { currentSession } = await import('./cloud')
    session = async () => ({ data: { session: null }, error: Object.assign(new Error('Invalid Refresh Token'), { name: 'AuthApiError' }) })
    expect(await currentSession()).toBeNull()
    session = async () => ({ data: { session: null }, error: null })
    expect(await currentSession()).toBeNull()
  })

  it('riconosce la rete assente anche con i messaggi di Safari e Firefox', async () => {
    const { isNetworkMessage } = await import('./cloud')
    for (const m of ['Load failed', 'Failed to fetch', 'NetworkError when attempting to fetch resource.', 'The network connection was lost.', 'The Internet connection appears to be offline.', 'Could not connect to the server.', 'The request timed out.'])
      expect(isNetworkMessage(m), m).toBe(true)
    for (const m of ['permission denied for table records', 'The object exceeded the maximum allowed size']) expect(isNetworkMessage(m), m).toBe(false)
  })
})

describe('avvisi dopo una sincronizzazione', () => {
  it('niente di nascosto: in attesa, troppo grandi, file non reinviati', async () => {
    const { syncNotice } = await import('./index')
    expect(syncNotice({ pushed: 0, pulled: 0, deferred: 0 })).toBeUndefined()
    expect(syncNotice({ pushed: 0, pulled: 0, deferred: 1 })).toMatch(/1 elemento scaricato è in attesa/)
    const all = syncNotice({ pushed: 0, pulled: 0, deferred: 2, rejected: 1, filesNotResent: 3 })!
    expect(all).toMatch(/2 elementi scaricati sono/)
    expect(all).toMatch(/troppo grande per il cloud/)
    expect(all).toMatch(/3 file mancano nel cloud/)
  })
})
