// @vitest-environment node
/**
 * QA Fase 2 — la sincronizzazione non tocca MAI le tabelle di lavoro della seduta (viaggia solo la loro copia
 * cifrata `chairNotes`, vedi docs/in-poltrona/BOZZE-PROTETTE.md): outbox, cloud, conflitti (PR 41),
 * risurrezione del paziente (PR 42), ripristino con "il backup vince" (PR 44).
 * Contratto: FASI2-3-CONTRATTO.md, Fase 2 punti 2 e 9.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SYNC_TABLES, createDexieStore, type AgendaStore } from '../../../data/dexieStore'
import { createSyncEngine, type SyncEngine } from '../../../sync/engine'
import { FakeCloud } from '../../../sync/fakeRemote'
import { CHAIR_TABLES, PASSPHRASE, Qa, live, openEnv, settle, type QaEnv } from './adapter'
import { seedRef } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

afterEach(() => vi.restoreAllMocks())
const tick = () => new Promise((r) => setTimeout(r, 3))
const isChair = (t: unknown) => (CHAIR_TABLES as readonly string[]).includes(String(t))

interface Dev {
  env: QaEnv
  engine: SyncEngine
}

/** Due telefoni con la stessa agenda e un cloud in memoria che rifiuta le tabelle non previste (records_tbl_check). */
async function twoDevices() {
  const cloud = new FakeCloud()
  cloud.allowedTables = [...SYNC_TABLES]
  const a: Dev = { env: await openEnv(qa), engine: undefined as unknown as SyncEngine }
  a.engine = createSyncEngine(a.env.store, { allowTestKdf: true })
  const p = await seedRef(a.env.store, 0)
  await a.engine.link(cloud.remote())
  const bStore: AgendaStore = createDexieStore({ dbName: `qa23-sync-b-${Date.now()}-${Math.random()}`, fastKdfForTests: true })
  const eb = createSyncEngine(bStore, { allowTestKdf: true })
  await eb.adoptRemoteVault(cloud.remote())
  await bStore.vault.unlock(PASSPHRASE)
  await eb.sync(cloud.remote())
  const bEnv = await openEnv(qa, { dbName: bStore.db.name, fresh: false })
  const b: Dev = { env: bEnv, engine: createSyncEngine(bEnv.store, { allowTestKdf: true }) }
  return { cloud, a, b, p }
}
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())

async function expectNoChairInSync(cloud: FakeCloud, devs: Dev[]) {
  expect([...cloud.records.values()].filter((r) => isChair(r.tbl))).toEqual([])
  for (const d of devs) {
    expect((await d.env.rows('outbox')).filter((r) => isChair(r.tbl))).toEqual([])
    expect((await d.env.rows('graves')).filter((r) => isChair(r.tbl))).toEqual([])
    expect((await d.env.rows('conflicts')).filter((r) => isChair(r.tbl))).toEqual([])
  }
}

