// @vitest-environment node
/** Scelta tra due versioni ("Da rivedere"): quello che si sceglie è quello che si vedeva. Dati inventati. */
import { describe, expect, it } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

type Dev = { store: AgendaStore; engine: SyncEngine }
const tick = () => new Promise((r) => setTimeout(r, 3))

/** Due telefoni con un conflitto aperto sulla stessa visita: vale B1, A1 è conservata. */
async function conflicted() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const v = await store.visits.save({ patientId: p.id, date: '2026-12-19', notes: 'base' } as never)
  await a.engine.link(cloud.remote())
  const bs = createDexieStore({ dbName: `choice-${Date.now()}-${Math.random()}`, fastKdfForTests: true })
  const b: Dev = { store: bs, engine: createSyncEngine(bs, { allowTestKdf: true }) }
  await b.engine.adoptRemoteVault(cloud.remote())
  await bs.vault.unlock(passphrase)
  const sync = async (...d: Dev[]) => {
    for (const x of d) await x.engine.sync(cloud.remote())
  }
  await sync(b)
  await tick()
  await a.store.visits.save({ ...(await a.store.visits.get(v.id))!, notes: 'A1' })
  await tick()
  await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B1' })
  await sync(a, b, a, b)
  return { a, b, v, sync }
}

describe('scelta tra due versioni', () => {
  it('l’elenco porta anche la versione attuale', async () => {
    const { a } = await conflicted()
    const [c] = await a.store.conflicts.list()
    expect([c.current?.notes, c.lost?.notes]).toEqual(['B1', 'A1'])
  })

  it('se la versione attuale è cambiata dopo averla mostrata, la scelta si ferma e niente si perde', async () => {
    const { a, b, v, sync } = await conflicted()
    const [shown] = await a.store.conflicts.list()
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B2' })
    await sync(b, a)
    for (const choice of ['apply-lost', 'keep-current'] as const)
      await expect(a.store.conflicts.resolve(shown.id, choice, shown.current!.updatedAt as string)).rejects.toThrow(/cambiata proprio adesso/)
    expect((await a.store.visits.get(v.id))!.notes).toBe('B2')
    const [again] = await a.store.conflicts.list()
    expect([again.current?.notes, again.lost?.notes]).toEqual(['B2', 'A1'])
    await a.store.conflicts.resolve(again.id, 'apply-lost', again.current!.updatedAt as string)
    await sync(a, b, a)
    for (const d of [a, b]) {
      expect((await d.store.visits.get(v.id))!.notes).toBe('A1')
      expect(await d.store.conflicts.count()).toBe(0)
    }
  })

  it('un elemento cancellato intanto non si tratta come presente', async () => {
    const { a, v } = await conflicted()
    const [shown] = await a.store.conflicts.list()
    await a.store.visits.remove(v.id)
    await expect(a.store.conflicts.resolve(shown.id, 'keep-current', shown.current!.updatedAt as string)).rejects.toThrow(/ricontrolla/)
    const [again] = await a.store.conflicts.list()
    expect(again.current).toBeUndefined()
    await a.store.conflicts.resolve(again.id, 'apply-lost', null)
    expect((await a.store.visits.get(v.id))!.notes).toBe('A1')
  })
})
