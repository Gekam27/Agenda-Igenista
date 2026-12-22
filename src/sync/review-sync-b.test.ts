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
const lostText = async (s: AgendaStore) => JSON.stringify(await Promise.all((await s.conflicts.list()).map((x) => x.lost)))

describe('review1 B', () => {
  it('S8 unlink, offline edit, relink: parallel edit preserved, converge', async () => {
    const { cloud, a, others: [b], v1 } = await setup(2)
    await b.engine.unlink()
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v1.id))!, notes: 'A mentre B scollegato' } as never)
    await sync(a, cloud)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v1.id))!, notes: 'B scollegato' } as never)
    expect(await b.engine.link(cloud.remote())).toBe('joined')
    await syncAll(cloud, [a, b])
    const sa = await state(a.store), sb = await state(b.store)
    expect(sb).toEqual(sa)
    const all = sa.vis.join('|') + (await lostText(a.store))
    expect(all).toContain('A mentre B scollegato')
    expect(all).toContain('B scollegato')
    expect(sa.conf).toEqual(['visits:edit'])
  })

  it('S9 clock skew: B 2h behind adds a visit after A deleted the patient: visit survives, converge', async () => {
    const { cloud, a, others: [b, c], p, v1 } = await setup()
    await a.store.patients.remove(p.id)
    await sync(a, cloud)
    const real = Date.now
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() - 2 * 3600_000)
    const RD = globalThis.Date
    class Skew extends RD { constructor(...args: unknown[]) { if (args.length) super(...(args as [])); else super(real() - 2 * 3600_000) } }
    vi.stubGlobal('Date', Skew)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova B orologio indietro' } as never)
    await b.store.visits.save({ ...(await b.store.visits.get(v1.id))!, notes: 'seduta 1 corretta B' } as never)
    vi.unstubAllGlobals()
    spy.mockRestore()
    await syncAll(cloud, [b, a, c])
    const sa = await state(a.store), sb = await state(b.store), sc = await state(c.store)
    expect(sb).toEqual(sa)
    expect(sc).toEqual(sa)
    expect(sa.vis).toContain('nuova B orologio indietro')
    expect(sa.vis.join() + (await lostText(a.store))).toContain('seduta 1 corretta B')
  })

  it('S10 a visit added to the patient while the sync is applying its deletion is not lost', async () => {
    const { cloud, a, others: [b], p } = await setup(2)
    await a.store.patients.remove(p.id)
    await sync(a, cloud)
    const r = cloud.remote()
    const op = r.pull
    let done = false
    r.pull = async (after, limit) => {
      const out = await op(after, limit)
      if (!done) { done = true; await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'scritta durante la sync' } as never) }
      return out
    }
    await b.engine.sync(r)
    await syncAll(cloud, [a, b])
    const sa = await state(a.store), sb = await state(b.store)
    expect(sb).toEqual(sa)
    expect(sa.vis).toContain('scritta durante la sync')
  })

  it('S11 deletion on A vs apply-lost of a visit conflict on offline B: restored version survives, converge', async () => {
    const { cloud, a, others: [b, c], p, v1 } = await setup()
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v1.id))!, notes: 'A' } as never)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v1.id))!, notes: 'B' } as never)
    await syncAll(cloud, [a, b, c], 2)
    const [cf] = await b.store.conflicts.list()
    await tick()
    await a.store.patients.remove(p.id)
    await sync(a, cloud)
    await tick()
    await b.store.conflicts.resolve(cf.id, 'apply-lost')
    const restored = (await b.store.visits.get(v1.id)) as { notes?: string }
    await syncAll(cloud, [b, a, c])
    const sa = await state(a.store), sb = await state(b.store), sc = await state(c.store)
    expect(sb).toEqual(sa)
    expect(sc).toEqual(sa)
    expect(sa.vis).toContain(restored.notes)
  })

  it('S12 both devices delete the same patient offline: deleted everywhere, no conflicts', async () => {
    const { cloud, a, others: [b, c], p } = await setup()
    await a.store.patients.remove(p.id)
    await tick()
    await b.store.patients.remove(p.id)
    await syncAll(cloud, [a, b, c])
    for (const d of [a, b, c]) expect(await state(d.store)).toEqual({ pats: [], vis: [], conf: [] })
    expect(liveConf(cloud)).toHaveLength(0)
  })

  it('S13 interrupted push after the conflict row was pushed but before outbox cleanup: no duplicate conflict', async () => {
    const { cloud, a, others: [b, c], v1 } = await setup()
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v1.id))!, notes: 'A' } as never)
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v1.id))!, notes: 'B' } as never)
    await sync(a, cloud)
    const r = cloud.remote()
    const op = r.push
    let k = 0
    r.push = async (recs) => { await op(recs); if (recs.some((x) => x.tbl === 'conflicts') && k++ === 0) throw new Error('risposta persa') }
    await b.engine.sync(r).catch(() => undefined)
    await syncAll(cloud, [a, b, c])
    for (const d of [a, b, c]) expect((await state(d.store)).conf).toEqual(['visits:edit'])
    expect(liveConf(cloud)).toHaveLength(1)
  })
})
