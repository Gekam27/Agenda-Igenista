import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { Anonymizer, exportDay, exportPatient, exportWeek } from './aiExport'

async function setup() {
  const { store } = await freshStore()
  const s1 = await store.studios.save({ name: 'Studio 1', color: 's1', weekdays: [1], address: 'Via Roma 1' })
  const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 45, color: '#000', prepare: 'Ultrasuoni' })
  const anna = await store.patients.save({
    firstName: 'Anna', lastName: 'Galli', birthDate: '1980-03-02', taxCode: 'GLLNNA80C42H501X',
    phone: '333 123 4567', email: 'anna@example.com', studioIds: [s1.id], allergies: 'Lattice', dentist: 'Dott. Neri',
  })
  const marco = await store.patients.save({ firstName: 'Mario', lastName: 'Rossi', studioIds: [s1.id] })
  const marta = await store.patients.save({ firstName: 'Marta', lastName: 'Russo', studioIds: [s1.id] })
  await store.visits.save({
    patientId: anna.id, date: '2026-06-10', studioId: s1.id, treatmentTypeId: t.id,
    notes: 'Anna riferisce sensibilità. Richiamare al 333-1234567 o anna@example.com, CF GLLNNA80C42H501X. Visita del 2026-06-10.',
    plaqueIndex: 30, bleedingIndex: 12, nextTime: 'Portare scovolino', nextRecall: '2026-12',
  })
  const a1 = await store.appointments.save({ patientId: anna.id, date: '2026-12-14', time: '09:00', durationMin: 45, studioId: s1.id, treatmentTypeId: t.id, status: 'fatto' })
  await store.appointments.save({ patientId: marco.id, date: '2026-12-14', time: '10:00', durationMin: 45, studioId: s1.id, treatmentTypeId: t.id, status: 'previsto' })
  await store.appointments.save({ patientId: marta.id, date: '2026-12-15', time: '10:00', durationMin: 45, studioId: s1.id, treatmentTypeId: t.id, status: 'previsto' })
  await store.appointments.save({ patientId: marta.id, date: '2026-12-22', time: '10:00', durationMin: 45, studioId: s1.id, treatmentTypeId: t.id, status: 'previsto' })
  await store.visits.save({ patientId: anna.id, appointmentId: a1.id, date: '2026-12-14', studioId: s1.id, treatmentTypeId: t.id, notes: 'Tutto bene', plaqueIndex: 20 })
  return { store, anna, marco, marta }
}

const SECRETS = ['Galli', 'Anna', 'GLLNNA80C42H501X', '333', '1234567', 'anna@example.com', 'Via Roma', 'Neri']

