// @vitest-environment node
import { expect, it, vi } from 'vitest'
vi.mock('../sync/cloud', () => ({ cloudConfigured: () => true, client: vi.fn(),
  // Accesso scaduto e rete assente.
  currentSession: async () => { throw new Error('Nessuna connessione con il cloud.') } }))
it("spegnere la notifica senza rete toglie comunque l'iscrizione dal telefono", async () => {
  const unsubscribe = vi.fn(async () => true)
  const reg = { pushManager: { getSubscription: async () => ({ endpoint: 'e', unsubscribe }) } }
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve(reg), getRegistration: async () => reg } })
  const { disablePush } = await import('./push')
  await disablePush()
  expect(unsubscribe).toHaveBeenCalled()
})
