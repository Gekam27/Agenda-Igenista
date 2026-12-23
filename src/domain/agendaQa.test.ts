import { describe, expect, it, vi } from 'vitest'
import type { Appointment } from '../data/types'
import { freshStore } from '../test/helpers'
import { checkAndNotify } from '../notifications/schedule'
import { unlockedSource } from '../notifications/sources'
import { AppointmentChangedError, saveAppointmentEdit } from './appointments'
import { buildBriefText } from './brief'
import { buildGiornale } from './giornale'
import { buildMoments } from './moments'
import { listRecallsDue } from './recap'
import { buildRecallList, contactedDay, lastSession, setRecallContact, telLink, whatsappNumber } from './recalls'

/** Verifica dell'area agenda, appuntamenti e richiami (dicembre 2026): un test per ogni difetto riprodotto. */

async function scenario() {
  const { store } = await freshStore()
  const s1 = await store.studios.save({ name: 'Studio 1', color: '#0f766e', weekdays: [1] })
  const s2 = await store.studios.save({ name: 'Studio 2', color: '#b45309', weekdays: [2] })
  const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: '#000', prepare: 'Kit igiene' })
  const anna = await store.patients.save({ firstName: 'Anna', lastName: 'Galli', studioIds: [s1.id], phone: '333 1234567' })
  const bea = await store.patients.save({ firstName: 'Bea', lastName: 'Riva', studioIds: [s1.id] })
  const appt = (o: Partial<Appointment> = {}) =>
    store.appointments.save({
      patientId: anna.id, date: '2026-12-14', time: '09:00', durationMin: 40, studioId: s1.id, treatmentTypeId: t.id, status: 'previsto', ...o,
    })
  return { store, s1, s2, t, anna, bea, appt }
}

