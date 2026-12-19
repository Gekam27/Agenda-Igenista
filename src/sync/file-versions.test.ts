// @vitest-environment node
/**
 * P3: percorsi immutabili per versione dei file, doppia scrittura del percorso vecchio,
 * pulizia con attesa. Dati inventati, cloud in memoria.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { LEGACY_BLOB_WRITE, createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

const GRACE = 60_000
let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
const engineFor = (store: AgendaStore) => createSyncEngine(store, { allowTestKdf: true, blobGraceMs: GRACE })
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `p3-${Date.now()}-${n++}`, fastKdfForTests: true })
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
const versionsOf = (cloud: FakeCloud, id: string) => [...new Set(filesOf(cloud, id).map((k) => k.split('/')).filter((p) => p.length === 4).map((p) => p[2]))]

describe('P3: file con percorsi immutabili', () => {
  it('ogni versione del file ha il suo percorso; in transizione si scrive anche quello vecchio', async () => {
    const { cloud, doc } = await setup()
    expect(versionsOf(cloud, doc.id)).toHaveLength(1)
    expect(filesOf(cloud, doc.id)).toHaveLength(LEGACY_BLOB_WRITE ? 4 : 2)
  })

  it('dopo l’attesa si toglie solo la versione vecchia: quella attuale e il percorso vecchio restano', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    advance(1000)
    await a.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(2, 2), fileName: 'v2.pdf' })
    await sync(a, cloud)
    await sync(b, cloud)
    expect(versionsOf(cloud, doc.id)).toHaveLength(2) // prima dell'attesa non si toglie nulla
    advance(GRACE + 1000)
    await sync(b, cloud)
    expect(versionsOf(cloud, doc.id)).toHaveLength(1)
    expect(filesOf(cloud, doc.id)).toHaveLength(LEGACY_BLOB_WRITE ? 4 : 2)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([2, 2])
  })

  it('record cancellato: dopo l’attesa nel cloud non resta nessun file', async () => {
    const { cloud, a, b, doc } = await setup()
    advance(1000)
    await a.store.docs.remove(doc.id)
    await sync(a, cloud)
    await sync(b, cloud)
    expect(filesOf(cloud, doc.id).length).toBeGreaterThan(0) // non subito
    advance(GRACE + 1000)
    await sync(a, cloud)
    expect(filesOf(cloud, doc.id)).toEqual([])
  })

  it('un telefono rimasto indietro rimanda un record con la versione vecchia del file: non viene tolta', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    advance(1000)
    await a.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(2, 2), fileName: 'v2.pdf' })
    await sync(a, cloud)
    advance(GRACE + 1000)
    // B non ha mai visto v2; offline rinomina il documento (resta il file v1) e vince.
    await b.store.docs.save({ id: doc.id, title: 'Referto rinominato', category: 'altro' as never, date: '2026-12-14' })
    // B invia (ricaricando v1) proprio mentre A fa pulizia, dopo che A ha già scaricato:
    // per A la versione attuale è ancora v2 e v1 è "vecchia".
    const ra = cloud.remote()
    const list = ra.listBlobs.bind(ra)
    let once = true
    ra.listBlobs = async (prefix) => {
      if (once) {
        once = false
        await sync(b, cloud)
      }
      return list(prefix)
    }
    await a.engine.sync(ra)
    expect(once).toBe(false) // la pulizia è davvero partita
    await sync(a, cloud)
    // Senza il percorso vecchio (fine transizione) il file deve esserci lo stesso.
    for (const k of filesOf(cloud, doc.id)) if (k.split('/').length === 3) cloud.blobs.delete(k)
    const c = await device(cloud, passphrase)
    expect((await sync(c, cloud)).deferred).toBe(0)
    expect((await c.store.docs.get(doc.id))?.title).toBe('Referto rinominato')
    expect(await bytes(await c.store.docs.file(doc.id))).toEqual([1])
  })

  it('ripristino di un backup con una versione del file già tolta: il file torna nel cloud', async () => {
    const { cloud, passphrase, a, b, doc } = await setup()
    const backup = JSON.parse(JSON.stringify(await a.store.backup.exportAll()))
    advance(1000)
    await a.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(2, 2), fileName: 'v2.pdf' })
    await sync(a, cloud)
    advance(GRACE + 1000)
    await sync(a, cloud)
    expect(versionsOf(cloud, doc.id)).toHaveLength(1)
    advance(1000)
    await a.store.backup.importAll(backup, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    await sync(b, cloud)
    expect(await bytes(await b.store.docs.file(doc.id))).toEqual([1])
  })

  it('file cambiato durante un giro (vince la versione locale): anche il file della versione remota resta nel conflitto', async () => {
    const { cloud, a, b, doc } = await setup()
    advance(1000)
    await b.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(9, 9, 9), fileName: 'b.pdf' })
    await sync(b, cloud)
    // A sostituisce il file mentre il suo giro è tra invio e ricezione: non ha visto quello di B.
    const ra = cloud.remote()
    const pull = ra.pull.bind(ra)
    let once = true
    ra.pull = async (c, l) => {
      if (once) {
        once = false
        advance(1000)
        await a.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(7), fileName: 'a.pdf' })
      }
      return pull(c, l)
    }
    await a.engine.sync(ra)
    const [c] = await a.store.conflicts.list()
    expect(c.lost?.fileName).toBe('b.pdf')
    expect(c.hasFile).toBe(true)
    await a.store.conflicts.resolve(c.id, 'apply-lost')
    expect(await bytes(await a.store.docs.file(doc.id))).toEqual([9, 9, 9])
  })
})
