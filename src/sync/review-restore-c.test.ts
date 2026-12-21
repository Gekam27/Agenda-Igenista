// @vitest-environment node
/** Revisione indipendente area 2 (parte c): conflitti con file, ripristino interrotto, pulizia. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

const GRACE = 60_000
let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
const engineFor = (store: AgendaStore) => createSyncEngine(store, { allowTestKdf: true, blobGraceMs: GRACE })
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `zz2c-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = engineFor(store)
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const pdf = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'application/pdf' })
const bytes = async (b: Blob | undefined) => (b ? [...new Uint8Array(await b.arrayBuffer())] : undefined)
let now = 0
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
  const doc = await store.docs.save({ title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(1), fileName: 'v1.pdf' })
  await a.engine.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await b.engine.sync(cloud.remote())
  return { cloud, passphrase, a, b, doc }
}
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
const json = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
const save = (d: Dev, id: string, title: string, file?: Blob) =>
  d.store.docs.save({ id, title, category: 'altro' as never, date: '2026-12-14', ...(file ? { file, fileName: 'x.pdf' } : {}) })
async function settle(devs: Dev[], cloud: FakeCloud) {
  for (let i = 0; i < 3; i++) {
    for (const d of devs) await sync(d, cloud)
    advance(GRACE + 1000)
  }
}

describe('revisione 2 (c)', () => {
  it('C1 conflict carrying a file, backup with the open conflict, resolved elsewhere, restore "backup"', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    advance(1000)
    await save(a, doc.id, 'A', pdf(2, 2))
    advance(1000)
    await save(b, doc.id, 'B', pdf(3, 3, 3))
    await sync(a, cloud)
    await sync(b, cloud)
    await sync(a, cloud)
    const holder = (await a.store.conflicts.count()) ? a : b
    const other = holder === a ? b : a
    expect(await holder.store.conflicts.count()).toBe(1)
    const bk = json(await holder.store.backup.exportAll())
    await sync(other, cloud)
    const [c0] = await other.store.conflicts.list()
    advance(1000)
    await other.store.conflicts.resolve(c0.id, 'apply-lost')
    await sync(other, cloud)
    const want = await bytes(await other.store.docs.file(doc.id))
    advance(1000)
    await holder.store.backup.importAll(bk, { passphrase })
    await holder.engine.resolveRestore(cloud.remote(), 'backup')
    await settle([holder, other], cloud)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    const got = await bytes(await c.store.docs.file(doc.id))
    expect(got).toEqual(await bytes(await holder.store.docs.file(doc.id)))
    expect(got).toEqual(await bytes(await other.store.docs.file(doc.id)))
    expect(want).toBeDefined()
  })

  it('C2 resolveRestore("backup") interrupted by a failing upload, app restarted, retried', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    const bk = json(await a.store.backup.exportAll())
    advance(1000)
    await save(b, doc.id, 'B', pdf(4, 4))
    await sync(b, cloud)
    await sync(a, cloud)
    advance(1000)
    await a.store.backup.importAll(bk, { passphrase })
    const r = cloud.remote()
    const put = r.putBlob.bind(r)
    let k = 0
    r.putBlob = async (p, x) => {
      if (++k === 2) throw new Error('rete caduta')
      return put(p, x)
    }
    await expect(a.engine.resolveRestore(r, 'backup')).rejects.toThrow()
    const a2: Dev = { store: a.store, engine: engineFor(a.store) } // riavvio
    await settle([a2, b], cloud)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([1])
    expect(await bytes(await b.store.docs.file(doc.id))).toEqual([1])
  })

  it('C3 prune candidate on B (deleted doc) while offline A restores a backup that contains it', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    const bk = json(await a.store.backup.exportAll())
    advance(1000)
    await b.store.docs.remove(doc.id)
    await sync(b, cloud)
    advance(GRACE / 2)
    await a.store.backup.importAll(bk, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    advance(GRACE / 2 + 1000)
    await sync(b, cloud) // B's candidate is due now
    await settle([b, a], cloud)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([1])
  })
})
