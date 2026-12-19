// @vitest-environment node
/**
 * P3: percorsi immutabili per versione dei file, doppia scrittura del percorso vecchio,
 * pulizia con attesa. Dati inventati, cloud in memoria.
 */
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
  const store = createDexieStore({ dbName: `rv4-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = engineFor(store)
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const pdf = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'application/pdf' })
const bytes = async (b: Blob | undefined) => (b ? [...new Uint8Array(await b.arrayBuffer())] : undefined)
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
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
  const doc = await store.docs.save({ title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(1), fileName: 'v1.pdf' })
  await a.engine.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await sync(b, cloud)
  return { cloud, passphrase, a, b, doc }
}
const filesOf = (cloud: FakeCloud, id: string) => [...cloud.blobs.keys()].filter((k) => k.includes(id)).sort()
const save = (d: Dev, id: string, title: string, file?: Blob) =>
  d.store.docs.save({ id, title, category: 'altro' as never, date: '2026-12-14', ...(file ? { file, fileName: 'x.pdf' } : {}) })

describe('P3 casi limite (revisione indipendente)', () => {
  it('D1 TOCTOU: record deleted, another device revives it between list and remove -> cloud loses all files', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    advance(1000)
    await a.store.docs.remove(doc.id)
    await sync(a, cloud)
    advance(GRACE + 1000)
    // B (offline, never saw the deletion) edits the title now: newer than the tombstone, wins.
    await save(b, doc.id, 'Referto rinominato')
    const ra = cloud.remote()
    const rm = ra.removeBlobs.bind(ra)
    let once = true
    ra.removeBlobs = async (ps) => {
      if (once) {
        once = false
        await sync(b, cloud) // B re-uploads image/thumb (versioned + legacy) and pushes the row
      }
      return rm(ps)
    }
    await a.engine.sync(ra)
    expect(once).toBe(false)
    expect(cloud.records.get(`docs:${doc.id}`)?.deleted).toBe(false) // record alive in the cloud
    // Lo storage non ha cancellazioni condizionate: la finestra tra controllo e rimozione non
    // si chiude del tutto. B, che ha inviato quella versione, controlla nei giorni seguenti e
    // ricarica i file mancanti dai suoi byte (healBlobs).
    advance(Math.ceil(GRACE / 7) + 1000)
    await sync(b, cloud)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([1])
  })

  it('D2 stale view: record deferred locally (new, never applied) -> prune deletes every file of a live record', async () => {
    const { cloud, passphrase, a, b } = await setup()
    advance(1000)
    const y = await a.store.docs.save({ title: 'Nuovo', category: 'altro' as never, date: '2026-12-14', file: pdf(5, 5), fileName: 'y.pdf' })
    await sync(a, cloud)
    // B's storage reads fail in a way cloud.ts maps to "not found" (e.g. a 400 from storage).
    const flaky = () => {
      const r = cloud.remote()
      r.getBlob = async () => undefined
      return r
    }
    expect((await b.engine.sync(flaky())).deferred).toBe(1)
    advance(GRACE + 1000)
    expect((await b.engine.sync(flaky())).deferred).toBe(1)
    expect(filesOf(cloud, y.id).length).toBeGreaterThan(0)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
  })

  // Limite noto della transizione (c'era già prima di P3): un'app vecchia scrive solo il percorso
  // vecchio; se un telefono con P3 invia un record che poi perde, sovrascrive quel file prima che
  // qualcuno lo metta al sicuro. Si chiude spegnendo LEGACY_BLOB_WRITE e alzando min_protocol (P5)
  // quando tutti i telefoni sono aggiornati. Vedi docs/FILE-IMMUTABILI.md.
  it.fails('D3 dual-write: a losing push of a P3 client clobbers the legacy path, the only copy of an old-client version', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    advance(1000)
    await save(b, doc.id, 'B rinomina offline') // older stamp, keeps file v1
    advance(1000)
    await save(a, doc.id, 'Referto', pdf(3, 3, 3)) // "old client": file v3
    await sync(a, cloud)
    // Old client writes only the legacy path: drop the versioned folder of v3.
    const cur = new Set(filesOf(cloud, doc.id).filter((k) => k.split('/').length === 4))
    const v1 = (await bytes(undefined)) ?? undefined
    void v1
    for (const k of cur) if (cloud.blobTimes.get(k) === new Date(now).toISOString()) cloud.blobs.delete(k)
    await sync(b, cloud) // B uploads v1 to versioned + legacy, push rejected (older)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([3, 3, 3])
  })

  it('D4 cost: a new device that pulls N docs lists storage N times after the grace', async () => {
    const { cloud, passphrase, a } = await setup()
    for (let i = 0; i < 20; i++) await a.store.docs.save({ title: `d${i}`, category: 'altro' as never, date: '2026-12-14', file: pdf(i), fileName: 'd.pdf' })
    await sync(a, cloud)
    const c = await device(cloud, passphrase)
    await sync(c, cloud)
    advance(GRACE + 1000)
    const rc = cloud.remote()
    let lists = 0
    const l = rc.listBlobs.bind(rc)
    rc.listBlobs = async (p) => (lists++, l(p))
    await c.engine.sync(rc)
    expect(lists).toBe(0)
  })

  it('D5 clock skew: a device whose clock is ahead sees a just re-uploaded version as old', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    cloud.now = () => now // l'orologio del server è quello vero
    advance(1000)
    await save(a, doc.id, 'Referto', pdf(2, 2))
    await sync(a, cloud)
    advance(1000)
    await save(b, doc.id, 'Referto rinominato') // B never saw v2: keeps v1, newer stamp, wins
    advance(GRACE) // true time; A's candidate is now old by both clocks
    const ra = cloud.remote()
    const list = ra.listBlobs.bind(ra)
    let once = true
    ra.listBlobs = async (prefix) => {
      if (once) {
        once = false
        vi.setSystemTime(new Date(now)) // B at true time
        await sync(b, cloud)
        vi.setSystemTime(new Date(now + GRACE)) // back to A's clock (ahead by GRACE)
      }
      return list(prefix)
    }
    vi.setSystemTime(new Date(now + GRACE))
    await a.engine.sync(ra)
    vi.setSystemTime(new Date(now))
    for (const k of filesOf(cloud, doc.id)) if (k.split('/').length === 3) cloud.blobs.delete(k) // end of transition
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
  })
})
