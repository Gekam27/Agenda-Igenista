/** P5: protocollo minimo di sincronizzazione. Dati inventati, cloud in memoria con le regole della migrazione 0014. */
import { describe, expect, it } from 'vitest'
import { createDexieStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, ProtocolTooOldError, SYNC_PROTOCOL } from './engine'
import { FakeCloud } from './fakeRemote'

describe('protocollo minimo di sincronizzazione', () => {
  it('se il cloud richiede una versione più nuova, la sync si ferma prima di scrivere e le modifiche restano in coda', async () => {
    const { store } = await freshStore()
    const cloud = new FakeCloud()
    cloud.minProtocol = 1
    const a = createSyncEngine(store, { allowTestKdf: true })
    await a.link(cloud.remote())
    const p = await store.patients.save({ firstName: 'Ugo', lastName: 'Prova', studioIds: [] })
    const before = JSON.stringify([...cloud.records.values()])

    cloud.minProtocol = SYNC_PROTOCOL + 1
    await expect(a.sync(cloud.remote())).rejects.toBeInstanceOf(ProtocolTooOldError)
    expect(JSON.stringify([...cloud.records.values()])).toBe(before)
    expect(await a.pendingCount()).toBe(1)
    expect((await store.patients.get(p.id))?.firstName).toBe('Ugo')

    // Rollback del minimo (o app aggiornata): riparte e invia.
    cloud.minProtocol = SYNC_PROTOCOL
    await a.sync(cloud.remote())
    expect(await a.pendingCount()).toBe(0)
  })

  it('una versione già installata che ignora il protocollo viene fermata dal server, senza perdere la coda', async () => {
    const { store } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    await a.link(cloud.remote())
    await store.patients.save({ firstName: 'Vera', lastName: 'Prova', studioIds: [] })
    cloud.minProtocol = 2
    // protocol 0 = versione vecchia: non legge il minimo e non invia il numero.
    await expect(a.sync(cloud.remote('user-1', { protocol: 0 }))).rejects.toThrow(/Aggiorna l'app/)
    expect(await a.pendingCount()).toBe(1)
    expect([...cloud.records.values()]).toHaveLength(0)
  })

  it('un telefono nuovo non adotta un cloud che richiede una versione più recente', async () => {
    const one = await freshStore()
    const cloud = new FakeCloud()
    await createSyncEngine(one.store, { allowTestKdf: true }).link(cloud.remote())
    cloud.minProtocol = SYNC_PROTOCOL + 1
    const store = createDexieStore({ dbName: `proto-${Date.now()}`, fastKdfForTests: true })
    await store.vault.setUp('frase segreta di prova')
    await store.patients.save({ firstName: 'Locale', lastName: 'Prova', studioIds: [] })
    const e = createSyncEngine(store, { allowTestKdf: true })
    await expect(e.adoptRemoteVault(cloud.remote())).rejects.toBeInstanceOf(ProtocolTooOldError)
    expect(await store.patients.list()).toHaveLength(1)
  })
})
