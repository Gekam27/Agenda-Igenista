import { afterEach, expect, it, vi } from 'vitest'
import { SNAPSHOT_DAYS } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { startSnapshotExpiry } from './snapshotExpiry'

afterEach(() => vi.useRealTimers())

it('le copie di recupero scadute si cancellano aprendo l’app o tornandoci, anche bloccata; le altre restano', async () => {
  const { store, passphrase } = await freshStore()
  await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const file = JSON.parse(JSON.stringify(await store.backup.exportAll()))
  await store.backup.importAll(file, { passphrase })
  store.vault.lock()

  const stop = startSnapshotExpiry(store)
  await new Promise((r) => setTimeout(r, 30))
  expect(await store.db.recovery.count()).toBe(1)

  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + (SNAPSHOT_DAYS + 1) * 86_400_000)
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(async () => expect(await store.db.recovery.count()).toBe(0))
  expect(await store.db.recoveryRows.count()).toBe(0)
  stop()

  await store.vault.unlock(passphrase)
  await store.backup.importAll(file, { passphrase })
  vi.setSystemTime(Date.now() + (SNAPSHOT_DAYS + 1) * 86_400_000)
  startSnapshotExpiry(store)()
  await vi.waitFor(async () => expect(await store.db.recovery.count()).toBe(0))
})
