// @vitest-environment node
/** P2, casi limite trovati dalla revisione indipendente (falliva ognuno prima della correzione, tranne D3b di controllo). Dati inventati. */
import { describe, expect, it } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `rv3-${Date.now()}-${n++}`, fastKdfForTests: true })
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
const VISIT = { date: '2026-12-19', studioId: 's', treatmentTypeId: 't' }
const APPT = { date: '2026-12-20', time: '10:00', durationMin: 30, studioId: 's', treatmentTypeId: 't', status: 'scheduled' }

async function setup(count = 2) {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const old = await store.visits.save({ ...VISIT, patientId: p.id, notes: 'seduta vecchia' } as never)
  const appt = await store.appointments.save({ ...APPT, patientId: p.id, notes: 'appuntamento' } as never)
  await a.engine.link(cloud.remote())
  const others: Dev[] = []
  for (let i = 1; i < count; i++) {
    const d = await device(cloud, passphrase)
    await sync(d, cloud)
    others.push(d)
  }
  return { cloud, a, others, p, old, appt }
}

describe('P2 casi limite', () => {
  it('D1: A edits a visit offline then deletes the patient; B has nothing new -> no resurrection', async () => {
    const { cloud, a, others: [b], p, old } = await setup()
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(old.id))!, notes: 'corretta prima di cancellare' } as never)
    await tick()
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b], 3)
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeUndefined()
      expect(await d.store.conflicts.count()).toBe(0)
    }
  })

  it('D2: A deletes a visit then the patient before syncing; B has nothing new -> no resurrection', async () => {
    const { cloud, a, others: [b], p, old } = await setup()
    await tick()
    await a.store.visits.remove(old.id)
    await tick()
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b], 3)
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeUndefined()
      expect(await d.store.conflicts.count()).toBe(0)
    }
  })

  it('D3: concurrent appointment edit whose tombstone wins: patient must stay reachable (like visits)', async () => {
    const { cloud, a, others: [b], p, appt } = await setup()
    await tick()
    await b.store.appointments.save({ ...(await b.store.appointments.get(appt.id))!, notes: 'B: allergia lattice' } as never)
    await tick()
    await a.store.appointments.save({ ...(await a.store.appointments.get(appt.id))!, notes: 'A: spostato' } as never)
    await tick()
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b], 3)
    const cs = await b.store.conflicts.list()
    // B's lost appointment edit is kept as a P1 conflict...
    expect(cs.some((c) => c.tbl === 'appointments' && c.kind === 'edit')).toBe(true)
    // ...but its patient must exist for it to be reachable/restorable
    expect(await b.store.patients.get(p.id)).toBeTruthy()
  })

  it('D3b: same with a visit (control)', async () => {
    const { cloud, a, others: [b], p, old } = await setup()
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(old.id))!, notes: 'B: nota' } as never)
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(old.id))!, notes: 'A: nota' } as never)
    await tick()
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b], 3)
    const cs = await b.store.conflicts.list()
    expect(await b.store.patients.get(p.id)).toBeTruthy()
    expect(cs.map((c) => c.tbl).sort()).toEqual(['patients', 'visits'])
  })
})

describe('P2 casi limite: telefono rimasto indietro', () => {
  it('D4: C is merely stale on a known visit (older version): deletion must not be undone', async () => {
    const { cloud, a, others: [b, c], p, old } = await setup(3)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(old.id))!, notes: 'corretta da B' } as never)
    await sync(b, cloud)
    await sync(a, cloud) // A sees B's correction; C is offline
    await tick()
    await a.store.patients.remove(p.id)
    await sync(a, cloud)
    await sync(c, cloud) // C comes back
    await syncAll(cloud, [a, b, c], 2)
    for (const d of [a, b, c]) {
      expect(await d.store.patients.get(p.id)).toBeUndefined()
      expect(await d.store.conflicts.count()).toBe(0)
    }
  })
})

describe('P2 casi limite: cancellazione confermata', () => {
  it('D5: confirmed deletion leaves the lost clinical edit of a child (conflict with lostRow) alive everywhere', async () => {
    const { cloud, a, others: [b], p, old } = await setup()
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(old.id))!, notes: 'B: nota clinica' } as never)
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(old.id))!, notes: 'A: nota' } as never)
    await tick()
    await a.store.patients.remove(p.id)
    await syncAll(cloud, [a, b], 3)
    const pc = (await a.store.conflicts.list()).find((c) => c.tbl === 'patients')!
    await a.store.conflicts.resolve(pc.id, 'apply-lost')
    await syncAll(cloud, [a, b], 3)
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeUndefined()
      const left = await d.store.conflicts.list({ includeResolved: true })
      expect(left).toEqual([])
    }
    expect([...cloud.records.values()].filter((r) => r.tbl === 'conflicts' && !r.deleted)).toHaveLength(0)
  })
})