describe('richiami', () => {
  it('una seduta segnata "fatta" senza note conta come ultima seduta: non si richiama chi è appena venuto', async () => {
    const { store, anna, appt } = await scenario()
    await store.visits.save({ patientId: anna.id, date: '2026-05-10', notes: '', nextRecall: '2026-11' })
    expect(await buildRecallList(store, '2026-12-14')).toHaveLength(1)
    await appt({ date: '2026-12-10', status: 'fatto' })
    expect(await buildRecallList(store, '2026-12-14')).toEqual([])
    expect(await listRecallsDue(store, '2026-12-14')).toEqual([])
  })

  it('chi ha solo sedute "fatte" senza note entra nei richiami', async () => {
    const { store, anna, appt } = await scenario()
    await appt({ date: '2026-05-10', status: 'fatto' })
    const [x] = await buildRecallList(store, '2026-12-14')
    expect([x.patient.id, x.due, x.lastVisit.date]).toEqual([anna.id, '2026-11', '2026-05-10'])
  })

  it('la visita di un appuntamento, anche datata un giorno prima, resta la fonte del prossimo richiamo', async () => {
    const { store, anna, appt } = await scenario()
    const a = await appt({ date: '2026-09-10', status: 'fatto' })
    await store.visits.save({ patientId: anna.id, appointmentId: a.id, date: '2026-09-09', notes: '', nextRecall: '2026-12' })
    expect((await buildRecallList(store, '2026-12-14'))[0]?.due).toBe('2026-12')
  })

  it('due visite nello stesso giorno: vale l’ultima scritta, in qualunque ordine arrivino', async () => {
    const { store, anna } = await scenario()
    const first = await store.visits.save({ patientId: anna.id, date: '2026-09-10', notes: '', nextRecall: '2027-03' })
    const a = { ...first, id: 'z', createdAt: '2026-09-10T08:00:00.000Z' }
    const b = { ...first, id: 'a', createdAt: '2026-09-10T09:00:00.000Z', nextRecall: '2026-12' }
    for (const list of [[a, b], [b, a]]) expect(lastSession(list, [], '2026-12-14')?.nextRecall).toBe('2026-12')
  })

  it('una visita con data futura (scritta male) non nasconde il paziente dai richiami', async () => {
    const { store, anna } = await scenario()
    await store.visits.save({ patientId: anna.id, date: '2026-05-10', notes: '' })
    await store.visits.save({ patientId: anna.id, date: '2062-05-10', notes: '' })
    expect(await buildRecallList(store, '2026-12-14')).toHaveLength(1)
  })

  it('il messaggio dice i mesi davvero passati, non l’intervallo previsto', async () => {
    const { store, anna } = await scenario()
    await store.visits.save({ patientId: anna.id, date: '2025-10-12', notes: '' })
    expect((await buildRecallList(store, '2026-12-14'))[0].monthsSince).toBe(14)
  })

  it('il recap elenca gli stessi richiami scaduti della lista, anche senza un mese scritto nella visita', async () => {
    const { store, anna, bea } = await scenario()
    await store.visits.save({ patientId: anna.id, date: '2026-05-10', notes: '' })
    await store.visits.save({ patientId: bea.id, date: '2026-05-10', notes: '' })
    await setRecallContact(store, bea.id, '2026-11', 'prenotato')
    expect(await listRecallsDue(store, '2026-12-14')).toEqual([{ patientId: anna.id, recall: '2026-11' }])
  })

  it('segnare "contattato" da una schermata vecchia non cancella le modifiche arrivate dopo', async () => {
    const { store, anna } = await scenario()
    await store.visits.save({ patientId: anna.id, date: '2026-05-10', notes: '' })
    const [old] = await buildRecallList(store, '2026-12-14')
    await store.patients.save({ ...anna, allergies: 'lattice', phone: '333 7654321' })
    await setRecallContact(store, old.patient.id, old.due, 'contattato')
    const p = await store.patients.get(anna.id)
    expect([p?.allergies, p?.phone, p?.recallContact?.status]).toEqual(['lattice', '333 7654321', 'contattato'])
    // Paziente cancellato nel frattempo: non deve tornare.
    await store.patients.remove(anna.id)
    await setRecallContact(store, anna.id, old.due, 'contattato')
    expect(await store.patients.get(anna.id)).toBeUndefined()
  })

  it('il giorno del contatto è quello locale, anche poco dopo mezzanotte', () => {
    expect(contactedDay(new Date(2026, 11, 14, 0, 30).toISOString())).toBe('2026-12-14')
    expect(contactedDay(new Date(2026, 11, 14, 23, 30).toISOString())).toBe('2026-12-14')
  })

  it('la lettura veloce per i richiami non dà note cliniche e non funziona ad app bloccata', async () => {
    const { store, anna, appt } = await scenario()
    const a = await appt({ notes: 'riservata' })
    await store.visits.save({ patientId: anna.id, appointmentId: a.id, date: '2026-12-14', notes: 'segreto' })
    const rows = [await store.appointments.slots('2026-12-14', '2026-12-14'), await store.visits.dates('2026-12-14')]
    expect(rows.map((r) => r.length)).toEqual([1, 1])
    expect(JSON.stringify(rows)).not.toMatch(/riservata|segreto|payload/)
    store.vault.lock()
    await expect(store.appointments.slots('2026-12-14', '2026-12-14')).rejects.toThrow()
    await expect(store.visits.dates('2026-12-14')).rejects.toThrow()
  })

  it('un richiamo scritto per un mese successivo resta valido dopo una seduta senza note', async () => {
    const { store, anna, appt } = await scenario()
    await store.visits.save({ patientId: anna.id, date: '2026-09-01', notes: '', nextRecall: '2026-12' })
    await appt({ date: '2026-09-08', status: 'fatto' })
    expect((await buildRecallList(store, '2026-12-14'))[0]?.due).toBe('2026-12')
  })

  it('una seduta fatta con le note datate per errore nel futuro conta lo stesso', async () => {
    const { store, anna, appt } = await scenario()
    await store.visits.save({ patientId: anna.id, date: '2026-05-10', notes: '' })
    const a = await appt({ date: '2026-12-10', status: 'fatto' })
    await store.visits.save({ patientId: anna.id, appointmentId: a.id, date: '2062-12-10', notes: '' })
    expect(await buildRecallList(store, '2026-12-14')).toEqual([])
  })

  it('il prefisso scritto a parte non si perde e due numeri non si mescolano', () => {
    for (const [text, want] of [
      ['02/12345678', '0212345678'], ['06 / 12345678', '0612345678'], ['(02) 12345678', '0212345678'],
      ['+39 (02) 12345678', '+390212345678'], ['+39 02/12345678', '+390212345678'], ['+41 (0)79 123 45 67', '+41791234567'],
      ['+39 (0)2 12345678', '+390212345678'], ['02/1234567 - 333/1234567', '021234567'], ['333/1234567 - 02/1234567', '3331234567'],
      ['333/1234567, 347/7654321', '3331234567'], ['333-1234567', '3331234567'], ['0039 333 1234567', '00393331234567'],
      ['tel 333 1234567 int 2', '3331234567'], ['333.123.45.67', '3331234567'],
    ])
      expect(telLink(text), text).toBe(`tel:${want}`)
    expect(whatsappNumber('02/12345678')).toBe('390212345678')
  })

  it('due numeri nello stesso campo: si usa il primo, non la fusione dei due', () => {
    expect(whatsappNumber('333 1234567 / 02 7654321')).toBe('393331234567')
    expect(whatsappNumber('333 1234567, 347 7654321')).toBe('393331234567')
    expect(whatsappNumber('333/1234567')).toBe('393331234567')
    expect(whatsappNumber('02/1234567')).toBe('39021234567')
    expect(telLink('333 1234567 / 02 7654321')).toBe('tel:3331234567')
    expect(telLink('333 1234567 (mamma) 347 7654321')).toBe('tel:3331234567')
    expect(telLink('333 1234567 347 7654321')).toBeUndefined()
    expect(whatsappNumber('333 1234567 347 7654321')).toBeUndefined()
    expect(telLink('+39 333 1234567')).toBe('tel:+393331234567')
  })
})

