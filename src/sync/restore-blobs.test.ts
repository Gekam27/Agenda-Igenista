// @vitest-environment node
/**
 * Ripristino e file in sospeso (trovati dalla revisione indipendente della PR 37).
 * Ambiente node: con jsdom, Dexie e fake-indexeddb usano Uint8Array di "mondi" diversi e
 * dopo modify() i byte delle foto tornano come oggetti semplici (falso problema dei test).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { LEGACY_BLOB_WRITE, createSyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const img = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' })
async function secondDevice(cloud: FakeCloud, passphrase: string) {
  const store = createDexieStore({ dbName: `rest-b-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
afterEach(() => vi.restoreAllMocks())
/** File di una foto viva nel cloud: la versione immutabile (2) e, in transizione, il percorso vecchio (2). */
const FILES = LEGACY_BLOB_WRITE ? 4 : 2

describe('ripristino e rimozioni di file in sospeso', () => {
  it('R1: ripristino di un backup dopo una rimozione di file fallita: i file della foto ripristinata restano nel cloud', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    const p = await store.patients.save({ firstName: 'Anna', lastName: 'Prova', studioIds: [] })
    const photo = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(9, 9), thumb: img(8) })
    await a.link(cloud.remote())
    const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))

    // Foto cancellata; la rimozione dei file dal cloud fallisce (rete caduta).
    await sleep(5)
    await store.photos.remove(photo.id)
    const flaky = cloud.remote()
    flaky.removeBlobs = async () => {
      throw new Error('rete caduta')
    }
    await a.sync(flaky).catch(() => undefined)
    expect([...cloud.blobs.keys()].some((k) => k.includes(photo.id))).toBe(true)

    // Ripristino del backup (che contiene la foto) e scelta "il backup vince".
    await sleep(5)
    await store.backup.importAll(backup, { passphrase })
    await a.resolveRestore(cloud.remote(), 'backup')
    expect(await store.photos.get(photo.id)).toBeTruthy()

    // La foto è viva nel cloud: i suoi file devono esserci, e un altro telefono deve riceverla.
    expect([...cloud.blobs.keys()].filter((k) => k.includes(photo.id))).toHaveLength(FILES)
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())
    expect(await b.store.photos.get(photo.id)).toBeTruthy()
    expect((await b.store.photos.image(photo.id))?.size).toBe(2)
  })

  it('R1b: file in attesa di rimozione ma foto tornata viva da un altro telefono (in questo stesso giro)', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    const p = await store.patients.save({ firstName: 'Bea', lastName: 'Prova', studioIds: [] })
    const photo = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(5), thumb: img(6) })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())
    const backupB = JSON.parse(JSON.stringify(await b.store.backup.exportAll()))

    await sleep(5)
    await store.photos.remove(photo.id)
    const flaky = cloud.remote()
    flaky.removeBlobs = async () => {
      throw new Error('rete caduta')
    }
    await a.sync(flaky).catch(() => undefined)
    // B ripristina un suo backup con la foto: la foto torna viva nel cloud con i file.
    await sleep(5)
    await b.engine.sync(cloud.remote())
    await b.store.backup.importAll(backupB, { passphrase })
    await b.engine.resolveRestore(cloud.remote(), 'backup')
    expect([...cloud.blobs.keys()].filter((k) => k.includes(photo.id))).toHaveLength(FILES)
    // A sincronizza con la rete tornata: riceve la foto viva, poi toglie i file "orfani".
    await a.sync(cloud.remote())
    expect(await store.photos.get(photo.id)).toBeTruthy()
    expect([...cloud.blobs.keys()].filter((k) => k.includes(photo.id))).toHaveLength(FILES)
  })
})
