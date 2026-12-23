// @vitest-environment node
/**
 * Dati di un paziente la cui scheda è stata tolta da un ripristino ("vince il backup") mentre altrove
 * gli si registrava qualcosa. Tracce minime trovate dalla simulazione casuale. Dati inventati.
 */
import { describe, expect, it } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import type { BackupFile } from '../data/types'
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
  /** Giro in cui la rete cade dopo la prima pagina ricevuta (cursore già salvato). */
  const syncOnePage = async (d: Dev) => {
    const r = cloud.remote()
    let n = 0
    const pull: typeof r.pull = async (x, l) => {
      if (n++) throw new Error('rete')
      return r.pull(x, l)
    }
    await expect(d.engine.sync({ ...r, pull })).rejects.toThrow('rete')
  }
  /** Invia, ma la ricezione fallisce subito. */
  const offlinePull = async (d: Dev) => {
    await expect(d.engine.sync({ ...cloud.remote(), pull: () => Promise.reject(new Error('rete')) })).rejects.toThrow('rete')
  }
  /** Riempie una pagina di ricezione, così ciò che segue arriva nella successiva. */
  const filler = async (d: Dev, n: number) => {
    for (let i = 0; i < n; i++) await d.store.treatmentTypes.save({ name: `x${i}`, durationMin: 30, color: '#112233' })
    await sync(d)
  }
  return { cloud, passphrase, join, a, b, c, p, sync, settle, restore, card, traces, syncOnePage, offlinePull, filler }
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
    await expect(a.store.conflicts.resolve(list.find((x) => x.tbl === 'appointments')!.id, 'apply-lost')).rejects.toThrow(/ripristina prima la sua scheda/)
    for (const tbl of ['appointments', 'patients']) await a.store.conflicts.resolve(list.find((x) => x.tbl === tbl)!.id, 'keep-current')
    await settle()
    expect(await traces()).toEqual([])
  })

  it('scheda viva non ancora arrivata su un dispositivo nuovo: scartare una versione non cancella il paziente', async () => {
    const { join, a, b, p, sync, syncOnePage, filler, card } = await setup()
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await sync(a, b)
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '1' })
    await tick()
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, phone: '2' })
    await sync(a, b, a)
    await filler(a, 500)
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '3' })
    await sync(a, b)
    const d = await join()
    await syncOnePage(d)
    expect(await d.store.patients.get(p.id)).toBeUndefined()
    await d.store.conflicts.resolve((await card(d))!.id, 'keep-current')
    await sync(d, a, b, d, a, b)
    for (const x of [a, b, d]) {
      expect((await x.store.patients.get(p.id))?.phone).toBe('3')
      expect(await x.store.appointments.byPatient(p.id)).toHaveLength(1)
    }
  }, 30_000)

  it('la scheda torna mentre si sceglie "Lascia cancellato": errore, niente si cancella', async () => {
    const { a, b, p, sync, settle, restore, card } = await setup()
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await restore()
    await sync(a, b)
    const id = (await card(b))!.id
    await a.store.conflicts.resolve((await card(a))!.id, 'apply-lost')
    await sync(a)
    const real = b.store.patients.remove
    b.store.patients.remove = async (...x) => {
      await sync(b)
      return real(...x)
    }
    await expect(b.store.conflicts.resolve(id, 'keep-current')).rejects.toThrow(/appena cambiata/)
    b.store.patients.remove = real
    await settle()
    for (const d of [a, b]) {
      expect(await d.store.patients.get(p.id)).toBeTruthy()
      expect(await d.store.appointments.byPatient(p.id)).toHaveLength(1)
    }
  })

  it('due versioni della scheda da rivedere: scartarne una non tocca l altra né i dati', async () => {
    const { a, b, p, sync, settle, restore, traces } = await setup()
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: 'vecchia' })
    await tick()
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, phone: 'buona' })
    await sync(a, b, a)
    await restore()
    await sync(a, b)
    const cards = (await a.store.conflicts.list()).filter((x) => x.tbl === 'patients')
    const by = (phone: string) => cards.find((x) => x.lost?.phone === phone)!
    await a.store.conflicts.resolve(by('vecchia').id, 'keep-current')
    await settle()
    for (const d of [a, b]) expect((await d.store.conflicts.list()).some((x) => x.lost?.phone === 'buona')).toBe(true)
    // Scartate tutte, non resta niente.
    for (const x of cards) await a.store.conflicts.resolve(x.id, 'keep-current')
    await settle()
    expect(await traces()).toEqual([])
  })

  it('modifica mai vista da chi sceglie, persa contro la cancellazione: scheda e modifica restano ripristinabili', async () => {
    const { a, b, p, sync, settle, restore, card, offlinePull } = await setup()
    await restore()
    const ap = await a.store.appointments.save({ ...APPT, patientId: p.id })
    // a invia ma non riceve: non sa ancora che la scheda è stata tolta, e sposta l'appuntamento.
    await offlinePull(a)
    await sync(b)
    await a.store.appointments.save({ ...ap, time: '17:00' })
    await b.store.conflicts.resolve((await card(b))!.id, 'keep-current')
    await sync(b, a)
    await settle()
    for (const d of [a, b]) expect((await d.store.conflicts.list()).map((x) => x.tbl).sort()).toEqual(['appointments', 'patients'])
    const again = (await card(b))!
    // Con un dato nuovo la scheda può essere già tornata da sola (P2): allora si conferma, altrimenti si ripristina.
    await b.store.conflicts.resolve(again.id, again.kind === 'edit' ? 'apply-lost' : 'keep-current')
    await b.store.conflicts.resolve((await b.store.conflicts.list())[0].id, 'apply-lost')
    await settle()
    for (const d of [a, b]) expect((await d.store.appointments.byPatient(p.id)).map((x) => x.time)).toEqual(['17:00'])
  })

  it('rete caduta dopo la prima pagina: la decisione rimandata non si dimentica', async () => {
    const { a, b, p, sync, settle, restore, card, traces, syncOnePage, filler } = await setup()
    await a.store.visits.save({ patientId: p.id, date: '2026-12-01', studioId: 's', treatmentTypeId: 't', notes: 'n' })
    await restore()
    await sync(a, b, a)
    await filler(b, 499)
    await b.store.conflicts.resolve((await card(b))!.id, 'keep-current')
    await sync(b)
    await syncOnePage(a)
    await settle()
    expect(await traces()).toEqual([])
  }, 30_000)

  it('scegliere anche una voce già chiusa insieme alla scheda non dà errore', async () => {
    const { a, p, sync, restore } = await setup()
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await sync(a)
    await restore()
    await sync(a)
    const list = (await a.store.conflicts.list()).sort((x) => (x.tbl === 'patients' ? -1 : 1))
    for (const x of list) await a.store.conflicts.resolve(x.id, 'keep-current')
    expect(await a.store.conflicts.count()).toBe(0)
  })

  it('domanda già aperta sulla scheda tolta: con una vecchia istantanea non se ne apre una seconda', async () => {
    const { a, b, p, sync, settle, restore, card, passphrase, cloud } = await setup()
    // Istantanea di a con la scheda vecchia; poi il telefono cambia.
    const copy = await a.store.backup.exportAll()
    await a.store.backup.importAll(copy, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'cloud')
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: 'nuovo' })
    await sync(a, b)
    await restore()
    await sync(b)
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await sync(a)
    await b.store.conflicts.resolve((await card(b))!.id, 'keep-current')
    await settle()
    for (const d of [a, b]) {
      const cards = (await d.store.conflicts.list()).filter((x) => x.tbl === 'patients')
      expect(cards.map((x) => [x.kind, x.lost?.phone])).toEqual([['edit', 'nuovo']])
    }
  })
})

