// @vitest-environment node
/**
 * In poltrona v2, Fase 2: la sincronizzazione non vede MAI le tabelle di lavoro di sedute e bozze (solo locali), anche
 * con conflitti, ripristini, risurrezioni e cancellazioni arrivate da un altro telefono. Viaggia solo la loro copia
 * cifrata (chairNotes, vedi chair-notes.test.ts). Dati inventati, cloud in memoria.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_ONLY_TABLES, SYNC_TABLES, createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { openChairPersistence } from '../domain/chair/persistence'
import { joinedText } from '../domain/chair/session'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `chair-sync-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 2) {
  for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud)
}
afterEach(() => vi.restoreAllMocks())
const VISIT = { date: '2026-12-19', studioId: 's', treatmentTypeId: 't' }
const isWork = (t: string) => (LOCAL_ONLY_TABLES as readonly string[]).includes(t)
const chairInCloud = (cloud: FakeCloud) => [...cloud.records.values()].filter((r) => isWork(r.tbl))
const chairInOutbox = async (s: AgendaStore) => (await s.db.outbox.toArray()).filter((e) => isWork(e.tbl))

async function setup() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const q = await store.patients.save({ firstName: 'Ugo', lastName: 'Prova', studioIds: [] })
  const cp = await openChairPersistence(store)
  for (const pt of [p, q]) {
    await store.visits.save({ ...VISIT, id: `v-${pt.firstName}`, patientId: pt.id, notes: '' } as never)
    const ref = { visitId: `v-${pt.firstName}`, patientId: pt.id }
    await cp.manager.start(ref.visitId, ref.patientId)
    await cp.manager.segments.add(ref, { text: `MARCATORE-SEDUTA ${pt.firstName}`, source: 'tastiera' })
    await cp.manager.segments.add(ref, { text: 'MARCATORE-PERSONALE', source: 'tastiera', visibility: 'personale' })
    await cp.drafts.save(ref, { status: 'bozza', payload: { t: 'MARCATORE-BOZZA' } })
  }
  await a.engine.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await sync(b, cloud)
  return { cloud, passphrase, a, b, p, q, cp }
}

describe('Fase 2: la sincronizzazione non tocca le sedute', () => {
  it('le tabelle solo locali non sono tra quelle sincronizzate (la sync le tocca solo per cancellare la seduta di una visita cancellata altrove)', () => {
    for (const t of LOCAL_ONLY_TABLES) expect(SYNC_TABLES).not.toContain(t)
  })

  it('collegamento, invio di tutto (enqueueAll) e sincronizzazione: le tabelle di lavoro né nel cloud né in coda; il secondo telefono riceve gli appunti dalla copia', async () => {
    const { cloud, a, b } = await setup()
    expect(chairInCloud(cloud)).toEqual([])
    expect(await chairInOutbox(a.store)).toEqual([])
    // Nemmeno dentro i payload (il cloud vede tutto cifrato, ma si controlla anche che non ci sia la riga).
    expect(cloud.records.size).toBeGreaterThan(0)
    expect(await b.store.chairLocal.count()).toEqual({ sessions: 2, drafts: 2 })
    expect(await a.store.chairLocal.count()).toEqual({ sessions: 2, drafts: 2 })
    // Modifiche alle sedute dopo il collegamento: ancora niente in coda.
    const cp = await openChairPersistence(a.store)
    const [s] = await cp.manager.list()
    await cp.manager.segments.add({ visitId: s.visitId, patientId: s.patientId }, { text: 'dopo il collegamento', source: 'tastiera' })
    await a.engine.link(cloud.remote()) // ricollegamento: enqueueAll di nuovo
    await syncAll(cloud, [a, b])
    expect(chairInCloud(cloud)).toEqual([])
    expect(await chairInOutbox(a.store)).toEqual([])
    expect(joinedText((await (await openChairPersistence(b.store)).manager.get(s.visitId))!)).toContain('dopo il collegamento')
  })

  it('un record "chairSessions" nel cloud (scritto da altri) non entra mai nella tabella locale', async () => {
    const { cloud, a } = await setup()
    await cloud.remote().push([{ tbl: 'chairSessions', id: 'v-Lia', updatedAt: new Date(Date.now() + 60_000).toISOString(), deleted: false, payload: 'v1.iniettato' }])
    await cloud.remote().push([{ tbl: 'chairDrafts', id: 'd-iniettata', updatedAt: new Date().toISOString(), deleted: true, payload: '' }])
    const before = await a.store.db.chairSessions.get('v-Lia')
    await sync(a, cloud)
    expect(await a.store.db.chairSessions.get('v-Lia')).toEqual(before)
    expect(await a.store.chairLocal.count()).toEqual({ sessions: 2, drafts: 2 })
  })

  it('paziente cancellato su un altro telefono: la sua seduta sparisce subito e la pulizia la cancella; le altre restano', async () => {
    const { cloud, a, b, p, q, cp } = await setup()
    await b.store.patients.remove(p.id)
    await syncAll(cloud, [b, a])
    expect(await a.store.patients.get(p.id)).toBeUndefined()
    expect(await cp.manager.get(`v-${p.firstName}`)).toBeUndefined()
    // La pulizia (all'apertura o all'elenco) cancella la riga grazie alla lapide della sincronizzazione.
    const cp2 = await openChairPersistence(a.store)
    expect((await cp2.manager.list()).map((s) => s.patientId)).toEqual([q.id])
    expect(await a.store.db.chairSessions.get(`v-${p.firstName}`)).toBeUndefined()
    expect(await a.store.db.chairDrafts.where('patientId').equals(p.id).count()).toBe(0)
    expect(chairInCloud(cloud)).toEqual([])
  })

  it('visita cancellata su un altro telefono: seduta e bozze locali di quella visita cancellate, le altre restano', async () => {
    const { cloud, a, b, p, cp } = await setup()
    const v = await a.store.visits.save({ ...VISIT, patientId: p.id, notes: '' } as never)
    const ref = { visitId: v.id, patientId: p.id }
    await cp.manager.start(ref.visitId, ref.patientId)
    await cp.manager.segments.add(ref, { text: 'seduta della visita', source: 'tastiera' })
    await cp.drafts.save(ref, { status: 'bozza', payload: 1 })
    await syncAll(cloud, [a, b])
    await b.store.visits.remove(v.id)
    await syncAll(cloud, [b, a])
    expect(await a.store.visits.get(v.id)).toBeUndefined()
    expect(await a.store.db.chairSessions.get(v.id)).toBeUndefined()
    expect(await a.store.db.chairDrafts.where('visitId').equals(v.id).count()).toBe(0)
    expect(await a.store.chairLocal.count()).toEqual({ sessions: 2, drafts: 2 })
    // Uno stato tardivo della scheda non la ricrea (seduta sparita dal disco).
    await expect(cp.manager.segments.add(ref, { text: 'tardivo', source: 'tastiera' })).rejects.toMatchObject({ code: 'seduta-inesistente' })
    expect(chairInCloud(cloud)).toEqual([])
  })

  it('risurrezione (P2, QA23): A cancella il paziente, B aggiunge appunti e una visita: gli appunti di B restano, con la loro visita, finché B non conferma', async () => {
    const { cloud, a, b, p } = await setup()
    const v = await a.store.visits.save({ ...VISIT, patientId: p.id, notes: '' } as never)
    await syncAll(cloud, [a, b])
    const cpB = await openChairPersistence(b.store)
    const ref = { visitId: v.id, patientId: p.id }
    await cpB.manager.start(ref.visitId, ref.patientId)
    await cpB.manager.segments.add(ref, { text: 'Seduta su B', source: 'tastiera' })
    await a.store.patients.remove(p.id)
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova su B', date: '2026-12-23' } as never)
    await syncAll(cloud, [a, b])
    expect(await b.store.patients.get(p.id)).toBeTruthy()
    expect(await b.store.visits.get(v.id)).toBeTruthy() // torna con gli appunti che A non conosceva
    expect(await b.store.visits.get(`v-${p.firstName}`)).toBeUndefined() // visita e appunti conosciuti: cancellati anche su B
    expect(joinedText((await cpB.manager.get(ref.visitId))!)).toBe('Seduta su B')
    expect(joinedText((await (await openChairPersistence(a.store)).manager.get(ref.visitId))!)).toBe('Seduta su B')
    // B conferma la cancellazione del paziente: la seduta se ne va con lui.
    const [c] = (await b.store.conflicts.list()).filter((x) => x.tbl === 'patients')
    await b.store.conflicts.resolve(c.id, 'apply-lost')
    expect(await b.store.db.chairSessions.get(ref.visitId)).toBeUndefined()
    expect(chairInCloud(cloud)).toEqual([])
  })

  it('risurrezione (P2): il paziente torna perché qui c’erano dati nuovi, la seduta con appunti nuovi resta', async () => {
    const { cloud, a, b, p, cp } = await setup()
    await b.store.patients.remove(p.id)
    await a.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova' } as never)
    await cp.manager.segments.add({ visitId: `v-${p.firstName}`, patientId: p.id }, { text: 'scritto dopo', source: 'tastiera' })
    await syncAll(cloud, [b, a, b])
    expect(await a.store.patients.get(p.id)).toBeTruthy()
    const cp2 = await openChairPersistence(a.store)
    expect(joinedText((await cp2.manager.get(`v-${p.firstName}`))!)).toBe(`MARCATORE-SEDUTA ${p.firstName}\nscritto dopo`)
    expect(await cp.manager.get(`v-${p.firstName}`)).toBeDefined()
    expect(chairInCloud(cloud)).toEqual([])
  })

  it('modifiche parallele (conflitto) sul paziente: le sedute non cambiano', async () => {
    const { cloud, a, b, p } = await setup()
    const before = await a.store.db.chairSessions.toArray()
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '111' })
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, phone: '222' })
    await syncAll(cloud, [a, b])
    expect((await a.store.conflicts.list()).length + (await b.store.conflicts.list()).length).toBeGreaterThan(0)
    expect(await a.store.db.chairSessions.toArray()).toEqual(before)
    expect(chairInCloud(cloud)).toEqual([])
  })

  it('ripristino con la sync attiva, poi "riscarica dal cloud": le sedute dei pazienti che tornano restano', async () => {
    const { cloud, passphrase, a, p, q } = await setup()
    const backup = JSON.parse(JSON.stringify(await a.store.backup.exportAll()))
    await a.store.backup.importAll(backup, { passphrase })
    expect((await a.store.db.chairSessions.toArray()).length).toBe(2)
    expect((await a.store.db.recoveryRows.toArray()).some((r) => isWork(r.tbl))).toBe(false)
    await a.engine.resolveRestore(cloud.remote(), 'cloud')
    const cp = await openChairPersistence(a.store)
    expect((await cp.manager.list()).map((s) => s.patientId).sort()).toEqual([p.id, q.id].sort())
    expect(chairInCloud(cloud)).toEqual([])
    // "Il backup vince": idem.
    await a.store.backup.importAll(backup, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    expect((await cp.manager.list()).length).toBe(2)
    expect(chairInCloud(cloud)).toEqual([])
    expect(await chairInOutbox(a.store)).toEqual([])
  })

  it('scollegare la sincronizzazione non tocca le sedute; collegarsi a un’altra agenda le cancella', async () => {
    const { a, cp } = await setup()
    await a.engine.unlink()
    expect((await cp.manager.list()).length).toBe(2)
    expect(await cp.isCurrent()).toBe(true)
    // Un altro account con un'altra agenda: si adotta la sua cassaforte (dati locali sostituiti).
    const other = await freshStore()
    const cloud2 = new FakeCloud()
    const o: Dev = { store: other.store, engine: createSyncEngine(other.store, { allowTestKdf: true }) }
    await o.engine.link(cloud2.remote('user-2'))
    expect(await a.engine.link(cloud2.remote('user-2'))).toBe('other-vault')
    expect((await cp.manager.list()).length).toBe(2) // niente toccato finché l'utente non sceglie
    await a.engine.adoptRemoteVault(cloud2.remote('user-2'))
    expect(await a.store.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
    await a.store.vault.unlock(other.passphrase)
    expect(await cp.isCurrent()).toBe(false)
  })
})
