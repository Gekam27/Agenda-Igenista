import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import type { Appointment } from '../data/types'
import { addDays } from './dates'
import { at, briefMinutes, buildBriefText, MAX_WORDS, spokenTime } from './brief'
import { buildGiornale } from './giornale'
import { buildMoments } from './moments'
import { encouragement, indexTrend } from './progress'

async function scenario() {
  const { store } = await freshStore()
  const s1 = await store.studios.save({ name: 'Studio 1', color: '#257DE0', weekdays: [1] })
  const s2 = await store.studios.save({ name: 'Studio 2', color: '#F47230', weekdays: [1] })
  const paro = await store.treatmentTypes.save({ name: 'Parodontale', durationMin: 45, color: '#991b1b', prepare: 'Sonda parodontale' })
  const igiene = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: '#166534' })
  const marco = await store.patients.save({ firstName: 'Marco', lastName: 'Rossi', studioIds: [s1.id] })
  const anna = await store.patients.save({ firstName: 'Anna', lastName: 'Galli', studioIds: [s1.id], allergies: 'lattice' })
  const appt = (patientId: string, date: string, time: string, treatmentTypeId: string, studioId = s1.id, status: Appointment['status'] = 'previsto', durationMin = 45) =>
    store.appointments.save({ patientId, date, time, treatmentTypeId, studioId, status, durationMin })
  return { store, s1, s2, paro, igiene, marco, anna, appt }
}

describe('giornale letto ad alta voce', () => {
  it('dice orari a voce', () => {
    expect(spokenTime('09:00')).toBe('9')
    expect(spokenTime('13:30')).toBe('13 e 30')
    expect(at('13:30')).toBe('alle 13 e 30')
  })

  it('saluta per nome e racconta tutte le visite, senza tagliare', async () => {
    const { store, s2, paro, igiene, marco, anna, appt } = await scenario()
    await store.visits.save({ patientId: marco.id, date: '2026-06-01', notes: 'segreto clinico', nextTime: 'Confrontare il sondaggio' })
    await appt(marco.id, '2026-12-14', '09:00', paro.id)
    await appt(anna.id, '2026-12-14', '10:00', igiene.id)
    await appt(anna.id, '2026-12-14', '15:00', igiene.id, s2.id, 'previsto', 30)
    const g = await buildGiornale(store, '2026-12-14')
    const text = buildBriefText(g, { today: '2026-12-14', now: '07:10', name: 'Lucrezia' })
    expect(text).toMatch(/^(Buongiorno|Ciao) Lucrezia/)
    expect(text).toContain('lunedì 14 dicembre')
    expect(text).toMatch(/tre visite tra Studio 1 e Studio 2/)
    expect(text).toContain('alle 9, Marco Rossi, parodontale')
    expect(text).toContain('Poi ti sposti allo Studio 2')
    expect(text).toContain('Attenzione: allergie: lattice')
    expect(text).toContain('Da preparare: Sonda parodontale; Confrontare il sondaggio.')
    expect(text).toContain('avevi scritto: segreto clinico')
    // Stesso giorno, stesso testo; di sera cambia il saluto.
    expect(buildBriefText(g, { today: '2026-12-14', now: '07:10', name: 'Lucrezia' })).toBe(text)
    expect(buildBriefText(g, { today: '2026-12-14', now: '21:00', name: 'Lucrezia' })).toMatch(/[Bb]uonasera Lucrezia|Ciao Lucrezia, buonasera/)
  })

  it('cambia le frasi da un giorno all’altro', async () => {
    const { store, igiene, marco, appt } = await scenario()
    const texts = new Set<string>()
    for (let i = 0; i < 6; i++) {
      const d = addDays('2026-12-14', i * 7)
      await appt(marco.id, d, '09:00', igiene.id)
      texts.add(buildBriefText(await buildGiornale(store, d), { today: d }).replace(/\d+ \w+bre|\d+ gennaio/g, ''))
    }
    expect(texts.size).toBeGreaterThan(1)
  })

  it('giorno libero', async () => {
    const { store } = await scenario()
    const t = buildBriefText(await buildGiornale(store, '2026-12-15'), { today: '2026-12-14', now: '21:00' })
    expect(t).toContain('martedì 15 dicembre')
    expect(t).toContain('Domani non ci sono appuntamenti. Giornata libera.')
  })
})