describe('modifica di un appuntamento con più dispositivi', () => {
  it('salva solo i campi cambiati qui: lo stato segnato altrove resta', async () => {
    const { store, appt } = await scenario()
    const base = await appt()
    await store.appointments.setStatus(base.id, 'fatto')
    await saveAppointmentEdit(store, base, { ...base, notes: 'finire entro le 10' })
    const a = await store.appointments.get(base.id)
    expect([a?.status, a?.notes]).toEqual(['fatto', 'finire entro le 10'])
  })

  it('spostato altrove mentre lo spostavi: avvisa invece di sovrascrivere, poi si può confermare', async () => {
    const { store, appt } = await scenario()
    const base = await appt()
    await store.appointments.save({ ...base, date: '2026-12-15' })
    const form = { ...base, time: '11:00' }
    const err = await saveAppointmentEdit(store, base, form).catch((e) => e)
    expect(err).toBeInstanceOf(AppointmentChangedError)
    expect((err as AppointmentChangedError).message).toContain('15 dicembre')
    expect((await store.appointments.get(base.id))?.time).toBe('09:00')
    await saveAppointmentEdit(store, (err as AppointmentChangedError).current, form)
    const a = await store.appointments.get(base.id)
    expect([a?.date, a?.time]).toEqual(['2026-12-14', '11:00'])
  })

  it('note cambiate altrove: il messaggio le mostra prima di sostituirle', async () => {
    const { store, appt } = await scenario()
    const base = await appt({ notes: 'a' })
    await store.appointments.save({ ...base, notes: 'arriva in ritardo' })
    await expect(saveAppointmentEdit(store, base, { ...base, notes: 'b' })).rejects.toThrow('arriva in ritardo')
    await expect(saveAppointmentEdit(store, base, { ...base, status: 'fatto' })).resolves.toMatchObject({ notes: 'arriva in ritardo' })
  })

  it('stessa modifica fatta su due telefoni: nessun avviso', async () => {
    const { store, appt } = await scenario()
    const base = await appt()
    await store.appointments.save({ ...base, time: '11:00' })
    await saveAppointmentEdit(store, base, { ...base, time: '11:00', notes: 'x' })
    expect((await store.appointments.get(base.id))?.notes).toBe('x')
  })

  it('una nota tolta resta tolta', async () => {
    const { store, appt } = await scenario()
    const base = await appt({ notes: 'vecchia' })
    await saveAppointmentEdit(store, base, { ...base, notes: undefined })
    expect((await store.appointments.get(base.id))?.notes).toBeUndefined()
  })

  it('appuntamento o paziente eliminati nel frattempo: non ricompaiono', async () => {
    const { store, anna, appt } = await scenario()
    const base = await appt()
    await store.appointments.remove(base.id)
    await expect(saveAppointmentEdit(store, base, { ...base, time: '10:00' })).rejects.toThrow(/eliminato/)
    expect(await store.appointments.get(base.id)).toBeUndefined()
    await store.patients.remove(anna.id)
    const { id: _i, createdAt: _c, updatedAt: _u, ...draft } = base
    await expect(saveAppointmentEdit(store, undefined, draft)).rejects.toThrow(/paziente/i)
  })

  it('non si cambia il paziente se la seduta ha già le note', async () => {
    const { store, anna, bea, appt } = await scenario()
    const base = await appt({ status: 'fatto' })
    await store.visits.save({ patientId: anna.id, appointmentId: base.id, date: base.date, notes: 'Sanguinamento' })
    await expect(saveAppointmentEdit(store, base, { ...base, patientId: bea.id })).rejects.toThrow(/note/)
    expect((await store.appointments.get(base.id))?.patientId).toBe(anna.id)
  })

  it('il paziente risulta seguito nel nuovo studio senza perdere modifiche alla scheda', async () => {
    const { store, s1, s2, anna, appt } = await scenario()
    const base = await appt()
    await store.patients.save({ ...anna, allergies: 'lattice' })
    await saveAppointmentEdit(store, base, { ...base, studioId: s2.id })
    const p = await store.patients.get(anna.id)
    expect([p?.studioIds, p?.allergies]).toEqual([[s1.id, s2.id], 'lattice'])
  })
})

