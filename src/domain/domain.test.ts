import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { addDays, ageAt, formatLong, isoWeek, startOfWeek, toMinutes, addMinutes } from './dates'
import { buildGiornale, nextWorkingDay } from './giornale'
import { findOverlaps, findPossibleDuplicates, studiosForDate } from './patients'
import { buildWeeklyRecap, listRecallsDue } from './recap'
import type { Appointment, Patient, Studio } from '../data/types'

async function scenario() {
  const { store } = await freshStore()
  const s1 = await store.studios.save({ name: 'Studio 1', color: '#0f766e', weekdays: [1] })
  const s2 = await store.studios.save({ name: 'Studio 2', color: '#ea7a2e', weekdays: [2] })
  const paro = await store.treatmentTypes.save({ name: 'Parodontale', durationMin: 45, color: '#991b1b', prepare: 'Sonda parodontale' })
  const igiene = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: '#166534' })
  const marco = await store.patients.save({ firstName: 'Marco', lastName: 'Rossi', studioIds: [s1.id], medicalNotes: 'Anticoagulanti' })
  const anna = await store.patients.save({ firstName: 'Anna', lastName: 'Galli', studioIds: [s1.id], allergies: 'lattice' })
  const giulia = await store.patients.save({ firstName: 'Giulia', lastName: 'Ferri', studioIds: [s2.id] })
  const appt = (patientId: string, date: string, time: string, treatmentTypeId: string, studioId = s1.id, status: Appointment['status'] = 'previsto', durationMin = 45) =>
    store.appointments.save({ patientId, date, time, treatmentTypeId, studioId, status, durationMin })
  return { store, s1, s2, paro, igiene, marco, anna, giulia, appt }
}

describe('date', () => {
  it('calcoli sulle date locali', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(startOfWeek('2026-12-20')).toBe('2026-12-14') // domenica → lunedì prima
    expect(startOfWeek('2026-12-14')).toBe('2026-12-14')
    expect(ageAt('1979-03-04', '2026-03-03')).toBe(46)
    expect(ageAt('1979-03-04', '2026-03-04')).toBe(47)
    expect(formatLong('2026-12-14')).toBe('lunedì 14 dicembre')
    expect(toMinutes('09:30')).toBe(570)
    expect(addMinutes('09:30', 45)).toBe('10:15')
    expect(isoWeek('2026-12-14')).toBe(51)
    expect(isoWeek('2027-01-01')).toBe(53)
    expect(isoWeek('2026-01-01')).toBe(1)
  })
})

describe('giornale', () => {
  it('mette insieme appuntamenti, ultima visita, cosa preparare e avvertenze', async () => {
    const { store, s1, paro, igiene, marco, anna, giulia, appt, s2 } = await scenario()
    await store.visits.save({ patientId: marco.id, date: '2026-06-12', notes: 'Sanguinamento 36-37', nextTime: 'Confrontare il sondaggio con giugno' })
    await store.visits.save({ patientId: marco.id, date: '2026-01-10', notes: 'Tartaro' })
    await appt(anna.id, '2026-12-14', '10:00', igiene.id, s1.id, 'previsto', 40)
    await appt(marco.id, '2026-12-14', '09:00', paro.id)
    await appt(giulia.id, '2026-12-14', '15:00', igiene.id, s2.id, 'previsto', 30)
    await appt(giulia.id, '2026-12-14', '16:00', igiene.id, s2.id, 'annullato')

    const g = await buildGiornale(store, '2026-12-14')
    expect(g.count).toBe(3)
    expect(g.firstTime).toBe('09:00')
    expect(g.endTime).toBe('15:30')
    expect(g.cancelled).toHaveLength(1)
    expect(g.studios.map((s) => [s.studio?.name, s.count])).toEqual([['Studio 1', 2], ['Studio 2', 1]])

    const [m, a, gi] = g.items
    expect(m.patient?.lastName).toBe('Rossi')
    expect(m.lastVisit?.date).toBe('2026-06-12')
    expect(m.previousVisits).toBe(2)
    expect(m.toPrepare).toEqual(['Sonda parodontale', 'Confrontare il sondaggio con giugno'])
    expect(m.alerts).toEqual(['Anticoagulanti'])
    expect(a.alerts).toEqual(['Allergie: lattice'])
    expect(gi.toPrepare).toContain('Nuovo paziente: foto profilo e anamnesi')
    expect(g.prepareSummary.some((l) => l.startsWith('10:00 Anna Galli: Allergie'))).toBe(true)
  })

  it('una visita del giorno stesso non conta come "ultima visita"', async () => {
    const { store, marco, paro, appt } = await scenario()
    await appt(marco.id, '2026-12-14', '09:00', paro.id)
    await store.visits.save({ patientId: marco.id, date: '2026-12-14', notes: 'oggi' })
    const g = await buildGiornale(store, '2026-12-14')
    expect(g.items[0].lastVisit).toBeUndefined()
  })

  it('trova il prossimo giorno di lavoro', async () => {
    const { store, marco, anna, igiene, s2, appt } = await scenario()
    await appt(marco.id, '2026-12-17', '14:00', igiene.id, s2.id)
    await appt(anna.id, '2026-12-17', '09:00', igiene.id, s2.id)
    expect(await nextWorkingDay(store, '2026-12-14')).toEqual({ date: '2026-12-17', count: 2, firstTime: '09:00', studioIds: [s2.id] })
    expect(await nextWorkingDay(store, '2026-12-17')).toBeUndefined()
  })
})