describe('giornale lungo', () => {
  it('legge tutto ma resta entro 8 minuti', async () => {
    const { store, igiene, marco, appt } = await scenario()
    const long = Array.from({ length: 150 }, (_, i) => `parola${i}`).join(' ')
    for (let h = 8; h < 19; h++) {
      const p = await store.patients.save({ firstName: `Nome${h}`, lastName: 'Prova', studioIds: [] })
      await store.visits.save({ patientId: p.id, date: '2026-12-01', notes: long, plaqueIndex: 20 })
      await appt(p.id, '2026-12-14', `${String(h).padStart(2, '0')}:00`, igiene.id)
    }
    await appt(marco.id, '2026-12-14', '19:00', igiene.id)
    const text = buildBriefText(await buildGiornale(store, '2026-12-14'), { today: '2026-12-14' })
    expect(text.split(/\s+/).length).toBeLessThanOrEqual(MAX_WORDS)
    for (let h = 8; h < 19; h++) expect(text).toContain(`Nome${h} Prova`)
    expect(text).toContain('Marco Rossi')
    expect(briefMinutes(text)).toBeGreaterThanOrEqual(4)
  })
})

describe('progressi del paziente', () => {
  it('calcola andamento e frase', async () => {
    const { store, marco } = await scenario()
    await store.visits.save({ patientId: marco.id, date: '2026-01-10', notes: 'x', plaqueIndex: 60, bleedingIndex: 40 })
    await store.visits.save({ patientId: marco.id, date: '2026-06-10', notes: 'x', plaqueIndex: 35, bleedingIndex: 25 })
    await store.visits.save({ patientId: marco.id, date: '2026-12-10', notes: 'x', plaqueIndex: 20, bleedingIndex: 10 })
    const visits = await store.visits.byPatient(marco.id)
    const p = indexTrend(visits, 'plaqueIndex')
    expect(p.points.map((x) => x.value)).toEqual([60, 35, 20])
    expect(p.improvement).toBe(40)
    expect(p.sinceLast).toBe(15)
    expect(encouragement(p, indexTrend(visits, 'bleedingIndex'))).toContain('migliore di sempre')
  })
})

describe('momenti del recap', () => {
  it('trova il più migliorato, la settimana più leggera e i nuovi', async () => {
    const { store, igiene, marco, anna, appt } = await scenario()
    // Due mesi di settimane piene (3 sedute) per Marco, poi una settimana con 1 sola seduta.
    for (let w = 1; w <= 10; w++) {
      const d = addDays('2026-12-14', -7 * w)
      for (const t of ['09:00', '10:00', '11:00']) await appt(marco.id, d, t, igiene.id, undefined, 'fatto')
    }
    await store.visits.save({ patientId: anna.id, date: '2026-09-01', notes: '', bleedingIndex: 45 })
    await appt(anna.id, '2026-12-15', '09:00', igiene.id, undefined, 'fatto')
    await store.visits.save({ patientId: anna.id, date: '2026-12-15', notes: '', bleedingIndex: 15 })
    const m = await buildMoments(store, '2026-12-16')
    expect(m.map((x) => x.kind)).toEqual(['improved', 'lightest', 'gums', 'welcome'].filter((k) => m.some((x) => x.kind === k)))
    expect(m[0]).toMatchObject({ kind: 'improved', title: 'Anna Galli', detail: 'Sanguinamento dal 45% al 15%' })
    expect(m.find((x) => x.kind === 'lightest')?.title).toBe('La settimana più leggera da 2 mesi')
    expect(m.some((x) => x.kind === 'welcome')).toBe(true)
  })

  it('niente momenti in una settimana vuota', async () => {
    const { store } = await scenario()
    expect(await buildMoments(store, '2026-12-16')).toEqual([])
  })
})