describe('giornale', () => {
  it('fine giornata giusta anche se una seduta passa la mezzanotte', async () => {
    const { store, appt } = await scenario()
    await appt({ time: '18:00' })
    await appt({ time: '23:30', durationMin: 60 })
    const g = await buildGiornale(store, '2026-12-14')
    expect([g.endTime, g.studios[0].endTime]).toEqual(['00:30', '00:30'])
  })

  it('le spunte "da preparare" hanno una chiave legata all’appuntamento, non alla posizione', async () => {
    const { store, bea, appt } = await scenario()
    const b = await appt({ patientId: bea.id, time: '10:00' })
    const before = (await buildGiornale(store, '2026-12-14')).items[0].prepareKeys
    await appt({ time: '09:00' })
    const g = await buildGiornale(store, '2026-12-14')
    const item = g.items.find((i) => i.appointment.id === b.id)!
    expect(item.prepareKeys).toEqual(before)
    expect(item.prepareKeys).toHaveLength(item.toPrepare.length)
    const all = g.items.flatMap((i) => i.prepareKeys)
    expect(new Set(all).size).toBe(all.length)
    expect(JSON.stringify(all)).not.toMatch(/Kit|igiene|Riva/i)
  })

  it('il giornale parlato non annuncia una pausa mentre una seduta sovrapposta è in corso', async () => {
    const { store, appt } = await scenario()
    await appt({ time: '09:00', durationMin: 180 })
    await appt({ time: '09:30', durationMin: 30 })
    await appt({ time: '12:00' })
    const text = buildBriefText(await buildGiornale(store, '2026-12-14'), { today: '2026-12-14', now: '07:00' })
    expect(text).not.toMatch(/pausa/i)
  })

  it('la visita di 31 giorni fa si dice con il giorno anche a cavallo dell’ora legale', async () => {
    const { store, anna, appt } = await scenario()
    await store.visits.save({ patientId: anna.id, date: '2026-10-03', notes: 'ok' })
    await appt({ date: '2026-11-03' })
    const text = buildBriefText(await buildGiornale(store, '2026-11-03'), { today: '2026-11-03', now: '07:00' })
    expect(text).toContain('il 3 ottobre')
  })

  it('"Con te da 2 anni" solo se due anni sono passati davvero', async () => {
    const { store, appt } = await scenario()
    await appt({ date: '2024-12-19', status: 'fatto' })
    await appt({ date: '2026-12-14', status: 'fatto' })
    expect((await buildMoments(store, '2026-12-14', 10)).some((m) => m.kind === 'loyal')).toBe(false)
  })
})

describe('notifiche', () => {
  it('non riscrive le impostazioni cambiate mentre preparava la notifica', async () => {
    const { store, appt } = await scenario()
    await appt()
    await checkAndNotify(
      unlockedSource(store),
      async () => { await store.settings.save({ ...(await store.settings.get()), userName: 'Lucrezia' }) },
      new Date('2026-12-14T07:01:00'),
    )
    const s = await store.settings.get()
    expect([s.userName, s.lastShown.morning]).toEqual(['Lucrezia', '2026-12-14'])
  })

  it('se una notifica fallisce, quelle già mostrate non si ripetono', async () => {
    const { store, appt } = await scenario()
    await appt({ date: '2026-12-21' })
    const show = vi.fn(async (m: { kind: string }) => { if (m.kind === 'weekly') throw new Error('no') })
    const now = new Date('2026-12-20T21:05:00')
    await checkAndNotify(unlockedSource(store), show, now).catch(() => {})
    await checkAndNotify(unlockedSource(store), show, now).catch(() => {})
    expect(show.mock.calls.filter(([m]) => m.kind === 'evening')).toHaveLength(1)
  })
})
