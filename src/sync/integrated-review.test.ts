// @vitest-environment node
/** Difetti trovati dalla revisione dell'app integrata (24/12/2026): due dispositivi, cloud finto, dati inventati. */
import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { openChairPersistence } from '../domain/chair/persistence'
import { activeSegments } from '../domain/chair/session'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

const PASS = 'frase segreta di prova'
let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function all(cloud: FakeCloud, devs: Dev[]) {
  for (let i = 0; i < 3; i++) for (const d of devs) await d.engine.sync(cloud.remote())
}
async function join(cloud: FakeCloud): Promise<Dev> {
  const store = createDexieStore({ dbName: `integrata-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(PASS)
  await engine.sync(cloud.remote())
  return { store, engine }
}
async function setup() {
  const cloud = new FakeCloud()
  const { store } = await freshStore()
  const st = await store.studios.save({ name: 'Uno', color: 's1', weekdays: [] })
  const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: 'x' })
  const p = await store.patients.save({ firstName: 'Zeno', lastName: 'Prova', studioIds: [st.id] })
  await store.appointments.save({ patientId: p.id, studioId: st.id, treatmentTypeId: t.id, date: '2026-12-10', time: '09:00', durationMin: 40, status: 'fatto' })
  const v = await store.visits.save({ patientId: p.id, date: '2026-12-10', notes: 'prima' })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.link(cloud.remote())
  await engine.sync(cloud.remote())
  const a: Dev = { store, engine }
  return { cloud, a, b: await join(cloud), p, v }
}
const backup = async (d: Dev) => JSON.parse(JSON.stringify(await d.store.backup.exportAll()))

it('paziente eliminato dopo un ripristino e ripristino annullato: sparisce anche dal cloud e dagli altri, i compensi restano', async () => {
  const { cloud, a, b, p } = await setup()
  await a.store.backup.importAll(await backup(a), { passphrase: PASS })
  await a.store.patients.remove(p.id)
  await a.store.backup.undoRestore((await a.store.backup.snapshots())[0].id)
  await a.store.vault.unlock(PASS)
  await all(cloud, [a, b])
  for (const d of [a, b]) {
    expect(await d.store.patients.get(p.id)).toBeUndefined()
    expect(await d.store.db.visits.count()).toBe(0)
    expect(await d.store.db.worked.count()).toBe(1)
    expect(await d.store.conflicts.list()).toEqual([])
  }
  expect(cloud.records.get(`patients:${p.id}`)!.deleted).toBe(true)
})

it('"vince il backup" non cancella dal cloud le tabelle di un’app più nuova, e le riscarica dopo l’aggiornamento', async () => {
  const { cloud, a } = await setup()
  await cloud.remote().push([{ tbl: 'futuro', id: 'f1', updatedAt: '2026-12-11T10:00:00.000Z', deleted: false, payload: 'x' }])
  await a.store.backup.importAll(await backup(a), { passphrase: PASS })
  await a.engine.resolveRestore(cloud.remote(), 'backup')
  await all(cloud, [a])
  expect(cloud.records.get('futuro:f1')!.deleted).toBe(false)
  expect((await a.engine.getMeta())!.skipped).toEqual({ tables: ['futuro'], fromRev: cloud.records.get('futuro:f1')!.rev })
})

it('aggiornando dalla v8, le lapidi accodate per `worked` senza conoscerla non partono e la tabella si riscarica', async () => {
  const { cloud, a, b, p } = await setup()
  await a.store.patients.remove(p.id)
  await all(cloud, [a, b])
  const [row] = await b.store.db.worked.toArray()

  // Lo stesso telefono B, ancora alla v8, dopo un "vince il backup".
  const name = `integrata-v8-${Date.now()}`
  const old = new Dexie(name)
  const tables = b.store.db.tables.filter((x) => x.name !== 'worked')
  old.version(8).stores(Object.fromEntries(tables.map((x) => [x.name, [x.schema.primKey, ...x.schema.indexes].map((i) => i.src).join(', ')])))
  await old.open()
  for (const x of tables) await old.table(x.name).bulkPut(await x.toArray())
  await old.table('outbox').put({ tbl: 'worked', id: row.id, at: '2030-01-01T00:00:00.000Z' })
  old.close()

  const store = createDexieStore({ dbName: name, fastKdfForTests: true })
  await store.vault.unlock(PASS)
  const c: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  await all(cloud, [c, a])
  expect(cloud.records.get(`worked:${row.id}`)!.deleted).toBe(false)
  for (const d of [a, c]) expect(await d.store.db.worked.count()).toBe(1)
})

it('visita eliminata qui e tornata per una modifica fatta altrove: In poltrona accetta gli appunti', async () => {
  const { cloud, a, b, p, v } = await setup()
  const cp = await openChairPersistence(a.store)
  await a.store.visits.remove(v.id)
  await new Promise((r) => setTimeout(r, 5))
  await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'dopo' })
  await all(cloud, [a, b])
  expect(await a.store.visits.get(v.id)).toBeTruthy()
  await cp.manager.start(v.id, p.id)
  await cp.manager.segments.add({ visitId: v.id, patientId: p.id }, { text: 'uno', source: 'tastiera' })
  expect(activeSegments((await cp.manager.get(v.id))!).map((s) => s.text)).toEqual(['uno'])
  expect(await a.store.db.chairSessions.count()).toBe(1)
})
