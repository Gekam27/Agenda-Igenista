import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { ChangedElsewhereError, GoneElsewhereError, savePatientEdit, saveVisitEdit } from './rebase'
import type { ApprovedNote, Patient, Visit } from './types'

/**
 * Un modulo aperto su una versione del record, mentre un altro dispositivo (o un'altra scheda) ne salva una
 * nuova: il salvataggio del modulo non deve riportare indietro ciò che l'utente non ha toccato, né coprire in
 * silenzio lo stesso campo. Dati sintetici.
 */
describe('salvare un modulo aperto su una versione superata', () => {
  async function patient() {
    const { store } = await freshStore()
    const base = await store.patients.save({ firstName: 'Mario', lastName: 'Prova', studioIds: ['s1'], phone: '333 000' })
    return { store, base }
  }

  it("l'allergia aggiunta altrove resta se qui si cambia solo il telefono", async () => {
    const { store, base } = await patient()
    await store.patients.save({ ...base, allergies: 'penicillina' })
    const saved = await savePatientEdit(store, { ...base, phone: '333 111' }, base)
    expect(saved).toMatchObject({ allergies: 'penicillina', phone: '333 111' })
    expect(await store.patients.get(base.id)).toMatchObject({ allergies: 'penicillina', phone: '333 111' })
  })

  it('un campo cancellato altrove non ricompare', async () => {
    const { store, base } = await patient()
    const { phone: _p, ...without } = base
    await store.patients.save(without as Patient)
    await savePatientEdit(store, { ...base, dentist: 'Dott. Finto' }, base)
    const now = await store.patients.get(base.id)
    expect(now?.phone).toBeUndefined()
    expect(now?.dentist).toBe('Dott. Finto')
  })

  it('stesso campo cambiato in due modi: si ferma, non scrive, e dice quale', async () => {
    const { store, base } = await patient()
    const other = await store.patients.save({ ...base, allergies: 'penicillina' })
    const err = await savePatientEdit(store, { ...base, allergies: 'lattice' }, base).catch((e) => e)
    expect(err).toBeInstanceOf(ChangedElsewhereError)
    expect(err.fields).toEqual(['allergies'])
    expect(err.current).toMatchObject({ allergies: 'penicillina', updatedAt: other.updatedAt })
    // La bozza da riproporre: la scelta dell'utente sul campo conteso, il resto aggiornato.
    expect(err.merged.allergies).toBe('lattice')
    expect((await store.patients.get(base.id))?.allergies).toBe('penicillina')
    // Dopo aver visto l'altra versione, il secondo salvataggio passa.
    await savePatientEdit(store, err.merged, err.current)
    expect((await store.patients.get(base.id))?.allergies).toBe('lattice')
  })

  it('stessa modifica da due parti: nessun avviso', async () => {
    const { store, base } = await patient()
    await store.patients.save({ ...base, allergies: 'lattice' })
    await expect(savePatientEdit(store, { ...base, allergies: 'lattice' }, base)).resolves.toMatchObject({ allergies: 'lattice' })
  })

  it('studi: quello aggiunto altrove (dal nuovo appuntamento) resta', async () => {
    const { store, base } = await patient()
    await store.patients.save({ ...base, studioIds: ['s1', 's2'] })
    await savePatientEdit(store, { ...base, phone: '1' }, base)
    expect((await store.patients.get(base.id))?.studioIds).toEqual(['s1', 's2'])
  })

  it('paziente cancellato altrove: il modulo non lo fa tornare', async () => {
    const { store, base } = await patient()
    await store.patients.remove(base.id)
    await expect(savePatientEdit(store, { ...base, phone: '1' }, base)).rejects.toBeInstanceOf(GoneElsewhereError)
    expect(await store.patients.get(base.id)).toBeUndefined()
  })

  it('visita: note scritte altrove e indici scritti qui convivono; note contro note si ferma', async () => {
    const { store, base: p } = await patient()
    const base = await store.visits.save({ patientId: p.id, date: '2026-12-01', notes: 'prima' })
    await store.visits.save({ ...base, notes: 'scritte in poltrona' })
    await saveVisitEdit(store, { ...base, plaqueIndex: 20 }, base)
    expect(await store.visits.get(base.id)).toMatchObject({ notes: 'scritte in poltrona', plaqueIndex: 20 })
    const err = await saveVisitEdit(store, { ...base, notes: 'scritte dal PC' }, base).catch((e) => e)
    expect(err).toBeInstanceOf(ChangedElsewhereError)
    expect(err.fields).toEqual(['notes'])
    expect((await store.visits.get(base.id))?.notes).toBe('scritte in poltrona')
  })

  it('visita: note, cronologia e nota approvata si muovono insieme', async () => {
    const { store, base: p } = await patient()
    const base = await store.visits.save({ patientId: p.id, date: '2026-12-01', notes: 'grezze' })
    const history = [{ text: 'grezze', at: '2026-12-01T10:00:00.000Z', reason: 'prima-del-riordino' as const }]
    await store.visits.save({ ...base, notes: 'ordinate', notesHistory: history })
    await saveVisitEdit(store, { ...base, nextTime: 'filo' }, base)
    const v = (await store.visits.get(base.id)) as Visit
    expect(v).toMatchObject({ notes: 'ordinate', notesHistory: history, nextTime: 'filo' })
  })

  it('visita: rimandare le proprie note dopo l’avviso non toglie la nota approvata', async () => {
    const { store, base: p } = await patient()
    const base = await store.visits.save({ patientId: p.id, date: '2026-12-01', notes: 'grezze' })
    const approvedNote = { version: 1, text: 'approvata', hash: 'h1', appliedFields: [] } as unknown as ApprovedNote
    await store.visits.save({ ...base, notes: 'approvata', approvedNote })
    const err = await saveVisitEdit(store, { ...base, notes: 'corrette a mano' }, base).catch((e) => e)
    expect(err.fields).toEqual(['notes'])
    await saveVisitEdit(store, err.merged, err.current)
    expect(await store.visits.get(base.id)).toMatchObject({ notes: 'corrette a mano', approvedNote: { version: 1 } })
  })

  it('visita: riordino qui e note cambiate altrove, il testo originale del riordino resta', async () => {
    const { store, base: p } = await patient()
    const base = await store.visits.save({ patientId: p.id, date: '2026-12-01', notes: 'grezze' })
    await store.visits.save({ ...base, notes: 'altre' })
    const notesHistory = [{ text: 'grezze', at: '2026-12-01T10:00:00.000Z', reason: 'prima-del-riordino' as const }]
    const err = await saveVisitEdit(store, { ...base, notes: 'ordinate', notesHistory }, base).catch((e) => e)
    expect(err.merged).toMatchObject({ notes: 'ordinate', notesHistory })
  })

  it('visita eliminata altrove, o paziente cancellato: non ricompare da sola', async () => {
    const { store, base: p } = await patient()
    const base = await store.visits.save({ patientId: p.id, date: '2026-12-01', notes: 'x' })
    await store.visits.remove(base.id)
    await expect(saveVisitEdit(store, { ...base, notes: 'y' }, base)).rejects.toBeInstanceOf(GoneElsewhereError)
    await store.patients.remove(p.id)
    await expect(saveVisitEdit(store, { patientId: p.id, date: '2026-12-01', notes: 'y' })).rejects.toBeInstanceOf(GoneElsewhereError)
    expect(await store.visits.byPatient(p.id)).toEqual([])
  })
})

