// @vitest-environment node
/**
 * Dati di un paziente la cui scheda è stata tolta da un ripristino ("vince il backup") mentre altrove
 * gli si registrava qualcosa. Tracce minime trovate dalla simulazione casuale. Dati inventati.
 */
import { describe, expect, it } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

type Dev = { store: AgendaStore; engine: SyncEngine }
const tick = () => new Promise((r) => setTimeout(r, 3))
const APPT = { date: '2026-12-19', time: '09:00', durationMin: 30, studioId: 's', treatmentTypeId: 't', status: 'previsto' as const }

/** Tre dispositivi; il backup di `c` non contiene il paziente, che poi arriva ad `a` e `b`. */
async function setup() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  await a.engine.link(cloud.remote())
  const join = async (): Promise<Dev> => {
    const s = createDexieStore({ dbName: `left-${Date.now()}-${Math.random()}`, fastKdfForTests: true })
    const engine = createSyncEngine(s, { allowTestKdf: true })
    await engine.adoptRemoteVault(cloud.remote())
    await s.vault.unlock(passphrase)
    return { store: s, engine }
  }
  const [b, c] = [await join(), await join()]
  const sync = async (...ds: Dev[]) => {
    for (const d of ds) {
      await tick()
      await d.engine.sync(cloud.remote())
    }
  }
  const copy = await c.store.backup.exportAll()
  const p = await a.store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  await sync(a, b)
  const restore = async () => {
    await tick()
    await c.store.backup.importAll(copy, { passphrase })
    await c.engine.resolveRestore(cloud.remote(), 'backup')
  }
  const settle = async () => {
    for (let i = 0; i < 4; i++) await sync(a, b, c)
  }
  const card = async (d: Dev) => (await d.store.conflicts.list()).find((x) => x.tbl === 'patients' && x.recordId === p.id)
  /** Dove compare ancora l'id del paziente: righe locali e record vivi nel cloud. */
  const traces = async () => {
    const out: string[] = []
    for (const [i, d] of [a, b, c].entries())
      for (const t of ['patients', 'appointments', 'visits', 'conflicts', 'outbox'])
        for (const row of await d.store.db.table(t).toArray()) if (JSON.stringify(row).includes(p.id)) out.push(`${i} ${t}`)
    for (const r of cloud.records.values()) if (!r.deleted && (r.id === p.id || r.tbl === 'appointments' || r.tbl === 'conflicts')) out.push(`cloud ${r.tbl}`)
    return out
  }
  return { a, b, c, p, sync, settle, restore, card, traces }
}

describe('dati di un paziente tolto da un ripristino', () => {
  it('"Lascia cancellato" toglie anche i suoi appuntamenti rimasti, ovunque', async () => {
    const { a, p, sync, settle, restore, card, traces } = await setup()
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await restore()
    await sync(a)
    const c = (await card(a))!
    expect([c.kind, await a.store.patients.get(p.id)]).toEqual(['edit', undefined])
    await a.store.conflicts.resolve(c.id, 'keep-current')
    await settle()
    expect(await traces()).toEqual([])
  })

  it('"Ripristina" riporta la scheda e i suoi appuntamenti tornano visibili', async () => {
    const { a, b, c: third, p, sync, settle, restore, card } = await setup()
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await restore()
    await sync(a)
    await a.store.conflicts.resolve((await card(a))!.id, 'apply-lost')
    await settle()
    for (const d of [a, b, third]) {
      expect((await d.store.patients.get(p.id))?.lastName).toBe('Prova')
      expect(await d.store.appointments.byPatient(p.id)).toHaveLength(1)
    }
  })

  it('un appuntamento che chi sceglie non conosce non sparisce: si chiede di nuovo', async () => {
    const { a, b, p, sync, settle, restore, card, traces } = await setup()
    await restore()
    await sync(b)
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await sync(a)
    // b sceglie prima di ricevere l'appuntamento di a, che la scheda non ce l'ha già più.
    await b.store.conflicts.resolve((await card(b))!.id, 'keep-current')
    await settle()
    for (const d of [a, b]) {
      expect(await d.store.appointments.byPatient(p.id)).toHaveLength(1)
      expect(await card(d)).toBeTruthy()
    }
    await b.store.conflicts.resolve((await card(b))!.id, 'keep-current')
    await settle()
    expect(await traces()).toEqual([])
  })

  it('conflitti su suoi dati: scartarli non lascia una riga risolta con il suo id', async () => {
    const { a, p, sync, settle, restore, traces } = await setup()
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await sync(a)
    await restore()
    await sync(a)
    const list = await a.store.conflicts.list()
    expect(list.map((x) => x.tbl).sort()).toEqual(['appointments', 'patients'])
    for (const tbl of ['appointments', 'patients']) await a.store.conflicts.resolve(list.find((x) => x.tbl === tbl)!.id, 'keep-current')
    await settle()
    expect(await traces()).toEqual([])
  })
})