describe('recap settimanale', () => {
  it('conta sedute fatte, tipi, studi, nuovi pazienti e confronta con la settimana prima', async () => {
    const { store, s1, s2, paro, igiene, marco, anna, giulia, appt } = await scenario()
    await appt(marco.id, '2026-12-08', '09:00', paro.id, s1.id, 'fatto') // settimana prima
    await appt(marco.id, '2026-12-14', '09:00', paro.id, s1.id, 'fatto')
    await appt(anna.id, '2026-12-14', '10:00', igiene.id, s1.id, 'fatto', 40)
    await appt(giulia.id, '2026-12-15', '09:00', igiene.id, s2.id, 'fatto', 30)
    await appt(anna.id, '2026-12-16', '09:00', igiene.id, s1.id, 'non_presentato')
    await appt(anna.id, '2026-12-22', '09:00', igiene.id, s1.id) // settimana dopo
    const r = await buildWeeklyRecap(store, '2026-12-17')
    expect(r.current.from).toBe('2026-12-14')
    expect(r.current.seen).toBe(3)
    expect(r.current.uniquePatients).toBe(3)
    expect(r.current.noShow).toBe(1)
    expect(r.current.minutes).toBe(45 + 40 + 30)
    expect(r.current.newPatients).toBe(2) // Anna e Giulia: Marco era già venuto l'8
    expect(r.current.perTreatment).toEqual([{ treatmentTypeId: igiene.id, count: 2 }, { treatmentTypeId: paro.id, count: 1 }])
    expect(r.current.perStudio.find((s) => s.studioId === s2.id)?.minutes).toBe(30)
    expect(r.current.perDay.map((d) => d.count)).toEqual([2, 1, 0, 0, 0, 0, 0])
    expect(r.previous.seen).toBe(1)
    expect(r.nextWeekPlanned).toBe(1)
  })

  it('elenca i richiami scaduti senza appuntamento futuro', async () => {
    const { store, marco, anna, igiene, appt } = await scenario()
    await store.visits.save({ patientId: marco.id, date: '2026-06-01', notes: '', nextRecall: '2026-12' })
    await store.visits.save({ patientId: anna.id, date: '2026-06-01', notes: '', nextRecall: '2026-11' })
    await appt(anna.id, '2026-12-20', '09:00', igiene.id)
    expect(await listRecallsDue(store, '2026-12-14')).toEqual([{ patientId: marco.id, recall: '2026-12' }])
  })
})

describe('pazienti', () => {
  const p = (o: Partial<Patient>): Patient => ({ id: Math.random().toString(), createdAt: '', updatedAt: '', firstName: '', lastName: '', studioIds: [], ...o })
  it('riconosce i possibili omonimi', () => {
    const existing = [
      p({ id: 'a', firstName: 'Mario', lastName: 'Rossi', birthDate: '1980-01-01' }),
      p({ id: 'b', firstName: 'Mário', lastName: 'ROSSI', birthDate: '1990-05-05' }),
      p({ id: 'c', firstName: 'Luca', lastName: 'Verdi', taxCode: 'VRDLCU80A01F205X' }),
    ]
    const res = findPossibleDuplicates({ firstName: 'mario', lastName: 'rossi', birthDate: '1990-05-05' }, existing)
    expect(res.map((r) => [r.patient.id, r.level])).toEqual([['b', 'stesso_nome_e_data'], ['a', 'stesso_nome']])
    expect(findPossibleDuplicates({ firstName: 'X', lastName: 'Y', taxCode: 'vrdlcu80a01f205x' }, existing)[0].level).toBe('stesso_nome_e_data')
    expect(findPossibleDuplicates({ id: 'a', firstName: 'Mario', lastName: 'Rossi' }, existing.slice(0, 1))).toEqual([])
  })

  it('trova gli studi del giorno e le sovrapposizioni', () => {
    const studios = [
      { id: '1', weekdays: [1, 3] },
      { id: '2', weekdays: [2] },
      { id: '3', weekdays: [1], archived: true },
    ] as Studio[]
    expect(studiosForDate(studios, '2026-12-14').map((s) => s.id)).toEqual(['1'])
    const day = [
      { id: 'x', date: '2026-12-14', time: '09:00', durationMin: 45, status: 'previsto' },
      { id: 'y', date: '2026-12-14', time: '11:00', durationMin: 30, status: 'annullato' },
    ] as Appointment[]
    expect(findOverlaps({ date: '2026-12-14', time: '09:30', durationMin: 30 }, day).map((a) => a.id)).toEqual(['x'])
    expect(findOverlaps({ date: '2026-12-14', time: '09:45', durationMin: 30 }, day)).toEqual([])
    expect(findOverlaps({ date: '2026-12-14', time: '11:00', durationMin: 30 }, day)).toEqual([])
    expect(findOverlaps({ id: 'x', date: '2026-12-14', time: '09:00', durationMin: 45 }, day)).toEqual([])
  })
})
