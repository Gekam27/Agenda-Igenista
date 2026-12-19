/**
 * Consolidamento dopo la PR 37: ipotesi verificate con test deterministici.
 * Solo dati inventati, database e cloud in memoria.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncRemote } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
async function device(cloud: FakeCloud, passphrase: string, uid = 'user-1') {
  const store = createDexieStore({ dbName: `cons-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote(uid))
  await store.vault.unlock(passphrase)
  return { store, engine }
}

const img = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' })
const bytes = async (b: Blob | undefined) => new Uint8Array(await b!.arrayBuffer())
const tick = () => new Promise((r) => setTimeout(r, 5))

afterEach(() => vi.restoreAllMocks())

async function withPhoto() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a = createSyncEngine(store, { allowTestKdf: true })
  const p = await store.patients.save({ firstName: 'Gaia', lastName: 'Prova', studioIds: [] })
  const photo = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(7, 7), thumb: img(3) })
  await a.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await b.engine.sync(cloud.remote())
  return { store, passphrase, cloud, a, b, photo }
}

describe('foto e documenti: confronti e file', () => {
  it('la modifica della didascalia di una foto arriva sull’altro telefono (i file locali si riusano)', async () => {
    const { store, cloud, a, b, photo } = await withPhoto()
    await tick()
    await store.photos.update({ ...photo, caption: 'arcata superiore' })
    await a.sync(cloud.remote())
    const res = await b.engine.sync(cloud.remote())
    expect(res.deferred).toBe(0)
    expect((await b.store.photos.get(photo.id))?.caption).toBe('arcata superiore')
    expect(await bytes(await b.store.photos.image(photo.id))).toEqual(new Uint8Array([7, 7]))
  })

  it('i file di una foto "risorta" non vengono tolti da una cancellazione rimasta in sospeso', async () => {
    const { store, passphrase, cloud, a, b, photo } = await withPhoto()
    // A cancella; quando torna la lapide la rimozione dei file fallisce (rete) e resta in sospeso.
    await store.photos.remove(photo.id)
    const ra = cloud.remote()
    ra.removeBlobs = async () => {
      throw new Error('fetch failed')
    }
    await a.sync(ra)
    expect((await a.getMeta())?.orphanBlobs?.length).toBe(2)
    // B, offline, aveva modificato la foto DOPO la cancellazione: la sua versione vince e la foto torna.
    await tick()
    await b.store.photos.update({ ...photo, caption: 'da tenere' })
    await b.engine.sync(cloud.remote())
    // A riprova la rimozione in sospeso: non deve togliere i file della foto tornata.
    await a.sync(cloud.remote())
    expect((await store.photos.get(photo.id))?.caption).toBe('da tenere')
    const c = await device(cloud, passphrase)
    const res = await c.engine.sync(cloud.remote())
    expect(res.deferred).toBe(0)
    expect(await bytes(await c.store.photos.image(photo.id))).toEqual(new Uint8Array([7, 7]))
  })
})

describe('operazioni iniziate prima di un cambio di collegamento', () => {
  it('un giro partito prima di "riscarica dal cloud" non lascia il suo cursore sul database nuovo', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    const p = await store.patients.save({ firstName: 'Ivo', lastName: 'Prova', studioIds: [] })
    for (let i = 0; i < 4; i++) await store.patients.save({ firstName: `P${i}`, lastName: 'Prova', studioIds: [] })
    await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(1), thumb: img(2) })
    await a.link(cloud.remote())
    const b = await device(cloud, passphrase)

    // B applica i pazienti; mentre scarica il file della foto l'utente sceglie di ripartire dal cloud.
    const remote: SyncRemote = cloud.remote()
    const getBlob = remote.getBlob
    let once = true
    remote.getBlob = async (path) => {
      if (once) {
        once = false
        await b.engine.adoptRemoteVault(cloud.remote())
        await b.store.vault.unlock(passphrase)
      }
      return getBlob(path)
    }
    await b.engine.sync(remote).catch(() => undefined)
    // Il database ripartito da zero deve poter riscaricare tutto.
    await b.engine.sync(cloud.remote())
    expect(await b.store.patients.list()).toHaveLength(5)
  })

  it('una cassaforte scaricata da un giro vecchio non sostituisce quella di un nuovo collegamento (guardia)', async () => {
    // Account 1: agenda con chiave K1. Account 2: un'altra agenda (chiave K2).
    const one = await freshStore()
    const cloud1 = new FakeCloud()
    const e1 = createSyncEngine(one.store, { allowTestKdf: true })
    await e1.link(cloud1.remote('u1'))
    const dev = await device(cloud1, one.passphrase, 'u1')
    await one.store.vault.changePassphrase(one.passphrase, 'frase nuova account uno')
    await e1.sync(cloud1.remote('u1'))

    const two = await freshStore()
    const cloud2 = new FakeCloud()
    await createSyncEngine(two.store, { allowTestKdf: true }).link(cloud2.remote('u2'))

    // Il telefono sincronizza con l'account 1; mentre aspetta la cassaforte, si passa all'account 2.
    const r1 = cloud1.remote('u1')
    const getVault = r1.getVault
    r1.getVault = async () => {
      const v = await getVault()
      await dev.engine.unlink()
      await dev.engine.adoptRemoteVault(cloud2.remote('u2'))
      return v
    }
    await dev.engine.sync(r1).catch(() => undefined)
    // Il telefono deve avere la cassaforte dell'account 2: si apre con la sua frase.
    await dev.store.vault.unlock(two.passphrase)
    expect(dev.store.vault.unlocked).toBe(true)
  })
})
