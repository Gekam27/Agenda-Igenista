// @vitest-environment node
/**
 * P1, casi limite trovati dalla revisione indipendente (ognuno falliva prima della correzione).
 * Dati inventati, cloud in memoria. Ambiente node: foto e documenti con ripristino.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `rv-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
const VISIT = { patientId: 'p1', date: '2026-12-19', studioId: 's', treatmentTypeId: 't' }
async function setup(count = 2) {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const v = await store.visits.save({ ...VISIT, notes: 'base' } as never)
  await a.engine.link(cloud.remote())
  const others: Dev[] = []
  for (let i = 1; i < count; i++) { const d = await device(cloud, passphrase); await sync(d, cloud); others.push(d) }
  return { cloud, passphrase, a, others, v }
}
const notes = async (d: Dev, id: string) => ((await d.store.visits.get(id)) as { notes?: string } | undefined)?.notes
const lostNotes = async (d: Dev) => (await d.store.conflicts.list()).map((c) => c.lost?.notes).sort()
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 2) { for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud) }
/** emulate a write by an old client (row without ver/anc, outbox without lineage) */
async function stripLineage(d: Dev, tbl: string, id: string) {
  const row = await d.store.db.table(tbl).get(id)
  if (row) { delete row.ver; delete row.anc; await d.store.db.table(tbl).put(row) }
  const ob = await d.store.db.outbox.get([tbl, id])
  if (ob) { delete ob.ver; delete ob.anc; await d.store.db.outbox.put(ob) }
}
const img = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' })

