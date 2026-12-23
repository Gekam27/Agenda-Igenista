// @vitest-environment node
/**
 * Eliminare un paziente non cambia i compensi già maturati: le sue sedute pagabili restano in `worked`,
 * senza niente che lo identifichi. Dati inventati, cloud in memoria.
 */
import { describe, expect, it } from 'vitest'
import { aad, decryptJson, encryptJson } from '../data/crypto/crypto'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import type { AppointmentStatus, StudioPay } from '../data/types'
import { balances, earnings } from '../domain/work'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
const PAYS: StudioPay[] = [
  { model: 'seduta', amount: 30, byTreatment: { perio: 50 } },
  { model: 'percentuale', amount: 40, byTreatment: { igiene: 80, perio: 120 }, payNoShow: true },
  { model: 'ora', amount: 20 },
  { model: 'giornata', amount: 150, payNoShow: true },
  { model: 'mensile', amount: 900 },
]
const FROM = '2026-01-01'
const TO = '2026-12-31'
const MONTHS = ['2026-11', '2026-12']

async function agenda() {
  const { store, passphrase } = await freshStore()
  const studios = []
  for (const [i, pay] of PAYS.entries()) studios.push(await store.studios.save({ name: `Studio ${i + 1}`, color: '#000', weekdays: [], pay }))
  const gone = await store.patients.save({ firstName: 'Zenobia', lastName: 'Inventata', studioIds: [studios[0].id], medicalNotes: 'nota riservata' })
  const kept = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [studios[0].id] })
  const add = (patientId: string, studioId: string, date: string, status: AppointmentStatus, treatmentTypeId = 'igiene', durationMin = 45) =>
    store.appointments.save({ patientId, studioId, date, time: '09:15', durationMin, treatmentTypeId, status, notes: 'dolore al 36' })
  for (const s of studios) {
    await add(gone.id, s.id, '2026-11-10', 'fatto')
    await add(gone.id, s.id, '2026-11-10', 'fatto', 'perio', 60)
    await add(gone.id, s.id, '2026-12-02', 'non_presentato')
    await add(gone.id, s.id, '2026-12-03', 'annullato')
    await add(gone.id, s.id, '2026-12-20', 'previsto')
    await add(kept.id, s.id, '2026-11-10', 'fatto')
    await add(kept.id, s.id, '2026-12-05', 'fatto')
  }
  await store.payments.save({ studioId: studios[0].id, date: '2026-12-01', month: '2026-11', amount: 110 })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  return { store, passphrase, studios, gone, kept, engine }
}
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `ledger-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  await engine.sync(cloud.remote())
  return { store, engine }
}
/** Il report economico: maturato (non il previsto, che con il paziente se ne va) e "da incassare". */
async function report(store: AgendaStore) {
  const [studios, work, payments] = await Promise.all([store.studios.list(), store.appointments.worked(FROM, TO), store.payments.list()])
  return {
    earned: earnings(studios, work, { months: MONTHS }).map(({ studioId, sessions, days, minutes, earned }) => ({ studioId, sessions, days, minutes, earned })).sort((a, b) => a.studioId.localeCompare(b.studioId)),
    due: balances(studios, work, payments, MONTHS),
  }
}
const ledger = (store: AgendaStore) => store.db.worked.toArray()

describe('eliminare un paziente conserva i compensi maturati', () => {
  it('il report è identico con ogni modo di pagare, e resta identico anche cambiando poi il compenso', async () => {
    const { store, gone, studios } = await agenda()
    const twin = await agenda() // la stessa agenda, senza eliminazione
    const before = await report(store)
    expect(before.earned.every((e) => e.earned > 0)).toBe(true)
    await store.patients.remove(gone.id)
    expect(await report(store)).toEqual(before)
    for (const [a, i] of [[store, studios[0]], [twin.store, twin.studios[0]]] as const) await a.studios.save({ ...i, pay: { ...i.pay!, amount: 33 } })
    const amounts = (r: Awaited<ReturnType<typeof report>>) => r.earned.map((e) => e.earned).sort((a, b) => a - b)
    expect(amounts(await report(store))).toEqual(amounts(await report(twin.store)))
  })

  it('restano solo i campi necessari, e da nessuna parte qualcosa che riporti al paziente', async () => {
    const { store, gone } = await agenda()
    await store.patients.remove(gone.id)
    const rows = await ledger(store)
    // Fatte e non presentate; annullate e ancora previste no.
    expect(rows).toHaveLength(PAYS.length * 3)
    const allowed = ['id', 'createdAt', 'updatedAt', 'payload', 'ver', 'anc', 'verAt', 'date', 'studioId', 'treatmentTypeId', 'durationMin', 'status']
    for (const r of rows) {
      expect(Object.keys(r).filter((k) => !allowed.includes(k))).toEqual([])
      expect(r.payload).toBe('')
    }
    const all: Record<string, unknown[]> = {}
    for (const t of store.db.tables) if (t.name !== 'outbox' && t.name !== 'vault') all[t.name] = await t.toArray()
    expect(JSON.stringify(all)).not.toMatch(new RegExp(`${gone.id}|Zenobia|dolore`))
    const w = await store.appointments.worked(FROM, TO)
    expect(JSON.stringify(w.filter((x) => rows.some((r) => r.id === x.id)))).not.toMatch(/patient|notes|time/)
  })

  it('sugli altri telefoni il report non cambia, neanche se la rete cade a metà invio', async () => {
    const { store, engine, gone, passphrase } = await agenda()
    const cloud = new FakeCloud()
    await engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    const before = await report(b.store)
    await store.patients.remove(gone.id)
    // Rete che cade dopo ogni numero possibile di invii.
    for (let ok = 0; ok < 6; ok++) {
      let left = ok
      const remote = cloud.remote()
      const cut = { ...remote, push: async (...a: Parameters<typeof remote.push>) => { if (left-- <= 0) throw new Error('rete'); return remote.push(...a) } }
      await engine.sync(cut).catch(() => undefined)
      await b.engine.sync(cloud.remote())
      expect(await report(b.store), `dopo ${ok} invii`).toEqual(before)
    }
    expect(await b.store.patients.get(gone.id)).toBeUndefined()
    expect(await b.store.db.appointments.where('date').between(FROM, TO).filter((r) => r.patientId === gone.id).count()).toBe(0)
    expect(await b.store.conflicts.count()).toBe(0)
    expect(JSON.stringify([...cloud.records.values()].filter((r) => r.tbl === 'worked'))).not.toMatch(/2026-11-10|igiene|fatto/)
  })

  it('eliminato su due telefoni offline: una riga sola per seduta e nessun conflitto', async () => {
    const { store, engine, gone, passphrase } = await agenda()
    const cloud = new FakeCloud()
    await engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    const before = await report(store)
    await store.patients.remove(gone.id)
    await b.store.patients.remove(gone.id)
    for (let i = 0; i < 2; i++) for (const e of [engine, b.engine]) await e.sync(cloud.remote())
    for (const s of [store, b.store]) {
      expect(await ledger(s)).toHaveLength(PAYS.length * 3)
      expect(await report(s)).toEqual(before)
      expect(await s.conflicts.count()).toBe(0)
    }
  })

  it('anche se i due telefoni conoscevano versioni diverse della seduta: nessun conflitto con dati di un eliminato', async () => {
    const { store, engine, gone, passphrase } = await agenda()
    const cloud = new FakeCloud()
    await engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    const a0 = (await b.store.appointments.byPatient(gone.id)).find((x) => x.status === 'fatto')!
    await b.store.appointments.save({ ...a0, durationMin: 90 })
    await store.patients.remove(gone.id)
    await b.store.patients.remove(gone.id)
    for (let i = 0; i < 3; i++) for (const e of [engine, b.engine]) await e.sync(cloud.remote())
    expect(await report(store)).toEqual(await report(b.store))
    for (const s of [store, b.store]) expect((await s.conflicts.list({ includeResolved: true })).filter((c) => c.tbl === 'worked')).toEqual([])
  })

  it('il paziente torna per dati nuovi (P2): ogni seduta si conta una volta sola, e cancellarla davvero la toglie', async () => {
    const { store, engine, gone, passphrase } = await agenda()
    const cloud = new FakeCloud()
    await engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    const a0 = (await b.store.appointments.byPatient(gone.id)).find((x) => x.status === 'fatto' && x.durationMin === 45)!
    await store.patients.remove(gone.id)
    await new Promise((r) => setTimeout(r, 5))
    await b.store.appointments.save({ ...a0, durationMin: 90 }) // più recente dell'eliminazione, mai vista da A
    for (let i = 0; i < 3; i++) for (const e of [engine, b.engine]) await e.sync(cloud.remote())
    for (const s of [store, b.store]) {
      expect(await s.patients.get(gone.id)).toBeTruthy()
      const mine = (await s.appointments.worked(FROM, TO)).filter((x) => x.id === a0.id)
      expect(mine).toHaveLength(1)
      expect(mine[0].durationMin).toBe(90)
    }
    // Spostata fuori dal periodo: la copia contabile vecchia non ricompare.
    await store.appointments.save({ ...(await store.appointments.get(a0.id))!, date: '2027-02-01' })
    expect((await store.appointments.worked(FROM, TO)).some((x) => x.id === a0.id)).toBe(false)
    await store.appointments.remove(a0.id)
    expect((await store.appointments.worked(FROM, '2027-12-31')).some((x) => x.id === a0.id)).toBe(false)
    for (let i = 0; i < 2; i++) for (const e of [engine, b.engine]) await e.sync(cloud.remote())
    expect((await b.store.appointments.worked(FROM, '2027-12-31')).some((x) => x.id === a0.id)).toBe(false)
  })

  it('una seduta annullata dopo il ritorno del paziente non resta tra i compensi alla nuova eliminazione', async () => {
    const { store, engine, gone, passphrase } = await agenda()
    const cloud = new FakeCloud()
    await engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    const a0 = (await b.store.appointments.byPatient(gone.id)).find((x) => x.status === 'fatto')!
    await store.patients.remove(gone.id)
    await new Promise((r) => setTimeout(r, 5))
    await b.store.appointments.save({ ...a0, status: 'annullato' })
    for (let i = 0; i < 3; i++) for (const e of [engine, b.engine]) await e.sync(cloud.remote())
    await store.patients.remove(gone.id)
    for (let i = 0; i < 3; i++) for (const e of [engine, b.engine]) await e.sync(cloud.remote())
    for (const s of [store, b.store]) {
      expect(await s.patients.get(gone.id)).toBeUndefined()
      expect((await ledger(s)).some((r) => r.id === a0.id)).toBe(false)
      expect(await ledger(s)).toHaveLength(PAYS.length * 3 - 1)
    }
  })
})

describe('backup e ripristino', () => {
  it('il backup fatto dopo porta i compensi; quello fatto prima riporta il paziente senza contare due volte', async () => {
    const { store, gone, passphrase } = await agenda()
    const before = await report(store)
    const old = await store.backup.exportAll()
    await store.patients.remove(gone.id)
    const recent = await store.backup.exportAll()
    const other = createDexieStore({ dbName: `ledger-r-${Date.now()}-${n++}`, fastKdfForTests: true })
    await other.backup.importAll(recent, { passphrase })
    expect(await report(other)).toEqual(before)
    expect(await other.patients.get(gone.id)).toBeUndefined()
    await store.backup.importAll(old, { passphrase })
    expect(await store.patients.get(gone.id)).toBeTruthy()
    expect(await report(store)).toEqual(before)
    expect(await ledger(store)).toHaveLength(0)
    await store.patients.remove(gone.id)
    expect(await report(store)).toEqual(before)
  })

  it('annullare un ripristino dopo aver eliminato il paziente: lui non torna, i compensi sì', async () => {
    const { store, gone, passphrase } = await agenda()
    const before = await report(store)
    await store.backup.importAll(await store.backup.exportAll(), { passphrase })
    await store.patients.remove(gone.id)
    await store.backup.undoRestore((await store.backup.snapshots())[0].id)
    await store.vault.unlock(passphrase)
    expect(await store.patients.get(gone.id)).toBeUndefined()
    expect(await store.appointments.byPatient(gone.id)).toEqual([])
    expect(await report(store)).toEqual(before)
    // La lapide in coda (outbox) cita l'id: è quella che cancella il paziente dal cloud.
    const raw = JSON.stringify((await store.db.recoveryRows.toArray()).filter((r) => r.tbl !== 'outbox'))
    expect(raw).not.toContain(gone.id)
  })

  it("lo stesso se l'eliminazione arriva da un altro telefono, e poi quel telefono vince ovunque", async () => {
    const { store, engine, gone, passphrase } = await agenda()
    const cloud = new FakeCloud()
    await engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    const before = await report(store)
    await b.store.backup.importAll(await b.store.backup.exportAll(), { passphrase })
    await b.engine.resolveRestore(cloud.remote(), 'cloud')
    const snap = (await b.store.backup.snapshots()).at(-1)!.id
    await store.patients.remove(gone.id)
    await engine.sync(cloud.remote())
    await b.engine.sync(cloud.remote())
    await b.store.backup.undoRestore(snap)
    await b.store.vault.unlock(passphrase)
    expect(await report(b.store)).toEqual(before)
    await b.engine.resolveRestore(cloud.remote(), 'backup')
    await engine.sync(cloud.remote())
    for (const s of [store, b.store]) {
      expect(await s.patients.get(gone.id)).toBeUndefined()
      expect(await report(s)).toEqual(before)
    }
  })
})

describe('più dispositivi che non si sono ancora visti (revisione indipendente)', () => {
  /** Due telefoni, un paziente con una sola seduta (a 30 € l'una), già sincronizzata. */
  async function pair(status: AppointmentStatus = 'fatto') {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const s = await store.studios.save({ name: 'S', color: '#000', weekdays: [], pay: { model: 'seduta', amount: 30 } })
    const p = await store.patients.save({ firstName: 'Zenobia', lastName: 'Inventata', studioIds: [s.id] })
    const v = await store.appointments.save({ patientId: p.id, studioId: s.id, date: '2026-11-10', time: '09:00', durationMin: 45, treatmentTypeId: 'igiene', status })
    const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
    await a.engine.link(cloud.remote())
    const b = await device(cloud, passphrase)
    const wait = () => new Promise((r) => setTimeout(r, 5))
    const all = async (rounds = 3) => {
      for (let i = 0; i < rounds; i++) for (const d of [a, b]) await d.engine.sync(cloud.remote())
    }
    const edit = async (d: Dev, patch: object) => {
      await wait()
      await d.store.appointments.save({ ...(await d.store.appointments.get(v.id))!, ...patch })
      await wait()
    }
    /** Conferma l'eliminazione del paziente se è tornato per dati nuovi. */
    const confirmGone = async () => {
      for (const c of await a.store.conflicts.list()) if (c.tbl === 'patients') await a.store.conflicts.resolve(c.id, 'apply-lost')
      await all()
    }
    const both = async (check: (d: Dev) => Promise<void>) => {
      for (const d of [a, b]) await check(d)
    }
    const kept = (d: Dev) => d.store.appointments.worked(FROM, TO)
    return { cloud, passphrase, a, b, p, v, wait, all, edit, confirmGone, both, kept }
  }

  it.each([['previsto', { status: 'fatto' }, { status: 'fatto', durationMin: 45 }], ['fatto', { durationMin: 90 }, { status: 'fatto', durationMin: 90 }]] as const)(
    'chi elimina non aveva visto la modifica (%s poi %o): dopo la conferma il compenso è quello giusto',
    async (status, patch, expected) => {
      const { a, b, p, edit, wait, all, confirmGone, both, kept } = await pair(status)
      await edit(b, patch)
      await wait()
      await a.store.patients.remove(p.id)
      await all()
      await confirmGone()
      await both(async (d) => {
        expect(await d.store.patients.get(p.id)).toBeUndefined()
        expect(await kept(d)).toMatchObject([expected])
      })
    },
  )

  it.each([[{ durationMin: 90 }, 90], [{ status: 'annullato' }, undefined], [{ date: '2026-10-01' }, 45]] as const)(
    'un telefono rimasto indietro elimina dopo: vale la seduta più recente (%o)',
    async (patch, minutes) => {
      const { cloud, a, b, p, edit, wait, all, both, kept } = await pair()
      await edit(b, patch)
      await b.engine.sync(cloud.remote())
      await b.store.patients.remove(p.id)
      await b.engine.sync(cloud.remote())
      await wait()
      await a.store.patients.remove(p.id)
      await all()
      await both(async (d) => {
        const w = await kept(d)
        expect(w.map((x) => x.durationMin)).toEqual(minutes ? [minutes] : [])
        if ('date' in patch) expect(w[0].date).toBe('2026-10-01')
      })
    },
  )

  it.each(['prima la seduta', 'prima il paziente'])('una seduta tolta apposta su un telefono non resta pagata (%s)', async (order) => {
    const { a, b, p, v, wait, all, confirmGone, both, kept } = await pair()
    const steps = [() => a.store.appointments.remove(v.id), () => b.store.patients.remove(p.id)]
    if (order === 'prima il paziente') steps.reverse()
    for (const s of steps) {
      await s()
      await wait()
    }
    await all()
    await confirmGone()
    await both(async (d) => expect(await kept(d)).toEqual([]))
  })

  it('confermare prima la seduta e poi il paziente non toglie il compenso', async () => {
    const { a, b, p, edit, all, confirmGone, both, kept } = await pair()
    await a.store.patients.remove(p.id)
    await edit(b, { notes: 'solo una nota' })
    await all()
    for (const c of await a.store.conflicts.list()) if (c.tbl === 'appointments') await a.store.conflicts.resolve(c.id, 'apply-lost')
    await all()
    await confirmGone()
    await both(async (d) => expect(await kept(d)).toHaveLength(1))
  })

  it("un backup senza la tabella (app non aggiornata) che vince sul cloud non cancella i compensi degli eliminati", async () => {
    const { cloud, passphrase, a, p, all, both, kept } = await pair()
    await a.store.patients.remove(p.id)
    await all()
    const old = await a.store.backup.exportAll()
    const key = a.store.vault.key()
    const tables = await decryptJson<Record<string, unknown[]>>(key, old.data, aad('backup', old.exportedAt))
    delete tables.worked
    const file = { ...old, data: await encryptJson(key, tables, aad('backup', old.exportedAt)) }
    await a.store.backup.importAll(file, { passphrase })
    expect(await kept(a)).toHaveLength(1) // anche senza cloud
    await a.store.db.worked.clear() // come su un telefono nuovo, che le righe non le ha mai avute
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    await all()
    await both(async (d) => expect(await kept(d)).toHaveLength(1))
  })

  it('una seduta annullata e poi tolta non torna pagata se un altro telefono, rimasto a "fatto", elimina il paziente', async () => {
    const { a, b, p, v, edit, wait, all, confirmGone, both, kept } = await pair()
    await edit(a, { status: 'annullato' })
    await a.store.appointments.remove(v.id)
    await wait()
    await b.store.patients.remove(p.id)
    await all()
    await confirmGone()
    await both(async (d) => expect(await kept(d)).toEqual([]))
  })

  it('lo stesso se anche la scheda è stata modificata altrove dopo la cancellazione', async () => {
    const { a, b, p, edit, wait, all, both, kept } = await pair()
    const phone = async (d: Dev, value: string) => d.store.patients.save({ ...(await d.store.patients.get(p.id))!, phone: value })
    await phone(a, '1')
    await a.store.patients.remove(p.id)
    await wait()
    await phone(b, '2')
    await edit(b, { notes: 'nota' })
    await all()
    const open = await a.store.conflicts.list()
    expect(open.map((c) => `${c.tbl}:${c.kind}`).sort()).toEqual(['appointments:deleted-here', 'patients:deleted-here'])
    for (const tbl of ['appointments', 'patients']) await a.store.conflicts.resolve(open.find((c) => c.tbl === tbl)!.id, 'apply-lost')
    await all()
    await both(async (d) => {
      expect(await d.store.patients.get(p.id)).toBeUndefined()
      expect(await kept(d)).toHaveLength(1)
    })
  })

  it('un conflitto qualunque sulla scheda del paziente non fa restare pagata una seduta tolta', async () => {
    const { a, b, p, v, edit, wait, all, both, kept } = await pair()
    const phone = async (d: Dev, value: string) => d.store.patients.save({ ...(await d.store.patients.get(p.id))!, phone: value })
    await phone(a, '1')
    await a.store.appointments.remove(v.id)
    await wait()
    await phone(b, '2')
    await edit(b, { notes: 'nota' })
    await all()
    const open = await a.store.conflicts.list()
    expect(open.map((c) => `${c.tbl}:${c.kind}`).sort()).toEqual(['appointments:deleted-here', 'patients:edit'])
    // La versione persa della seduta è la cancellazione: sceglierla toglie la seduta.
    await a.store.conflicts.resolve(open.find((c) => c.tbl === 'appointments')!.id, 'apply-lost')
    await all()
    await both(async (d) => {
      expect(await d.store.patients.get(p.id)).toBeDefined()
      expect(await kept(d)).toEqual([])
    })
  })

  it("annullare un ripristino con una copia fatta da un'app non aggiornata non cancella i compensi degli eliminati", async () => {
    const { cloud, passphrase, a, b, p, all, both, kept } = await pair()
    await b.store.backup.importAll(await b.store.backup.exportAll(), { passphrase })
    await b.engine.resolveRestore(cloud.remote(), 'cloud')
    await a.store.patients.remove(p.id)
    await all()
    // Le copie di B come le avrebbe lasciate un'app senza righe contabili.
    const db = b.store.db
    await db.recoveryRows.filter((r) => r.tbl === 'worked' || (r.tbl === 'outbox' && (r.row as { tbl: string }).tbl === 'worked')).delete()
    await db.recovery.toCollection().modify((h) => void delete h.worked)
    const [last] = await b.store.backup.snapshots()
    await b.store.backup.undoRestore(last.id)
    if (!b.store.vault.unlocked) await b.store.vault.unlock(passphrase)
    expect(await kept(b)).toHaveLength(1)
    await b.engine.resolveRestore(cloud.remote(), 'backup')
    await all()
    await both(async (d) => expect(await kept(d)).toHaveLength(1))
  })

  it('dopo il ripristino di un backup vecchio senza cloud, eliminare di nuovo il paziente non cambia il compenso', async () => {
    const { passphrase, a, p, edit, kept } = await pair()
    const old = await a.store.backup.exportAll()
    const key = a.store.vault.key()
    const tables = await decryptJson<Record<string, unknown[]>>(key, old.data, aad('backup', old.exportedAt))
    delete tables.worked
    await edit(a, { durationMin: 90 })
    await a.store.patients.remove(p.id)
    await a.store.backup.importAll({ ...old, data: await encryptJson(key, tables, aad('backup', old.exportedAt)) }, { passphrase })
    expect(await kept(a)).toMatchObject([{ durationMin: 45 }])
    await a.store.patients.remove(p.id)
    expect(await kept(a)).toMatchObject([{ durationMin: 45 }])
  })

  it('le righe di uno stesso paziente non si riconoscono dagli orari, e delle righe tolte non resta niente di leggibile', async () => {
    const { store, gone } = await agenda()
    await store.patients.remove(gone.id)
    const rows = await ledger(store)
    expect(new Set(rows.map((r) => r.createdAt)).size).toBe(1)
    expect(rows[0].createdAt < '2001').toBe(true)
    expect(new Set(rows.map((r) => r.updatedAt)).size).toBeGreaterThan(1)
    expect(JSON.stringify(rows.map((r) => [r.ver, r.anc]))).not.toMatch(/2026-1|igiene|fatto/)
  })
})
