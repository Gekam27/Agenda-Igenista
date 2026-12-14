import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { DEFAULT_RECALL_MESSAGE, addMonths, buildRecallList, fillRecallMessage, whatsappLink, whatsappNumber } from './recalls'
import { firstFreeSlot, studioDays, studioDaysText } from './recallDays'

describe('richiami', () => {
  it('mesi e numeri WhatsApp', () => {
    expect(addMonths('2026-08', 6)).toBe('2027-02')
    expect(whatsappNumber('333 123 4567')).toBe('393331234567')
    expect(whatsappNumber('+39 333-1234567')).toBe('393331234567')
    expect(whatsappNumber('0041 79 123 45 67')).toBe('41791234567')
    expect(whatsappNumber('06 1234567')).toBe('39061234567')
    expect(whatsappNumber('12')).toBeUndefined()
    expect(whatsappLink(undefined, 'x')).toBeUndefined()
    expect(whatsappLink('3331234567', 'Ciao Anna!')).toBe('https://wa.me/393331234567?text=Ciao%20Anna!')
    expect(fillRecallMessage('Ciao {nome} {cognome}, {studio}, {mesi} mesi', { firstName: 'Anna', lastName: 'Galli', studio: 'Studio 1', months: 6 }))
      .toBe('Ciao Anna Galli, Studio 1, 6 mesi')
  })

  it('lista: scadenze, intervallo per paziente, studio, stato', async () => {
    const { store } = await freshStore()
    const s1 = await store.studios.save({ name: 'Studio 1', color: 's1', weekdays: [1] })
    const s2 = await store.studios.save({ name: 'Studio 2', color: 's2', weekdays: [2] })
    const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: '#000' })
    const p = (firstName: string, studioId: string, recallMonths?: number) =>
      store.patients.save({ firstName, lastName: 'X', studioIds: [studioId], recallMonths })
    const anna = await p('Anna', s1.id) // 6 mesi: 2026-06 → 2026-12, in scadenza
    const bea = await p('Bea', s1.id, 3) // 3 mesi: 2026-06 → 2026-09, scaduta
    const carla = await p('Carla', s2.id) // 2026-09 → 2027-03, fuori
    const dora = await p('Dora', s2.id) // nextRecall esplicito 2027-01, entro 4 settimane
    const ezio = await p('Ezio', s1.id) // scaduto ma già prenotato
    await p('Fede', s1.id) // mai visto: fuori
    await store.visits.save({ patientId: anna.id, date: '2026-06-10', notes: '' })
    await store.visits.save({ patientId: bea.id, date: '2026-06-10', notes: '' })
    await store.visits.save({ patientId: carla.id, date: '2026-09-10', notes: '' })
    await store.visits.save({ patientId: dora.id, date: '2026-09-10', notes: '', nextRecall: '2027-01' })
    await store.visits.save({ patientId: ezio.id, date: '2026-05-10', notes: '' })
    await store.appointments.save({ patientId: ezio.id, date: '2026-12-20', time: '10:00', durationMin: 40, studioId: s1.id, treatmentTypeId: t.id, status: 'previsto' })

    const list = await buildRecallList(store, '2026-12-14')
    expect(list.map((x) => [x.patient.firstName, x.due, x.state])).toEqual([
      ['Bea', '2026-09', 'da_contattare'],
      ['Anna', '2026-12', 'da_contattare'],
      ['Dora', '2027-01', 'da_contattare'],
      ['Ezio', '2026-11', 'prenotato'],
    ])
    expect(list[0].overdue).toBe(true)
    expect(list[1].overdue).toBe(false)

    expect((await buildRecallList(store, '2026-12-14', { studioId: s2.id })).map((x) => x.patient.firstName)).toEqual(['Dora'])

    // Segnata come contattata per questa scadenza
    await store.patients.save({ ...anna, recallContact: { status: 'contattato', at: '2026-12-14T09:00:00Z', due: '2026-12' } })
    // Uno stato vecchio (altra scadenza) non conta
    await store.patients.save({ ...bea, recallContact: { status: 'prenotato', at: '2026-03-01T09:00:00Z', due: '2026-03' } })
    const after = await buildRecallList(store, '2026-12-14')
    expect(after.find((x) => x.patient.id === anna.id)?.state).toBe('contattato')
    expect(after.find((x) => x.patient.id === bea.id)?.state).toBe('da_contattare')

    // Intervallo predefinito dalle impostazioni
    await store.settings.save({ ...(await store.settings.get()), recallMonthsDefault: 12 })
    expect((await buildRecallList(store, '2026-12-14')).some((x) => x.patient.id === anna.id)).toBe(false)
  })
})

describe('richiami nei giorni di studio', () => {
  const studio = { id: 's1', name: 'Studio 1', color: '#000', weekdays: [2, 4], startTime: '09:00', endTime: '13:00', createdAt: '', updatedAt: '' }
  const appt = (date: string, time: string, durationMin: number, studioId = 's1') =>
    ({ id: `${date}${time}`, date, time, durationMin, studioId, patientId: 'p', treatmentTypeId: 't', status: 'previsto' as const, createdAt: '', updatedAt: '' })

  it('trova il primo buco libero', () => {
    expect(firstFreeSlot('09:00', '13:00', [], 45)).toBe('09:00')
    expect(firstFreeSlot('09:00', '13:00', [appt('x', '09:00', 60), appt('x', '10:30', 40)], 45)).toBe('11:15')
    expect(firstFreeSlot('09:00', '10:00', [appt('x', '09:00', 30)], 45)).toBeUndefined()
  })

  it('propone i giorni in cui sei già in quello studio', () => {
    // 14/12/2026 è lunedì: martedì 15, giovedì 17, martedì 22…
    const appts = [
      appt('2026-12-15', '09:00', 240), // martedì 15 pieno
      appt('2026-12-17', '09:00', 45), // giovedì 17: libero dalle 9:45
      appt('2026-12-19', '10:00', 40), // sabato 19: non è un giorno fisso ma ci sei
      appt('2026-12-22', '09:00', 40, 's2'), // martedì 22 sei in un altro studio
    ]
    const days = studioDays(studio, appts, '2026-12-14')
    expect(days).toEqual([
      { date: '2026-12-17', time: '09:45', booked: 1 },
      { date: '2026-12-19', time: '09:00', booked: 1 },
      { date: '2026-12-24', time: '09:00', booked: 0 },
    ])
    expect(studioDaysText(days)).toBe('giovedì 17 dicembre alle 9:45, sabato 19 dicembre alle 9:00 o giovedì 24 dicembre alle 9:00')
    expect(studioDays({ ...studio, startTime: undefined, endTime: undefined }, [], '2026-12-14', { count: 2 }))
      .toEqual([{ date: '2026-12-15', booked: 0 }, { date: '2026-12-17', booked: 0 }])
  })

  it('mette i giorni nel messaggio, o toglie la frase se non ce ne sono', () => {
    const v = { firstName: 'Anna', lastName: 'Galli', studio: 'Studio 1', months: 6 }
    expect(fillRecallMessage(DEFAULT_RECALL_MESSAGE, { ...v, days: 'giovedì 17 dicembre alle 9:45' }))
      .toContain('Avrei posto giovedì 17 dicembre alle 9:45. Mi dica')
    expect(fillRecallMessage(DEFAULT_RECALL_MESSAGE, v)).toContain('appuntamento? Mi dica pure')
    expect(fillRecallMessage('Ciao {nome}!', { ...v, days: 'sabato 19 dicembre' }))
      .toBe('Ciao Anna!\n\nAvrei posto sabato 19 dicembre: le andrebbe bene?')
  })
})
