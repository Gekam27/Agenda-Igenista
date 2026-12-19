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

describe('review1 A', () => {
  it('S1 three devices: delete patient vs new visit (B) vs offline edit of known visit (C): nothing lost, converge, one conflict', async () => {
    const { cloud, a, others: [b, c], p, v1 } = await setup()
    await tick()
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova B' } as never)
    await tick()
    await a.store.patients.remove(p.id)
    await tick()
    await c.store.visits.save({ ...(await c.store.visits.get(v1.id))!, notes: 'seduta 1 corretta da C' } as never)
    await sync(a, cloud)
    await sync(c, cloud)
    await sync(b, cloud)
    await syncAll(cloud, [a, b, c])
    const sa = await state(a.store), sb = await state(b.store), sc = await state(c.store)
    expect(sb).toEqual(sa)
    expect(sc).toEqual(sa)
    expect(sa.pats).toEqual(['Lia:'])
    expect(sa.vis).toContain('nuova B')
    // C's correction must not be silently lost: either current or kept in a conflict
    const all = JSON.stringify(await Promise.all((await a.store.conflicts.list()).map((x) => x.lost)))
    expect(sa.vis.includes('seduta 1 corretta da C') || all.includes('seduta 1 corretta da C')).toBe(true)
    expect(sa.conf.filter((k) => k === 'patients:deleted-elsewhere')).toHaveLength(1)
  })

  it('S2 push interrupted between child tombstones and patient tombstone; B then adds a visit: converge, nothing lost', async () => {
    const { cloud, a, others: [b], p } = await setup(2)
    await a.store.patients.remove(p.id)
    let calls = 0
    const r = cloud.remote()
    const orig = r.push
    r.push = async (recs) => { if (recs.some((x) => x.tbl === 'patients') && calls++ === 0) throw new Error('rete caduta'); return orig(recs) }
    await expect(a.engine.sync(r)).rejects.toThrow('rete caduta')
    await sync(b, cloud)
    await tick()
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova B dopo' } as never)
    await syncAll(cloud, [a, b])
    const sa = await state(a.store), sb = await state(b.store)
    expect(sb).toEqual(sa)
    expect(sa.vis).toContain('nuova B dopo')
  })

  it('S3 pull interrupted after a few records then resumed: converge without duplicate conflicts', async () => {
    const { cloud, a, others: [b], p, v1 } = await setup(2)
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v1.id))!, notes: 'A' } as never)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v1.id))!, notes: 'B' } as never)
    for (let i = 0; i < 5; i++) await a.store.patients.save({ firstName: `P${i}`, lastName: 'X', studioIds: [] })
    await sync(a, cloud)
    const r = cloud.remote()
    const orig = r.getBlob
    let pulls = 0
    const op = r.pull
    r.pull = async (after, limit) => { if (pulls++ === 1) throw new Error('rete caduta'); return op(after, Math.min(limit, 3)) }
    void orig
    await b.engine.sync(r).catch(() => undefined)
    await syncAll(cloud, [a, b])
    const sa = await state(a.store), sb = await state(b.store)
    expect(sb).toEqual(sa)
    expect(sa.conf).toEqual(['visits:edit'])
    expect(liveConf(cloud)).toHaveLength(1)
    void p
  })

  it('S4 conflict resolved (apply-lost) on A while C edits the same visit offline: no loss, converge', async () => {
    const { cloud, a, others: [b, c], v1 } = await setup()
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v1.id))!, notes: 'A' } as never)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v1.id))!, notes: 'B' } as never)
    await syncAll(cloud, [a, b, c], 2)
    const [cf] = await a.store.conflicts.list()
    expect(cf).toBeTruthy()
    await tick()
    await c.store.visits.save({ ...(await c.store.visits.get(v1.id))!, notes: 'C offline' } as never)
    await tick()
    await a.store.conflicts.resolve(cf.id, 'apply-lost')
    await sync(a, cloud)
    await syncAll(cloud, [c, a, b])
    const sa = await state(a.store), sb = await state(b.store), sc = await state(c.store)
    expect(sb).toEqual(sa)
    expect(sc).toEqual(sa)
    const lost = JSON.stringify(await Promise.all((await a.store.conflicts.list()).map((x) => x.lost)))
    expect(sa.vis.includes('C offline') || lost.includes('C offline')).toBe(true)
  })

  it('S5 resurrection on B + later offline edit of the patient on C: no spurious "edit" conflict of an unchanged version', async () => {
    const { cloud, a, others: [b, c], p } = await setup()
    await tick()
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova B' } as never)
    await tick()
    await a.store.patients.remove(p.id)
    await tick()
    await c.store.patients.save({ ...(await c.store.patients.get(p.id))!, phone: '000 333' })
    await sync(a, cloud)
    await sync(b, cloud) // B pushes visit, pulls tombstone -> resurrects
    await sync(c, cloud)
    await syncAll(cloud, [a, b, c])
    const sa = await state(a.store), sb = await state(b.store), sc = await state(c.store)
    expect(sb).toEqual(sa)
    expect(sc).toEqual(sa)
    expect(sa.pats).toEqual(['Lia:000 333'])
    expect(sa.vis).toContain('nuova B')
    const ed = (await a.store.conflicts.list()).find((x) => x.kind === 'edit')
    console.log('S5 edit conflict lost =', JSON.stringify(ed?.lost))
    expect(sa.conf).toEqual(['patients:deleted-elsewhere'])
  })

  it('S6 confirmed deletion on A while long-offline C resolves (keep-current) a conflict of that patient: no live trace left in the cloud', async () => {
    const { cloud, a, others: [b, c], p, v1 } = await setup()
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v1.id))!, notes: 'A' } as never)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v1.id))!, notes: 'B' } as never)
    await syncAll(cloud, [a, b, c], 2)
    const [cf] = await c.store.conflicts.list()
    await tick()
    await a.store.patients.remove(p.id)
    await sync(a, cloud)
    await tick()
    await c.store.conflicts.resolve(cf.id, 'keep-current') // offline, after the deletion
    await syncAll(cloud, [c, a, b])
    for (const [nm, d] of [['a', a], ['b', b], ['c', c]] as const) console.log('S6', nm, JSON.stringify(await state(d.store)))
    for (const d of [a, b, c]) expect((await state(d.store)).pats).toEqual([])
    expect(liveConf(cloud)).toHaveLength(0)
  })

  it('S7 equal timestamps: delete patient on A and edit on B at the same ms: converge, B edit not lost', async () => {
    const { cloud, a, others: [b], p } = await setup(2)
    const T = Date.now() + 10_000
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(T))
    await a.store.patients.remove(p.id)
    vi.setSystemTime(new Date(T))
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, phone: '999' })
    vi.useRealTimers()
    await syncAll(cloud, [a, b])
    const sa = await state(a.store), sb = await state(b.store)
    expect(sb).toEqual(sa)
    const lost = JSON.stringify(await Promise.all((await a.store.conflicts.list()).map((x) => x.lost)))
    expect(sa.pats.includes('Lia:999') || lost.includes('999')).toBe(true)
  })
})