describe('visite dello stesso paziente', () => {
  it('appuntamento passato a un omonimo: non si riapre la visita del paziente di prima', async () => {
    const { store } = await freshStore()
    const a = await store.patients.save({ firstName: 'Mario', lastName: 'Rossi', birthDate: '1970-01-01', studioIds: [] })
    const b = await store.patients.save({ firstName: 'Mario', lastName: 'Rossi', birthDate: '1990-01-01', studioIds: [] })
    const appt = await store.appointments.save({ patientId: a.id, date: '2026-12-01', time: '09:00', durationMin: 30, studioId: 's', treatmentTypeId: 't', status: 'previsto' })
    const va = await store.visits.save({ patientId: a.id, appointmentId: appt.id, date: appt.date, notes: 'di A' })
    expect((await store.visits.byAppointment(appt.id))?.id).toBe(va.id)
    await store.appointments.save({ ...appt, patientId: b.id })
    expect(await store.visits.byAppointment(appt.id)).toBeUndefined()
    const vb = await store.visits.save({ patientId: b.id, appointmentId: appt.id, date: appt.date, notes: 'di B' })
    expect((await store.visits.byAppointment(appt.id))?.id).toBe(vb.id)
    expect((await store.visits.get(va.id))?.notes).toBe('di A')
  })

  it('appuntamento cancellato: la sua visita si trova ancora', async () => {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'A', lastName: 'B', studioIds: [] })
    const v = await store.visits.save({ patientId: p.id, appointmentId: 'non-esiste-piu', date: '2026-12-01', notes: 'x' })
    expect((await store.visits.byAppointment('non-esiste-piu'))?.id).toBe(v.id)
  })

  it('più visite nello stesso giorno: la più recente è l’ultima creata, non quella con l’id più alto', async () => {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'A', lastName: 'B', studioIds: [] })
    for (let i = 0; i < 6; i++) {
      await store.visits.save({ patientId: p.id, date: '2026-12-01', notes: `n${i}` })
      await new Promise((r) => setTimeout(r, 2))
    }
    expect((await store.visits.byPatient(p.id)).map((v) => v.notes)).toEqual(['n5', 'n4', 'n3', 'n2', 'n1', 'n0'])
    expect((await store.visits.lastBefore(p.id, '2026-12-02'))?.notes).toBe('n5')
    expect(await store.visits.lastBefore(p.id, '2026-12-01')).toBeUndefined()
  })
})
