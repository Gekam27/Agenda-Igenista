import { bookings, people, treatments, statuses } from '../agenda/model'
import { records, practices, today, type Patient } from '../patients/data'

export type Context = {
  id: string
  name: string
  birth: string
  studio: string
  treatment: string
  time: string
  allergy: string
  warning: string
  previous: string
  memo: string
  plaque?: number
  bleeding?: number
  theme?: 'dark' | 'light'
  date?: string
  appointment?: string
  visitId?: string
}
export function localDate(iso: string) {
  return iso.split('-').reverse().join('/')
}
export function patientContext(p: Patient): Context {
  const current = p.appointments
    .filter((a) => a.status === 'Previsto' && a.date === today)
    .sort((a, b) => a.time.localeCompare(b.time))[0]
  const previous = p.visits[0]
  const studio = current?.studioId ?? (p.studioIds.length === 1 ? p.studioIds[0] : undefined)
  return {
    id: p.id,
    name: p.firstName + ' ' + p.lastName,
    birth: localDate(p.birthDate),
    studio: studio ? practices[Number(studio) - 1] : 'Studio da verificare',
    time: current?.time ?? '',
    date: localDate(today),
    appointment: current?.id,
    treatment: current?.treatment ?? 'Prestazione da indicare',
    allergy: p.allergies,
    warning: p.medicalNotes,
    previous: previous ? [localDate(previous.date), previous.notes].filter(Boolean).join(' · ') : '',
    memo: previous?.nextTime ?? '',
    plaque: p.visits.find((v) => v.plaqueIndex != null)?.plaqueIndex,
    bleeding: p.visits.find((v) => v.bleedingIndex != null)?.bleedingIndex,
  }
}
// Il calendario è la fonte per le sedute del giorno. La cartella di Marta possiede già la sua prenotazione.
export const chairPatients = records.map((p) => {
  const appointments = bookings.filter(
    (b) =>
      b.date === today &&
      b.id !== '2-2' &&
      people.find((person) => person.id === b.patientId)?.record?.id === p.id,
  )
  if (!appointments.length) return p
  return {
    ...p,
    appointments: [
      ...appointments.map((b) => ({
        id: b.id,
        date: b.date,
        time: b.time,
        studioId: b.studioId,
        durationMin: b.durationMin,
        status: statuses[b.status],
        treatment: treatments.find((t) => t.id === b.treatmentTypeId)!.name,
      })),
      ...p.appointments,
    ],
  }
})
export const contexts: Context[] = [
  chairPatients[0],
  chairPatients[1],
  chairPatients[3],
  ...chairPatients.filter((_, i) => ![0, 1, 3].includes(i)),
].map(patientContext)
export function getContext(): Context {
  const id = new URLSearchParams(location.search).get('poltrona')
  if (!id) return contexts[0]
  return (
    contexts.find((c) => c.id === id) ?? {
      id: 'unknown',
      name: 'Paziente non trovato',
      birth: '',
      studio: '',
      time: '',
      treatment: '',
      allergy: '',
      warning: 'Verifica il paziente prima di procedere.',
      previous: '',
      memo: '',
    }
  )
}
export function enterSeat(context: Context, dark: boolean) {
  window.dispatchEvent(
    new CustomEvent<Context>('seat', { detail: { ...context, theme: dark ? 'dark' : 'light' } }),
  )
}