/** `a` ripristina un backup e sceglie "vince il cloud" prima di ricevere l'eliminazione fatta da `b`. */
describe('eliminazione non ancora ricevuta e ripristino "vince il cloud"', () => {
  async function restoreCloud(d: Dev, copy: BackupFile, passphrase: string, cloud: FakeCloud) {
    await tick()
    await d.store.backup.importAll(copy, { passphrase })
    await d.engine.resolveRestore(cloud.remote(), 'cloud')
  }
  /** Dati del paziente nelle istantanee (gli stati interni tengono solo l'id della cancellazione, senza dati). */
  const inSnapshots = async (d: Dev, id: string) =>
    JSON.stringify((await d.store.db.recoveryRows.toArray()).filter((x) => !['graves', 'outbox', 'syncMeta'].includes(x.tbl))).includes(id)

  for (const [name, withCard, late] of [
    ['il backup non aveva il paziente', false, false],
    ['il backup aveva il paziente', true, false],
    ['l appuntamento arriva al cloud dopo l eliminazione', true, true],
  ] as const)
    it(`appuntamento mai visto da chi ha eliminato: la scheda torna e si chiede (${name})`, async () => {
      const { a, b, c, p, sync, settle, card, traces, offlinePull, cloud, passphrase } = await setup()
      const copy = withCard ? await a.store.backup.exportAll() : await c.store.backup.exportAll()
      await a.store.appointments.save({ ...APPT, patientId: p.id })
      if (!late) await sync(a)
      await b.store.patients.remove(p.id)
      // b invia l'eliminazione senza aver ricevuto l'appuntamento.
      await offlinePull(b)
      if (late) await offlinePull(a)
      await restoreCloud(a, copy, passphrase, cloud)
      await settle()
      for (const d of [a, b, c]) {
        expect((await d.store.patients.get(p.id))?.lastName).toBe('Prova')
        expect(await d.store.appointments.byPatient(p.id)).toHaveLength(1)
        expect((await card(d))?.kind).toBe('deleted-elsewhere')
      }
      await a.store.conflicts.resolve((await card(a))!.id, 'apply-lost')
      await settle()
      expect(await traces()).toEqual([])
      expect(await inSnapshots(a, p.id)).toBe(false)
    })

  it('niente di nuovo: il paziente resta eliminato e sparisce anche dalle istantanee', async () => {
    const { a, b, p, sync, settle, traces, cloud, passphrase } = await setup()
    await a.store.appointments.save({ ...APPT, patientId: p.id })
    await sync(a, b)
    const copy = await a.store.backup.exportAll()
    await b.store.patients.remove(p.id)
    await sync(b)
    await restoreCloud(a, copy, passphrase, cloud)
    await settle()
    expect(await traces()).toEqual([])
    expect(await inSnapshots(a, p.id)).toBe(false)
  })

  it('rete caduta prima di decidere, poi annulla e "vince il backup": il paziente eliminato non torna', async () => {
    const { a, b, c, p, sync, settle, filler, cloud, passphrase } = await setup()
    const copy = await a.store.backup.exportAll()
    await b.store.patients.remove(p.id)
    await sync(b)
    await filler(b, 500)
    await a.store.backup.importAll(copy, { passphrase })
    const r = cloud.remote()
    let n = 0
    const pull: typeof r.pull = async (x, l) => {
      if (n++) throw new Error('rete')
      return r.pull(x, l)
    }
    await expect(a.engine.resolveRestore({ ...r, pull }, 'cloud')).rejects.toThrow('rete')
    expect((await a.engine.getMeta())?.contested?.map((x) => x.id)).toEqual([p.id])
    await a.store.backup.undoRestore((await a.store.backup.snapshots())[0].id)
    await a.store.vault.unlock(passphrase)
    if ((await a.engine.getMeta())?.restorePending) await a.engine.resolveRestore(cloud.remote(), 'backup')
    await settle()
    for (const d of [a, b, c]) expect(await d.store.patients.get(p.id)).toBeUndefined()
    expect(cloud.records.get(`patients:${p.id}`)?.deleted).toBe(true)
    expect(await inSnapshots(a, p.id)).toBe(false)
  }, 30_000)

  it('scollegando prima di decidere, il paziente eliminato sparisce dalle istantanee', async () => {
    const { a, b, p, sync, filler, cloud, passphrase } = await setup()
    const copy = await a.store.backup.exportAll()
    await b.store.patients.remove(p.id)
    await sync(b)
    await filler(b, 500)
    await a.store.backup.importAll(copy, { passphrase })
    const r = cloud.remote()
    let n = 0
    const pull: typeof r.pull = async (x, l) => {
      if (n++) throw new Error('rete')
      return r.pull(x, l)
    }
    await expect(a.engine.resolveRestore({ ...r, pull }, 'cloud')).rejects.toThrow('rete')
    expect(await inSnapshots(a, p.id)).toBe(true)
    await a.engine.unlink()
    expect(await inSnapshots(a, p.id)).toBe(false)
  }, 30_000)

  it('foto nuova non ancora scaricabile: si decide quando arriva, e la scheda torna con lei', async () => {
    const { a, b, c, p, settle, card, offlinePull, cloud, passphrase } = await setup()
    const copy = await a.store.backup.exportAll()
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })
    await a.store.photos.add({ patientId: p.id, kind: 'intraorale', date: '2026-12-19', image: file, thumb: file })
    await offlinePull(a)
    await b.store.patients.remove(p.id)
    await offlinePull(b)
    await a.store.backup.importAll(copy, { passphrase })
    await a.engine.resolveRestore({ ...cloud.remote(), getBlob: async () => undefined }, 'cloud')
    expect((await a.engine.getMeta())?.deferred).toHaveLength(1)
    await settle()
    for (const d of [a, b, c]) {
      expect(await d.store.patients.get(p.id)).toBeTruthy()
      expect(await d.store.photos.byPatient(p.id)).toHaveLength(1)
      expect((await card(d))?.kind).toBe('deleted-elsewhere')
    }
    expect((await a.engine.getMeta())?.contested ?? []).toEqual([])
  })

  it('molte eliminazioni senza istantanee: non si accumulano nello stato della sincronizzazione', async () => {
    const { join, a, sync, filler, syncOnePage } = await setup()
    for (let i = 0; i < 30; i++) await a.store.patients.remove((await a.store.patients.save({ firstName: 'X', lastName: `${i}`, studioIds: [] })).id)
    await sync(a)
    await filler(a, 500)
    const d = await join()
    await syncOnePage(d)
    expect((await d.engine.getMeta())?.contested ?? []).toEqual([])
  })
})