describe('Fase 2 · sincronizzazione', () => {
  it('sedute e bozze di lavoro non entrano mai in outbox, cloud, lapidi o conflitti (cloud con vincolo sulle tabelle)', async () => {
    const { cloud, a, b, p } = await twoDevices()
    await a.env.m.start(p.ref)
    for (let i = 0; i < 5; i++) await a.env.m.add(p.ref, { text: `Appunto ${i}` })
    await (await a.env.drafts()).save(p.ref, { id: 'd-s-1', visitId: p.ref.visitId, patientId: p.ref.patientId, version: 1, status: 'in_corso', items: [], createdAt: 1 })
    await sync(a, cloud)
    await sync(b, cloud)
    await expectNoChairInSync(cloud, [a, b])
    // Su B arrivano gli appunti, dalla copia.
    for (const t of CHAIR_TABLES) expect(await b.env.store.db.table(t).count(), `${t} su B`).toBe(1)
    expect(live(await b.env.m.get(p.ref.visitId)).map((s) => s.text)).toEqual([0, 1, 2, 3, 4].map((i) => `Appunto ${i}`))
    expect(JSON.stringify([...cloud.records.values()])).not.toContain('Appunto')
  })

  it('enqueueAll (prima attivazione) non mette in coda le sedute', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Appunto' })
    await env.store.enqueueAll()
    expect((await env.rows('outbox')).filter((r) => isChair(r.tbl))).toEqual([])
  })

  it('conflitto sulla stessa visita (PR 41) durante una seduta aperta: la seduta resta intatta e fuori dal conflitto', async () => {
    const { cloud, a, b, p } = await twoDevices()
    await a.env.m.start(p.ref)
    await a.env.m.add(p.ref, { text: 'Seduta su A durante il conflitto' })
    await tick()
    await a.env.store.visits.save({ ...(await a.env.store.visits.get(p.ref.visitId))!, notes: 'Modifica di A' })
    await b.env.store.visits.save({ ...(await b.env.store.visits.get(p.ref.visitId))!, notes: 'Modifica di B' })
    await sync(a, cloud)
    await sync(b, cloud)
    await sync(a, cloud)
    expect((await a.env.store.conflicts.count()) + (await b.env.store.conflicts.count())).toBeGreaterThan(0)
    expect(live(await a.env.m.get(p.ref.visitId)).map((s) => s.text)).toEqual(['Seduta su A durante il conflitto'])
    for (const c of await a.env.store.conflicts.list({ includeResolved: true })) await settle(() => a.env.store.conflicts.resolve(c.id, 'keep-current'))
    await sync(a, cloud)
    await expectNoChairInSync(cloud, [a, b])
    expect(live(await a.env.m.get(p.ref.visitId)).map((s) => s.text)).toEqual(['Seduta su A durante il conflitto'])
  })

  it('sincronizzazione in corso mentre si scrive in poltrona: nessuna interferenza, nessun errore', async () => {
    const { cloud, a, b, p } = await twoDevices()
    await a.env.m.start(p.ref)
    const writes = Array.from({ length: 20 }, (_, i) => a.env.m.add(p.ref, { id: `w${i}`, text: `Durante la sync ${i}` }))
    const syncs = [sync(a, cloud), sync(b, cloud), sync(a, cloud)]
    await Promise.all([...writes, ...syncs])
    expect(live(await (await a.env.reload()).m.get(p.ref.visitId))).toHaveLength(20)
    await expectNoChairInSync(cloud, [a, b])
  })

  it('risurrezione (PR 42): A cancella il paziente, B aggiunge una visita; il paziente torna con gli appunti di B, quelli cancellati su A no', async () => {
    const { cloud, a, b, p } = await twoDevices()
    await a.env.m.start(p.ref)
    await a.env.m.add(p.ref, { text: 'Seduta su A' })
    await b.env.m.start(p.ref)
    await b.env.m.add(p.ref, { text: 'Seduta su B' })
    await a.env.store.patients.remove(p.ref.patientId)
    expect((await a.env.rows('chairSessions')).filter((r) => r.patientId === p.ref.patientId)).toEqual([])
    await b.env.store.visits.save({ patientId: p.ref.patientId, date: '2026-12-23', notes: 'nuova su B' } as never)
    for (let i = 0; i < 2; i++) {
      await sync(a, cloud)
      await sync(b, cloud)
    }
    expect(await a.env.store.patients.get(p.ref.patientId)).toBeTruthy()
    expect(live(await a.env.m.get(p.ref.visitId)).map((s) => s.text)).toEqual(['Seduta su B'])
    // B non ha mai perso il paziente: la sua seduta locale resta.
    expect(live(await b.env.m.get(p.ref.visitId)).map((s) => s.text)).toEqual(['Seduta su B'])
    await expectNoChairInSync(cloud, [a, b])
  })

  it('ripristino su A con "il backup vince" (PR 44): su B le sedute dei pazienti ancora presenti restano', async () => {
    const { cloud, a, b, p } = await twoDevices()
    const file = await a.env.store.backup.exportAll()
    await tick()
    await b.env.m.start(p.ref)
    await b.env.m.add(p.ref, { text: 'Seduta su B' })
    await a.env.store.backup.importAll(file, { passphrase: PASSPHRASE })
    if (!a.env.store.vault.unlocked) await a.env.store.vault.unlock(PASSPHRASE)
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    await sync(b, cloud)
    expect(live(await b.env.m.get(p.ref.visitId)).map((s) => s.text)).toEqual(['Seduta su B'])
    await expectNoChairInSync(cloud, [a, b])
  })
})