describe('P1 casi limite', () => {
  it('D1a old-client (no ver) newer edit wins: parallel local edit silently lost', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await a.store.visits.save({ ...v, notes: 'A: important' } as never)
    await sync(a, cloud)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B old client' } as never) // B did not see A
    await stripLineage(b, 'visits', v.id)
    await syncAll(cloud, [b, a])
    expect(await notes(a, v.id)).toBe('B old client')
    expect([...(await lostNotes(a)), ...(await lostNotes(b))]).toContain('A: important')
  })

  it('D1b edit pending from before the upgrade (no ver) loses to a newer edit: silently lost', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await a.store.visits.save({ ...v, notes: 'A offline pre-upgrade' } as never)
    await stripLineage(a, 'visits', v.id)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B newer' } as never)
    await syncAll(cloud, [b, a])
    expect(await notes(a, v.id)).toBe('B newer')
    expect([...(await lostNotes(a)), ...(await lostNotes(b))]).toContain('A offline pre-upgrade')
  })

  it('D1c old-client tombstone (empty payload) wins over a parallel edit: edit silently lost', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await a.store.visits.save({ ...v, notes: 'A edit' } as never)
    await sync(a, cloud)
    await tick()
    await b.store.visits.remove(v.id)
    await stripLineage(b, 'visits', v.id)
    await syncAll(cloud, [b, a])
    expect(await a.store.visits.get(v.id)).toBeUndefined()
    expect([...(await lostNotes(a)), ...(await lostNotes(b))]).toContain('A edit')
  })

  it('D2 apply-lost of an edit lost to a delete spawns a new deleted-here conflict on the deleting device', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await b.store.visits.save({ ...v, notes: 'B: nota importante' } as never)
    await tick()
    await a.store.visits.remove(v.id)
    await syncAll(cloud, [a, b])
    const [c] = await b.store.conflicts.list()
    await b.store.conflicts.resolve(c.id, 'apply-lost')
    await syncAll(cloud, [a, b])
    expect(await notes(a, v.id)).toBe('B: nota importante')
    const open = await a.store.conflicts.list()
    // Nessun nuovo conflitto "cancellato qui": la versione ripristinata discende anche dalla lapide.
    expect(open.map((x) => x.kind)).toEqual([])
  })

  it('D3 same delete-vs-edit event yields two conflicts (deleted-elsewhere + deleted-here, kind in id)', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await a.store.visits.remove(v.id)
    await sync(a, cloud)
    await tick()
    // B edits while its sync is between push and pull (normal concurrency with autosave)
    const remote = cloud.remote()
    const pull = remote.pull.bind(remote)
    let once = true
    remote.pull = async (c, l) => {
      if (once) { once = false; await b.store.visits.save({ ...v, notes: 'B during sync' } as never); await tick() }
      return pull(c, l)
    }
    await b.engine.sync(remote)
    await syncAll(cloud, [a, b])
    expect(await notes(a, v.id)).toBe('B during sync')
    expect((await a.store.conflicts.list()).map((x) => x.kind)).toHaveLength(1)
  })

  it('D4 resolution made offline is reverted by a later re-detection on a third device (resolved conflict reappears)', async () => {
    const { cloud, a, others: [b, c], v } = await setup(3)
    await b.store.visits.save({ ...v, notes: 'B1' } as never)
    await sync(b, cloud)
    await sync(c, cloud) // C holds B1
    await tick()
    await a.store.visits.save({ ...v, notes: 'A1' } as never) // A never saw B1
    await sync(a, cloud)
    await sync(b, cloud) // B detects X(B1)
    const [x] = await b.store.conflicts.list()
    expect(x.lost?.notes).toBe('B1')
    await b.store.conflicts.resolve(x.id, 'keep-current') // offline
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v.id))!, notes: 'A2' } as never)
    await sync(a, cloud)
    await sync(b, cloud) // B pushes its resolution (rev after A2)
    await sync(c, cloud) // C (stale, holds B1): A2 first -> re-detects X with at=A2.updatedAt > resolution; resolved row then loses to pending open
    await syncAll(cloud, [a, b, c])
    for (const d of [a, b, c]) expect(await d.store.conflicts.count()).toBe(0)
  })

  it('D5 more than 32 autosaves on one device produce a false conflict on a stale device', async () => {
    const { cloud, a, others: [b], v } = await setup()
    let cur = v
    for (let i = 0; i < 33; i++) cur = await a.store.visits.save({ ...cur, notes: `dictation ${i}` } as never)
    await sync(a, cloud)
    await sync(b, cloud)
    expect(await notes(b, v.id)).toBe('dictation 32')
    expect(await b.store.conflicts.count()).toBe(0)
  })

  it('D6 photo caption edit lost to a remote delete: conflict cannot be applied and image is gone', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
    const p = await store.patients.save({ firstName: 'Fittizio', lastName: 'Prova', studioIds: [] })
    const ph = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(7, 7), thumb: img(3) })
    await a.engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    await sync(b, cloud)
    await b.store.photos.update({ ...(await b.store.photos.get(ph.id))!, caption: 'B: lesione da monitorare' } as never)
    await tick()
    await a.store.photos.remove(ph.id)
    await syncAll(cloud, [a, b])
    const [c] = await b.store.conflicts.list()
    expect(c?.kind).toBe('edit')
    expect(c?.lost?.caption).toBe('B: lesione da monitorare')
    await expect(b.store.conflicts.resolve(c.id, 'apply-lost')).resolves.toBeUndefined()
  })

  it('D7 two devices resolve the same conflict differently: keep-current choice silently overridden', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await a.store.visits.save({ ...v, notes: 'A' } as never)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B' } as never)
    await syncAll(cloud, [a, b])
    const [ca] = await a.store.conflicts.list()
    await a.store.conflicts.resolve(ca.id, 'keep-current')
    await b.store.conflicts.resolve(ca.id, 'apply-lost')
    await syncAll(cloud, [a, b])
    const r = (await a.store.conflicts.list({ includeResolved: true }))[0]?.resolution
    // final record and recorded resolution should agree
    expect({ r, n: await notes(a, v.id) }).toEqual(r === 'keep-current' ? { r, n: 'B' } : { r, n: 'A' })
  })
})

