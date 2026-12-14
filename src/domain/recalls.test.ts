import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { addMonths, buildRecallList, fillRecallMessage, whatsappLink, whatsappNumber } from './recalls'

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
