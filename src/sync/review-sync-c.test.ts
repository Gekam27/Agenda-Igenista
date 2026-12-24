// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
const eng = (s: AgendaStore) => createSyncEngine(s, { allowTestKdf: true, blobGraceMs: 60_000 })
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `zz1-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = eng(store)
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 3) {
  for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud)
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
const VISIT = { date: '2026-12-19', studioId: 's', treatmentTypeId: 't' }
async function setup(count = 3) {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: eng(store) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const v1 = await store.visits.save({ ...VISIT, patientId: p.id, notes: 'seduta 1' } as never)
  const v2 = await store.visits.save({ ...VISIT, patientId: p.id, notes: 'seduta 2' } as never)
  await a.engine.link(cloud.remote())
  const others: Dev[] = []
  for (let i = 1; i < count; i++) { const d = await device(cloud, passphrase); await sync(d, cloud); others.push(d) }
  return { cloud, passphrase, a, others, p, v1, v2 }
}
async function state(s: AgendaStore) {
  const pats = (await s.patients.list()).map((x) => `${x.firstName}:${x.phone ?? ''}`).sort()
  const vis: string[] = []
  for (const p of await s.patients.list()) for (const v of await s.visits.byPatient(p.id)) vis.push(String((v as { notes?: string }).notes))
  const conf = (await s.conflicts.list()).map((c) => `${c.tbl}:${c.kind}`).sort()
  return { pats, vis: vis.sort(), conf }
}
const liveConf = (c: FakeCloud) => [...c.records.values()].filter((r) => r.tbl === 'conflicts' && !r.deleted)
describe('review1 C', () => {
  it('S6b two devices: patient deleted on A, C later resolves (keep-current) a conflict of it: no resolved conflict of the deleted patient survives anywhere', async () => {
    const { cloud, a, others: [c], p, v1 } = await setup(2)
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v1.id))!, notes: 'A' } as never)
    await tick()
    await c.store.visits.save({ ...(await c.store.visits.get(v1.id))!, notes: 'C' } as never)
    await syncAll(cloud, [a, c], 2)
    const [cf] = await c.store.conflicts.list()
    await tick()
    await a.store.patients.remove(p.id)
    await sync(a, cloud)
    await tick()
    await c.store.conflicts.resolve(cf.id, 'keep-current')
    await syncAll(cloud, [c, a])
    for (const d of [a, c]) expect((await state(d.store)).pats).toEqual([])
    expect(await a.store.conflicts.list({ includeResolved: true } as never)).toHaveLength(0)
    expect(liveConf(cloud)).toHaveLength(0)
  })

  // S14: chi cancella un paziente aveva una modifica della scheda che chi lo fa tornare non ha mai visto. Quella
  // modifica non torna: Mario ha scelto (24/12/2026) che la cancellazione sia subito definitiva, senza copie né nel
  // cloud né sul dispositivo (docs/PAZIENTE-CANCELLATO.md). La perdita però si dice sempre.
  it('S14b il conflitto dice che chi ha cancellato aveva una modifica mai inviata', async () => {
    const { cloud, a, others: [b], p } = await setup(2)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova B' } as never)
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '333 nuovo' })
    await a.store.patients.remove(p.id)
    expect(JSON.stringify(await a.store.db.outbox.toArray())).not.toContain('333 nuovo')
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) {
      const cs = await d.store.conflicts.list()
      expect(cs.map((c) => [c.tbl, c.kind, c.unsentEdit])).toEqual([['patients', 'deleted-elsewhere', true]])
    }
  })

  it('S14c senza modifiche mai inviate il segno non c è', async () => {
    const { cloud, a, others: [b], p } = await setup(2)
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '333' })
    await syncAll(cloud, [a, b])
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova B' } as never)
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b])
    expect((await b.store.conflicts.list()).map((c) => c.unsentEdit)).toEqual([undefined])
    expect((await b.store.patients.get(p.id))!.phone).toBe('333')
  })

  it('S14d lo dice anche se la modifica era stata inviata ma l altro dispositivo non l ha mai ricevuta', async () => {
    const { cloud, a, others: [b], p } = await setup(2)
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '333' })
    await sync(a, cloud)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova B' } as never)
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) expect((await d.store.conflicts.list()).map((c) => [c.kind, c.unsentEdit])).toEqual([['deleted-elsewhere', true]])
  })

  it('S14e chi fa tornare il paziente conosce già quella modifica e ne ha fatta una sua: niente segno', async () => {
    const { cloud, a, others: [b], p } = await setup(2)
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '333' })
    await syncAll(cloud, [a, b])
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, phone: '444' })
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova B' } as never)
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b])
    expect((await b.store.conflicts.list()).filter((c) => c.unsentEdit)).toEqual([])
    expect((await b.store.patients.get(p.id))!.phone).toBe('444')
  })
})
