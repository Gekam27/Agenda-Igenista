import { describe, expect, it, vi } from 'vitest'
import { freshStore } from '../test/helpers'
import type { ShareRecord } from '../data/types'
import { removePatientAndLinks } from './removePatient'

const DAY = 86_400_000
async function scenario() {
  const { store } = await freshStore()
  const p = await store.patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [] })
  const share = (linkId: string | undefined, days: number, revoked = false) =>
    store.shares.add({
      patientId: p.id, date: '2026-12-01', recipient: 'Dott. Finto', recipientRole: 'dentista', fields: [], photoIds: [], visitCount: 0,
      method: linkId ? 'link' : 'pdf', fileName: 'x.pdf', linkId,
      linkExpiresAt: linkId ? new Date(Date.now() + days * DAY).toISOString() : undefined,
      linkRevokedAt: revoked ? new Date().toISOString() : undefined,
    } as Omit<ShareRecord, 'id' | 'createdAt' | 'updatedAt'>)
  await share('attivo', 3)
  await share('scaduto', -1)
  await share('revocato', 3, true)
  await share(undefined, 0)
  return { store, id: p.id }
}

describe('cancellare un paziente con link attivi', () => {
  it('revoca solo i link ancora apribili, poi cancella', async () => {
    const { store, id } = await scenario()
    const revoke = vi.fn(async () => {})
    const ask = vi.fn(() => true)
    expect(await removePatientAndLinks(store, id, ask, revoke)).toBe(true)
    expect(revoke.mock.calls).toEqual([['attivo']])
    expect(ask).not.toHaveBeenCalled()
    expect(await store.patients.get(id)).toBeUndefined()
  })

  it('revoca impossibile: chiede, e se si annulla paziente e registro restano', async () => {
    const { store, id } = await scenario()
    const revoke = async () => { throw new Error('offline') }
    expect(await removePatientAndLinks(store, id, () => false, revoke)).toBe(false)
    expect(await store.patients.get(id)).toBeDefined()
    expect(await store.shares.byPatient(id)).toHaveLength(4)
    expect(await removePatientAndLinks(store, id, () => true, revoke)).toBe(true)
    expect(await store.patients.get(id)).toBeUndefined()
  })
})
