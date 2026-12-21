// @vitest-environment node
/** Revisione indipendente area 2: backup, ripristino, file. Dati inventati, cloud in memoria. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, InsufficientSpaceError, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

const GRACE = 60_000
let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
const engineFor = (store: AgendaStore) => createSyncEngine(store, { allowTestKdf: true, blobGraceMs: GRACE })
async function device(cloud: FakeCloud, passphrase: string, uid = 'user-1'): Promise<Dev> {
  const store = createDexieStore({ dbName: `zz2-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = engineFor(store)
  await engine.adoptRemoteVault(cloud.remote(uid))
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const pdf = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'application/pdf' })
const img = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' })
const bytes = async (b: Blob | undefined) => (b ? [...new Uint8Array(await b.arrayBuffer())] : undefined)
let now = Date.parse('2026-12-19T09:00:00.000Z')
function advance(ms: number) {
  now += ms
  vi.setSystemTime(new Date(now))
}
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
async function setup() {
  now = Date.parse('2026-12-19T09:00:00.000Z')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: engineFor(store) }
  const p = await store.patients.save({ firstName: 'Anna', lastName: 'Prova', studioIds: [] })
  const photo = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(9, 9), thumb: img(8) })
  const doc = await store.docs.save({ title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(1), fileName: 'v1.pdf' })
  await a.engine.link(cloud.remote())
  return { cloud, passphrase, a, p, photo, doc }
}
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
const json = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

describe('revisione 2: backup, ripristino e file', () => {
  it('S1 backup with photo+doc, restore "backup", other device gets exact bytes', async () => {
    const { cloud, passphrase, a, photo, doc } = await setup()
    const bk = json(await a.store.backup.exportAll())
    advance(1000)
    await a.store.photos.remove(photo.id)
    await a.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(2, 2), fileName: 'v2.pdf' })
    await sync(a, cloud)
    advance(1000)
    await a.store.backup.importAll(bk, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    advance(GRACE + 1000)
    await sync(a, cloud) // prune runs
    advance(GRACE + 1000)
    await sync(a, cloud)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.photos.image(photo.id))).toEqual([9, 9])
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([1])
  })

  it('S2 putBlob throws midway, retry, other device gets file', async () => {
    const { cloud, passphrase, a, doc } = await setup()
    advance(1000)
    await a.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(3, 3), fileName: 'v3.pdf' })
    const r = cloud.remote()
    const put = r.putBlob.bind(r)
    let k = 0
    r.putBlob = async (p, b) => {
      if (++k === 2) throw new Error('rete caduta')
      return put(p, b)
    }
    await expect(a.engine.sync(r)).rejects.toThrow('rete caduta')
    advance(GRACE + 1000)
    await sync(a, cloud)
    advance(GRACE + 1000)
    await sync(a, cloud)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([3, 3])
  })

  it('S3 QuotaExceededError while writing the snapshot: InsufficientSpaceError, nothing changed', async () => {
    const { passphrase, a, photo } = await setup()
    const bk = json(await a.store.backup.exportAll())
    await a.store.photos.remove(photo.id)
    const db = a.store.db
    vi.spyOn(db.recoveryRows, 'bulkAdd').mockImplementation((async () => {
      throw new DOMException('quota', 'QuotaExceededError')
    }) as never)
    await expect(a.store.backup.importAll(bk, { passphrase })).rejects.toBeInstanceOf(InsufficientSpaceError)
    expect(await a.store.photos.get(photo.id)).toBeFalsy()
    expect((await a.store.db.syncMeta.get('sync')) as { restorePending?: boolean }).not.toMatchObject({ restorePending: true })
  })

  it('S4 undo after doc file replaced and pruned: exact bytes back, and reach other devices', async () => {
    const { cloud, passphrase, a, doc } = await setup()
    const bk = json(await a.store.backup.exportAll())
    advance(1000)
    await a.store.docs.save({ id: doc.id, title: 'Referto nuovo', category: 'altro' as never, date: '2026-12-14', file: pdf(2, 2), fileName: 'v2.pdf' })
    await sync(a, cloud)
    advance(1000)
    await a.store.backup.importAll(bk, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    advance(GRACE + 1000)
    await sync(a, cloud)
    advance(GRACE + 1000)
    await sync(a, cloud) // v2 folder (and nothing else) pruned
    const snap = (await a.store.backup.snapshots()).find((s) => s.reason === 'import')!
    await a.store.backup.undoRestore(snap.id)
    await a.store.vault.unlock(passphrase)
    expect(await bytes(await a.store.docs.file(doc.id))).toEqual([2, 2])
    expect((await a.store.docs.get(doc.id))?.title).toBe('Referto nuovo')
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([2, 2])
  })

  it('S5 unsynced edit + photo, restore, "cloud", undo: unsynced data back and then reaches cloud', async () => {
    const { cloud, passphrase, a, p } = await setup()
    const bk = json(await a.store.backup.exportAll())
    advance(1000)
    const ph2 = await a.store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-15', image: img(7, 7, 7), thumb: img(6) })
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, firstName: 'Annina' })
    advance(1000)
    await a.store.backup.importAll(bk, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'cloud')
    expect(await a.store.photos.get(ph2.id)).toBeFalsy()
    const snap = (await a.store.backup.snapshots()).find((s) => s.reason === 'import')!
    await a.store.backup.undoRestore(snap.id)
    await a.store.vault.unlock(passphrase)
    expect(await bytes(await a.store.photos.image(ph2.id))).toEqual([7, 7, 7])
    expect((await a.store.patients.get(p.id))?.firstName).toBe('Annina')
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.photos.image(ph2.id))).toEqual([7, 7, 7])
    expect((await c.store.patients.get(p.id))?.firstName).toBe('Annina')
  })

  it('S6 restore across accounts: resolveRestore with another account refused, nothing pushed', async () => {
    const { cloud, passphrase, a } = await setup()
    const bk = json(await a.store.backup.exportAll())
    await a.store.backup.importAll(bk, { passphrase })
    const before = cloud.records.size
    await expect(a.engine.resolveRestore(cloud.remote('user-2'), 'backup')).rejects.toThrow()
    await expect(a.engine.resolveRestore(cloud.remote('user-2'), 'cloud')).rejects.toThrow()
    expect(cloud.records.size).toBe(before)
    expect(await a.store.backup.isEmpty()).toBe(false)
  })

  it('S7 backup from older app (rows without ver/anc/verAt): restore "backup", other device ok', async () => {
    const { cloud, passphrase, a, photo, doc } = await setup()
    for (const t of ['patients', 'photos', 'docs'])
      await a.store.db.table(t).toCollection().modify((r: Record<string, unknown>) => {
        delete r.ver
        delete r.anc
        delete r.verAt
      })
    const bk = json(await a.store.backup.exportAll())
    advance(1000)
    await a.store.docs.remove(doc.id)
    await sync(a, cloud)
    advance(1000)
    await a.store.backup.importAll(bk, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    advance(GRACE + 1000)
    await sync(a, cloud)
    advance(GRACE + 1000)
    await sync(a, cloud)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([1])
    expect(await bytes(await c.store.photos.image(photo.id))).toEqual([9, 9])
    expect(await c.store.conflicts.count()).toBe(0)
  })

  it('S8 restore "cloud" requested while a sync is uploading blobs', async () => {
    const { cloud, passphrase, a, p } = await setup()
    const bk = json(await a.store.backup.exportAll())
    advance(1000)
    const ph2 = await a.store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-15', image: img(4, 4), thumb: img(3) })
    const r = cloud.remote()
    const put = r.putBlob.bind(r)
    let once = true
    let imported: Promise<void> | undefined
    r.putBlob = async (path, b) => {
      if (once) {
        once = false
        imported = a.store.backup.importAll(bk, { passphrase })
        await imported
      }
      return put(path, b)
    }
    await a.engine.sync(r).catch(() => undefined)
    await imported
    await a.engine.resolveRestore(cloud.remote(), 'cloud')
    // ph2 either reached the cloud or is in a snapshot
    const inCloud = cloud.records.get(`photos:${ph2.id}`)
    const snaps = await a.store.backup.snapshots()
    const inSnap = (await a.store.db.recoveryRows.toArray()).some((x) => x.tbl === 'photos' && (x.row as { id: string }).id === ph2.id)
    expect(!!inCloud || inSnap).toBe(true)
    expect(snaps.length).toBeGreaterThan(0)
    if (inCloud) {
      const c = await device(cloud, passphrase)
      expect((await sync(c, cloud)).deferred).toBe(0)
      expect(await bytes(await c.store.photos.image(ph2.id))).toEqual([4, 4])
    }
  })
})
