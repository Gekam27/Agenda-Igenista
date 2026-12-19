import { describe, expect, it } from 'vitest'
import type { Appointment, Deadline, EcmCourse, Studio } from '../data/types'
import { freshStore } from '../test/helpers'
import { FakeCloud } from '../sync/fakeRemote'
import { createSyncEngine } from '../sync/engine'
import { createDexieStore } from '../data/dexieStore'
import {
  balances,
  completeDeadline,
  deadlineState,
  earnings,
  ecmProgress,
  expectedPaymentDate,
  monthRange,
  nextYear,
  reminders,
  trienniumFor,
} from './work'

const base = { createdAt: '', updatedAt: '' }
const studio = (id: string, pay: Studio['pay'], extra: Partial<Studio> = {}): Studio => ({ ...base, id, name: id, color: '#000', weekdays: [], pay, ...extra })
let n = 0
const appt = (studioId: string, date: string, status: Appointment['status'] = 'fatto', treatmentTypeId = 'igiene', durationMin = 45): Appointment => ({
  ...base, id: `a${n++}`, studioId, date, time: '09:00', durationMin, patientId: 'p', treatmentTypeId, status,
})

describe('compensi', () => {
  it('ogni modello di pagamento', () => {
    const studios = [
      studio('seduta', { model: 'seduta', amount: 30, byTreatment: { perio: 45 } }),
      studio('perc', { model: 'percentuale', amount: 40, byTreatment: { igiene: 80 } }),
      studio('ora', { model: 'ora', amount: 25 }, { startTime: '09:00', endTime: '13:00' }),
      studio('ora2', { model: 'ora', amount: 20 }),
      studio('giorno', { model: 'giornata', amount: 150, payNoShow: true }),
      studio('fisso', { model: 'mensile', amount: 1000 }),
      studio('senza', undefined),
    ]
    const appts = [
      appt('seduta', '2026-12-01'), appt('seduta', '2026-12-01', 'fatto', 'perio'), appt('seduta', '2026-12-02', 'annullato'), appt('seduta', '2026-12-20', 'previsto'),
      appt('perc', '2026-12-01'), appt('perc', '2026-12-01', 'fatto', 'sbiancamento'),
      appt('ora', '2026-12-01'), appt('ora', '2026-12-01'), appt('ora', '2026-12-08'),
      appt('ora2', '2026-12-03', 'fatto', 'igiene', 90),
      appt('giorno', '2026-12-04'), appt('giorno', '2026-12-05', 'non_presentato'),
      appt('senza', '2026-12-04'),
    ]
    const e = Object.fromEntries(earnings(studios, appts, { months: ['2026-12'] }).map((x) => [x.studioId, x]))
    expect(e.seduta.earned).toBe(75)
    expect(e.seduta.planned).toBe(30)
    expect(e.seduta.sessions).toBe(2)
    expect(e.perc.earned).toBe(32)
    expect(e.perc.incomplete).toBe(true)
    expect(e.ora.earned).toBe(200) // 2 turni da 4 ore
    expect(e.ora2.earned).toBe(30) // 90 minuti di sedute
    expect(e.giorno.earned).toBe(300)
    expect(e.fisso.earned).toBe(1000)
    expect(e.senza.incomplete).toBe(true)
  })

  it('maturato contro incassato, per mese', () => {
    const studios = [studio('s', { model: 'seduta', amount: 50, paymentDays: 10 })]
    const appts = [appt('s', '2026-11-03'), appt('s', '2026-11-10'), appt('s', '2026-12-01')]
    const pays = [{ ...base, id: 'x', studioId: 's', date: '2026-12-05', month: '2026-11', amount: 60 }]
    const b = balances(studios, appts, pays, ['2026-11', '2026-12'])
    expect(b).toEqual([
      { month: '2026-11', studioId: 's', earned: 100, received: 60, due: 40 },
      { month: '2026-12', studioId: 's', earned: 50, received: 0, due: 50 },
    ])
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(expectedPaymentDate('2026-11', studios[0].pay)).toBe('2026-12-10')
  })
})

describe('ECM', () => {
  it('triennio, totale e quanto manca', () => {
    const c = (date: string, credits: number, kind: EcmCourse['kind'] = 'FAD'): EcmCourse => ({ ...base, id: date, title: 't', date, credits, kind })
    const p = ecmProgress([c('2025-12-01', 50), c('2026-03-01', 20), c('2026-09-01', 10.5, 'RES'), c('2027-01-01', 30)], 2026, 150, '2026-12-19')
    expect(p.total).toBe(60.5)
    expect(p.remaining).toBe(89.5)
    expect(p.byYear.map((y) => y.credits)).toEqual([30.5, 30, 0])
    expect(p.byKind).toEqual({ FAD: 50, RES: 10.5 })
    expect(p.perYearLeft).toBe(30) // 2026, 2027, 2028
    expect(trienniumFor(2027)).toBe(2026)
    expect(trienniumFor(2029)).toBe(2029)
  })
})

