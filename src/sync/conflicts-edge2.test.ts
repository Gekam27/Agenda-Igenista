// @vitest-environment node
/** P1, casi limite trovati dalla seconda revisione indipendente (falliva ognuno prima della correzione). Dati inventati. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `rv2-${Date.now()}-${n++}`, fastKdfForTests: true })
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
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 2) { for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud) }
const pdf = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'application/pdf' })
const img = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' })

describe('P1 casi limite (seconda revisione)', () => {
  it('T1 restore(backup) with a conflict resolved after the backup: restoring device keeps it open forever', async () => {
    const { cloud, passphrase, a, others: [b], v } = await setup()
    await a.store.visits.save({ ...v, notes: 'A' } as never)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B' } as never)
    await syncAll(cloud, [a, b])
    const file = await b.store.backup.exportAll()
    const [x] = await b.store.conflicts.list()
    await a.store.conflicts.resolve(x.id, 'keep-current')
    await syncAll(cloud, [a, b])
    expect(await b.store.conflicts.count()).toBe(0)
    await b.store.backup.importAll(file, { passphrase })
    await b.engine.resolveRestore(cloud.remote(), 'backup')
    await syncAll(cloud, [a, b], 3)
    expect(await a.store.conflicts.count()).toBe(0)
    expect(await b.store.conflicts.count()).toBe(0)
  })

  it('T2 fileless detection (remote-loser side) reaches the other device first: replaced document bytes lost everywhere', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
    const doc = await store.docs.save({ title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(1, 1, 1), fileName: 'v1.pdf' })
    await a.engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    await sync(b, cloud)
    await b.store.docs.save({ id: doc.id, title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: pdf(9, 9, 9, 9), fileName: 'v2-firmato.pdf' })
    await sync(b, cloud) // v2 (new file) in the cloud
    await tick()
    // A renames the doc during its own sync (after its push, before its pull): never saw v2
    const remote = cloud.remote()
    const pull = remote.pull.bind(remote)
    let once = true
    remote.pull = async (c, l) => {
      if (once) { once = false; await a.store.docs.save({ id: doc.id, title: 'Referto rinominato', category: 'altro' as never, date: '2026-12-14' }); await tick() }
      return pull(c, l)
    }
    await a.engine.sync(remote)
    await syncAll(cloud, [b, a])
    const all = [...(await a.store.conflicts.list()), ...(await b.store.conflicts.list())]
    expect(all.map((c) => c.lost?.fileName)).toContain('v2-firmato.pdf')
    // at least one device must still hold the v2 bytes
    expect(all.some((c) => c.hasFile)).toBe(true)
  })

  it('T4 patient deleted: lost clinical text of its visits stays in (synced) conflicts', async () => {
    const { cloud, a, others: [b] } = await setup()
    const p = await a.store.patients.save({ firstName: 'Fittizio', lastName: 'Rossi', studioIds: [] })
    const v = await a.store.visits.save({ ...VISIT, patientId: p.id, notes: 'base' } as never)
    await syncAll(cloud, [a, b])
    await a.store.visits.save({ ...v, notes: 'A clinical' } as never)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B clinical' } as never)
    await syncAll(cloud, [a, b])
    expect(await a.store.conflicts.count()).toBe(1)
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b])
    const left = [...(await a.store.conflicts.list({ includeResolved: true })), ...(await b.store.conflicts.list({ includeResolved: true }))]
    expect(left.map((c) => c.lost?.notes)).toEqual([])
  })

  it('T5 old client photo caption edit (keeps stale ver via {...row,...enc}) loses silently to a parallel newer edit', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
    const p = await store.patients.save({ firstName: 'Fittizio', lastName: 'Prova', studioIds: [] })
    const ph = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(7, 7), thumb: img(3) })
    await a.engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    await sync(b, cloud)
    // B = old client: update keeps row.ver/anc of the previous version
    const before = await b.store.db.photos.get(ph.id)
    await b.store.photos.update({ ...(await b.store.photos.get(ph.id))!, caption: 'B old client caption' } as never)
    const after = (await b.store.db.photos.get(ph.id))!
    // Un'app vecchia ricopia tutta la riga precedente: ver, anc e verAt.
    await b.store.db.photos.put({ ...after, ver: before!.ver, anc: before!.anc, verAt: before!.verAt })
    await tick()
    await a.store.photos.update({ ...(await a.store.photos.get(ph.id))!, caption: 'A newer' } as never)
    await syncAll(cloud, [b, a])
    const all = [...(await a.store.conflicts.list()), ...(await b.store.conflicts.list())]
    expect(all.map((c) => c.lost?.caption)).toContain('B old client caption')
  })
})