describe('P1 casi limite: ripristino da backup', () => {
  it('R1 restoring (backup wins) an older backup reopens a conflict already resolved', async () => {
    const { cloud, passphrase, a, others: [b], v } = await setup()
    await a.store.visits.save({ ...v, notes: 'A' } as never)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B' } as never)
    await syncAll(cloud, [a, b])
    const file = await b.store.backup.exportAll()
    const [x] = await b.store.conflicts.list()
    await b.store.conflicts.resolve(x.id, 'keep-current')
    await syncAll(cloud, [a, b])
    expect(await a.store.conflicts.count()).toBe(0)
    await b.store.backup.importAll(file, { passphrase })
    await b.engine.resolveRestore(cloud.remote(), 'backup')
    await syncAll(cloud, [a, b])
    expect(await a.store.conflicts.count()).toBe(0)
  })

  it('R2 restoring (backup wins) an older backup deletes everywhere an open conflict created after it (only copy of lost text)', async () => {
    const { cloud, passphrase, a, others: [b], v } = await setup()
    const file = await b.store.backup.exportAll()
    await a.store.visits.save({ ...v, notes: 'A lost text' } as never)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B' } as never)
    await syncAll(cloud, [a, b])
    expect(await lostNotes(a)).toEqual(['A lost text'])
    await b.store.backup.importAll(file, { passphrase })
    await b.engine.resolveRestore(cloud.remote(), 'backup')
    await syncAll(cloud, [a, b])
    const all = await a.store.conflicts.list({ includeResolved: true })
    expect(all.map((c) => c.lost?.notes)).toContain('A lost text')
  })
})

describe('P1 casi limite: file dei conflitti', () => {
  it('F1 il file conservato nel conflitto sopravvive a backup e ripristino e torna con "applica"', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
    const p = await store.patients.save({ firstName: 'Fittizio', lastName: 'Prova', studioIds: [] })
    const ph = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(7, 7), thumb: img(3) })
    await a.engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    await sync(b, cloud)
    await b.store.photos.update({ ...(await b.store.photos.get(ph.id))!, caption: 'B: da tenere' } as never)
    await tick()
    await a.store.photos.remove(ph.id)
    await syncAll(cloud, [a, b])
    // Il file della versione persa è nel cloud col conflitto (cifrato) e arriva anche ad A.
    const [ca] = await a.store.conflicts.list()
    expect(ca.hasFile).toBe(true)
    const file = await a.store.backup.exportAll()
    await a.store.backup.importAll(file, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'cloud')
    const [c2] = await a.store.conflicts.list()
    await a.store.conflicts.resolve(c2.id, 'apply-lost')
    const bytes = new Uint8Array(await (await a.store.photos.image(ph.id))!.arrayBuffer())
    expect([...bytes]).toEqual([7, 7])
    await syncAll(cloud, [a, b])
    expect((await b.store.photos.get(ph.id))?.caption).toBe('B: da tenere')
    // Risolto: il file del conflitto non resta nel cloud.
    expect([...cloud.blobs.keys()].filter((k) => k.includes('/conflicts/'))).toEqual([])
  })
})

describe('P1 casi limite: documenti', () => {
  it('D8 document file replaced offline loses to a later title edit: new file bytes gone, conflict keeps only metadata', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
    const doc = await store.docs.save({ title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: new Blob([new Uint8Array([1, 1, 1])], { type: 'application/pdf' }), fileName: 'v1.pdf' })
    await a.engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    await sync(b, cloud)
    await b.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: new Blob([new Uint8Array([9, 9, 9, 9])], { type: 'application/pdf' }), fileName: 'v2-firmato.pdf' })
    await sync(b, cloud) // B's new file reaches the cloud
    await tick()
    await a.store.docs.save({ id: doc.id, title: 'Referto rinominato', category: 'altro' as never, date: '2026-12-14' }) // A offline, never saw v2
    await syncAll(cloud, [a, b])
    const [c] = await b.store.conflicts.list()
    expect(c?.lost?.fileName).toBe('v2-firmato.pdf')
    await b.store.conflicts.resolve(c.id, 'apply-lost')
    const bytes = new Uint8Array(await (await b.store.docs.file(doc.id))!.arrayBuffer())
    expect([...bytes]).toEqual([9, 9, 9, 9])
  })
})