describe('scadenze', () => {
  const d = (due: string, repeat: Deadline['repeat'] = 'annuale'): Deadline => ({ ...base, id: due, title: 'Albo', category: 'albo', due, repeat })
  it('stato e rinnovo annuale', () => {
    expect(deadlineState(d('2026-12-10'), '2026-12-19')).toBe('scaduta')
    expect(deadlineState(d('2027-01-10'), '2026-12-19')).toBe('imminente')
    expect(deadlineState(d('2027-03-10'), '2026-12-19')).toBe('futura')
    expect(nextYear('2028-02-29')).toBe('2029-02-28')
    expect(completeDeadline(d('2026-12-10'), '2026-12-19')).toMatchObject({ due: '2027-12-10', lastDoneAt: '2026-12-19' })
    expect(completeDeadline(d('2024-01-31'), '2026-12-19').due).toBe('2027-01-31')
    expect(completeDeadline(d('2026-12-10', 'nessuna'), '2026-12-19')).toMatchObject({ done: true, due: '2026-12-10' })
    const r = reminders([d('2027-01-05'), d('2027-06-01')], [{ ...base, id: 'ci', title: "Carta d'identità", category: 'identita', date: '2017-01-01', expires: '2026-12-01', mime: 'image/jpeg', fileName: 'ci.jpg', size: 1 }], '2026-12-19')
    expect(r.map((x) => [x.kind, x.state, x.days])).toEqual([['documento', 'scaduta', -18], ['scadenza', 'imminente', 17]])
  })
})

describe('archivio lavoro (cifrato)', () => {
  it('salva, cifra e sincronizza pagamenti, ECM, scadenze e documenti', async () => {
    const { store, passphrase } = await freshStore()
    const s = await store.studios.save({ name: 'Studio 1', color: '#000', weekdays: [1], pay: { model: 'seduta', amount: 35 } })
    expect((await store.studios.get(s.id))?.pay?.amount).toBe(35)
    await store.payments.save({ studioId: s.id, date: '2026-12-05', month: '2026-11', amount: 420, reference: 'FT 12/2026' })
    await store.ecm.save({ title: 'Parodontologia oggi', date: '2026-10-02', credits: 12, kind: 'FAD' })
    await store.deadlines.save({ title: 'Polizza RC', category: 'assicurazione', due: '2027-01-01', repeat: 'annuale' })
    const doc = await store.docs.save({
      title: 'Polizza 2027', category: 'assicurazione', date: '2026-12-19', expires: '2027-12-31',
      file: new Blob([new Uint8Array([37, 80, 68, 70])], { type: 'application/pdf' }), fileName: 'polizza.pdf',
    })
    expect(doc.size).toBe(4)
    expect(await store.docs.thumb(doc.id)).toBeUndefined()
    // Modifica senza cambiare il file: il file resta leggibile.
    await store.docs.save({ id: doc.id, title: 'Polizza RC 2027', category: 'assicurazione', date: '2026-12-19' })
    expect((await store.docs.get(doc.id))?.title).toBe('Polizza RC 2027')
    expect(new Uint8Array(await (await store.docs.file(doc.id))!.arrayBuffer())).toEqual(new Uint8Array([37, 80, 68, 70]))
    const raw = JSON.stringify(await Promise.all(['payments', 'ecm', 'deadlines', 'docs'].map((t) => store.db.table(t).toArray())))
    expect(raw).not.toMatch(/FT 12\/2026|Parodontologia|Polizza|polizza\.pdf|"amount"|"credits"|"title"/)

    // Il cloud non ha ancora la migrazione 0009: il resto si sincronizza lo stesso.
    const cloud = new FakeCloud()
    cloud.allowedTables = ['studios', 'treatmentTypes', 'patients', 'appointments', 'visits', 'photos', 'shares', 'consents', 'aiNotes']
    const a = createSyncEngine(store, { allowTestKdf: true })
    await a.link(cloud.remote())
    expect((await a.getMeta())?.waitingTables?.sort()).toEqual(['deadlines', 'docs', 'ecm', 'payments'])
    expect(await a.pendingCount()).toBe(4)
    expect([...cloud.records.values()].map((r) => r.tbl)).toEqual(['studios'])

    // Migrazione eseguita: tutto parte.
    cloud.allowedTables = undefined
    await a.sync(cloud.remote())
    expect((await a.getMeta())?.waitingTables).toEqual([])
    expect(await a.pendingCount()).toBe(0)

    const b = createDexieStore({ dbName: `work-b-${Date.now()}`, fastKdfForTests: true })
    const eb = createSyncEngine(b, { allowTestKdf: true })
    await eb.adoptRemoteVault(cloud.remote())
    await b.vault.unlock(passphrase)
    await eb.sync(cloud.remote())
    expect((await b.payments.list())[0].amount).toBe(420)
    expect((await b.ecm.list())[0].credits).toBe(12)
    expect(new Uint8Array(await (await b.docs.file(doc.id))!.arrayBuffer())).toEqual(new Uint8Array([37, 80, 68, 70]))

    // Backup e ripristino portano anche i documenti.
    const file = await store.backup.exportAll()
    await store.backup.wipe()
    await store.backup.importAll(file, { passphrase })
    expect((await store.docs.list()).length).toBe(1)
    expect(new Uint8Array(await (await store.docs.file(doc.id))!.arrayBuffer())).toEqual(new Uint8Array([37, 80, 68, 70]))
  })
})

describe('da incassare', () => {
  it('ignora i mesi prima di quando tieni il conto', () => {
    const studios = [studio('s', { model: 'seduta', amount: 50, trackFrom: '2026-12' })]
    const b = balances(studios, [appt('s', '2026-11-03'), appt('s', '2026-12-01')], [], ['2026-11', '2026-12'])
    expect(b.map((x) => x.month)).toEqual(['2026-12'])
  })
})