describe('esporta per la tua AI', () => {
  it('etichette: iniziali e omonimi', () => {
    const an = new Anonymizer()
    expect(an.label({ id: '1', firstName: 'Mario', lastName: 'Rossi' } as never)).toBe('M.R.')
    expect(an.label({ id: '2', firstName: 'Marta', lastName: 'Russo' } as never)).toBe('M.R. (2)')
    expect(an.label({ id: '1', firstName: 'Mario', lastName: 'Rossi' } as never)).toBe('M.R.')
    expect(an.scrub('Mario Rossi e Rossi Mario, tel +39 347 765 4321')).toBe('M.R. e M.R., tel [telefono]')
    expect(an.scrub('Seduta del 2026-12-14')).toBe('Seduta del 2026-12-14')
  })

  it('giornata anonima: niente nomi, contatti, codice fiscale', async () => {
    const { store } = await setup()
    const r = await exportDay(store, '2026-12-14', { request: 'Preparami la giornata.' })
    for (const s of SECRETS) expect(r.text).not.toContain(s)
    expect(r.text).toContain('## 9:00 · A.G., 46 anni')
    expect(r.text).toContain('M.R.')
    expect(r.text).toContain('Allergie: Lattice')
    expect(r.text).toContain('placca 30%')
    expect(r.text).toContain('A.G. riferisce sensibilità')
    expect(r.text).toContain('[telefono]')
    expect(r.text).toContain('Visita del 2026-06-10')
    expect(r.text).toContain('Visita di oggi')
    expect(r.text).toMatch(/## Cosa ti chiedo\n\nPreparami la giornata\./)
    expect(r.patients).toBe(2)
  })

  it('scheda paziente sempre anonima: niente nomi, dentista o contatti', async () => {
    const { store, anna } = await setup()
    const r = (await exportPatient(store, anna.id, { today: '2026-12-14' }))!
    for (const s of ['Anna Galli', 'Galli', 'Dott. Neri', 'GLLNNA80C42H501X', '1234567', 'anna@example.com', 'Via Roma']) expect(r.text).not.toContain(s)
    expect(r.text).toContain('Visite registrate: 2')
  })

  it('paziente anonimo: niente dentista', async () => {
    const { store, anna } = await setup()
    const r = (await exportPatient(store, anna.id, { today: '2026-12-14' }))!
    for (const s of SECRETS) expect(r.text).not.toContain(s)
    expect(r.title).toBe('Scheda paziente A.G.')
  })

  it('le note che citano altri pazienti (familiari, archiviati, nomi composti) non ne riportano il nome', async () => {
    const { store, anna } = await setup()
    await store.patients.save({ firstName: 'Maria Teresa', lastName: "D'Ambrosio", studioIds: [] })
    await store.patients.save({ firstName: 'Niccolò', lastName: 'Verdi', studioIds: [], archived: true })
    await store.patients.save({ firstName: 'Rosa', lastName: 'Li', studioIds: [] })
    await store.visits.save({ patientId: anna.id, date: '2026-12-01', notes: "Sorella di Teresa D'Ambrosio, accompagna Niccolò. rosa li in sala. Gengiva rosa e compatta." })
    await store.patients.save({ firstName: 'LUCIA', lastName: 'VERDINI', studioIds: [] })
    await store.patients.save({ firstName: 'Marta', lastName: 'Bellini', studioIds: [] })
    await store.patients.save({ firstName: 'Nicolo\u0300', lastName: 'Della Valle', studioIds: [] })
    await store.visits.save({ patientId: anna.id, date: '2026-12-02', notes: 'Madre Verdini, cugina Lucia, sorella BELLINI, zio Nicolò. Della mucosa: arrossata.' })
    const texts = [
      (await exportPatient(store, anna.id, { today: '2026-12-14' }))!.text,
      (await exportDay(store, '2026-12-14', {})).text,
      (await exportWeek(store, '2026-12-01', { today: '2026-12-14' })).text,
    ]
    for (const t of texts) {
      expect(t).toContain('Gengiva rosa e compatta')
      expect(t).toContain('Della mucosa')
      for (const s of ['Verdini', 'Lucia', 'BELLINI', 'Nicol', 'Teresa', 'Ambrosio', 'Niccolò', 'rosa li']) expect(t).not.toContain(s)
    }
  })

  it('settimana: numeri, giorni, settimana prossima', async () => {
    const { store } = await setup()
    const r = await exportWeek(store, '2026-12-16', { today: '2026-12-16' })
    for (const s of SECRETS) expect(r.text).not.toContain(s)
    expect(r.text).toContain('Sedute fatte: 1')
    expect(r.text).toContain('### Lunedì 14 dicembre')
    expect(r.text).toContain('### Martedì 15 dicembre')
    expect(r.text).toContain('## Settimana prossima')
    expect(r.text).toContain('### Martedì 22 dicembre')
    expect(r.text).toContain('M.R. (2)')
  })
})

describe('domanda in fondo', () => {
  it('withRequest', async () => {
    const { withRequest } = await import('./aiExport')
    expect(withRequest('# T\n\ntesto\n', 'Ciao?')).toBe('# T\n\ntesto\n\n## Cosa ti chiedo\n\nCiao?\n')
    expect(withRequest('# T\n', '  ')).toBe('# T\n')
  })
})
