import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ emit: (() => {}) as (s: { state: string }) => void, close: vi.fn(async () => ({ closed: 0, left: 0 })), vault: { unlocked: true } }))
vi.mock('../data', () => ({ store: {}, vault: h.vault }))
vi.mock('../sync', () => ({ onSyncStatus: (l: typeof h.emit) => void (h.emit = l) }))
vi.mock('./consentLinks', () => ({ closeRefusedLinks: h.close }))

it('riprova dopo ogni sincronizzazione, anche non riuscita, mai a cassaforte chiusa', async () => {
  const { startConsentGuard } = await import('./consentGuard')
  startConsentGuard()
  const after = async (state: string) => {
    h.emit({ state })
    await new Promise((r) => setTimeout(r))
    return h.close.mock.calls.length
  }
  expect(await after('syncing')).toBe(0)
  expect(await after('idle')).toBe(1)
  expect(await after('error')).toBe(2)
  h.vault.unlocked = false
  expect(await after('idle')).toBe(2)
})
