// @vitest-environment node
/**
 * P2: paziente cancellato su un telefono mentre un altro, senza saperlo, gli aggiunge o
 * modifica dati clinici. Dati inventati, cloud in memoria.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `p2-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 2) {
  for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud)
}
afterEach(() => vi.restoreAllMocks())
const VISIT = { date: '2026-12-19', studioId: 's', treatmentTypeId: 't' }

async function setup(count = 2) {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const old = await store.visits.save({ ...VISIT, patientId: p.id, notes: 'seduta vecchia' } as never)
  await a.engine.link(cloud.remote())
  const others: Dev[] = []
  for (let i = 1; i < count; i++) {
    const d = await device(cloud, passphrase)
    await sync(d, cloud)
    others.push(d)
  }
  return { cloud, a, others, p, old }
}
const liveConflictsInCloud = (cloud: FakeCloud) => [...cloud.records.values()].filter((r) => r.tbl === 'conflicts' && !r.deleted)

describe('P2: paziente cancellato con dati nuovi altrove', () => {
  it('una seduta nuova non vista da chi cancella: il paziente torna ovunque con un solo conflitto da confermare', async () => {
    const { cloud, a, others: [b], p, old } = await setup()
    await a.store.patients.remove(p.id)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova: sanguinamento al 16' } as never)
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeTruthy()
      // La seduta nuova c'è; quella vecchia (conosciuta e cancellata) no.
      expect((await d.store.visits.byPatient(p.id)).map((v) => v.notes)).toEqual(['nuova: sanguinamento al 16'])
      expect(await d.store.visits.get(old.id)).toBeUndefined()
      const cs = await d.store.conflicts.list()
      expect(cs.map((c) => [c.tbl, c.kind])).toEqual([['patients', 'deleted-elsewhere']])
    }
    expect(liveConflictsInCloud(cloud)).toHaveLength(1)
  })

  it('confermata la cancellazione, il paziente sparisce ovunque e non torna più (niente cicli), con i suoi conflitti', async () => {
    const { cloud, a, others: [b], p } = await setup()
    await a.store.patients.remove(p.id)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova' } as never)
    await syncAll(cloud, [a, b])
    const [c] = await a.store.conflicts.list()
    await a.store.conflicts.resolve(c.id, 'apply-lost')
    await syncAll(cloud, [a, b], 3)
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeUndefined()
      expect(await d.store.visits.byPatient(p.id)).toEqual([])
      expect(await d.store.conflicts.count()).toBe(0)
      expect(await d.store.conflicts.list({ includeResolved: true })).toEqual([])
    }
    expect(liveConflictsInCloud(cloud)).toHaveLength(0)
    expect([...cloud.records.values()].filter((r) => !r.deleted && r.tbl !== 'conflicts' && r.tbl !== 'studios').map((r) => r.tbl)).toEqual([])
  })

  it('"tieni" il paziente: resta ovunque e il conflitto non ricompare', async () => {
    const { cloud, a, others: [b], p } = await setup()
    await a.store.patients.remove(p.id)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova' } as never)
    await syncAll(cloud, [a, b])
    const [c] = await b.store.conflicts.list()
    await b.store.conflicts.resolve(c.id, 'keep-current')
    await syncAll(cloud, [a, b], 3)
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeTruthy()
      expect(await d.store.conflicts.count()).toBe(0)
    }
  })

  it('una seduta conosciuta ma modificata dopo, offline: il paziente torna e la modifica non si perde', async () => {
    const { cloud, a, others: [b], p, old } = await setup()
    await a.store.patients.remove(p.id)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(old.id))!, notes: 'vecchia, corretta dopo' } as never)
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeTruthy()
      expect((await d.store.visits.get(old.id))?.notes).toBe('vecchia, corretta dopo')
    }
  })

  it('nessun dato nuovo: la cancellazione vale ovunque, senza conflitti', async () => {
    const { cloud, a, others: [b], p, old } = await setup()
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeUndefined()
      expect(await d.store.visits.get(old.id)).toBeUndefined()
      expect(await d.store.conflicts.count()).toBe(0)
    }
  })

  it('tre telefoni che vedono la stessa seduta nuova: una sola versione del paziente e un solo conflitto', async () => {
    const { cloud, a, others: [b, c], p } = await setup(3)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova da B' } as never)
    await sync(b, cloud)
    await sync(c, cloud) // C ha la seduta nuova; A no.
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, c, b], 3)
    for (const d of [a, b, c]) {
      expect(await d.store.patients.get(p.id)).toBeTruthy()
      expect((await d.store.visits.byPatient(p.id)).map((v) => v.notes)).toEqual(['nuova da B'])
      const cs = await d.store.conflicts.list()
      expect(cs.map((x) => [x.tbl, x.kind])).toEqual([['patients', 'deleted-elsewhere']])
    }
    expect(liveConflictsInCloud(cloud)).toHaveLength(1)
  })

  it('lapide senza elenco (app vecchia o ripristino da backup): si cancella come prima', async () => {
    const { cloud, a, others: [b], p } = await setup()
    await a.store.patients.remove(p.id)
    const e = (await a.store.db.outbox.get(['patients', p.id]))!
    delete e.children
    await a.store.db.outbox.put(e)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova' } as never)
    await syncAll(cloud, [a, b])
    expect(await b.store.patients.get(p.id)).toBeUndefined()
  })
})
