import { type Booking, people, studios, treatments, bookings, today } from '../agenda/model'
import { type Visit } from '../oggi/day'
import { localDate, patientContext, type Context } from './context'

export function bookingContext(b: Booking): Context {
  const person = people.find((p) => p.id === b.patientId)!
  const common = person.record
    ? patientContext(person.record)
    : {
        id: 'agenda-' + person.id,
        name: person.name,
        birth: localDate(person.birth),
        warning: '',
        allergy: '',
        previous: '',
        memo: '',
      }
  return {
    ...common,
    date: localDate(b.date),
    appointment: b.id === '2-2' ? 'next' : b.id,
    studio: studios.find((s) => s.id === b.studioId)!.name,
    treatment: treatments.find((t) => t.id === b.treatmentTypeId)!.name,
    time: b.time,
  }
}
export const schedule = bookings.filter((b) => b.date === today)
export function chairVisits(): Visit[] {
  return schedule.map((b) => {
    const ctx = bookingContext(b)
    const p = people.find((x) => x.id === b.patientId)!.record
    return {
      id: b.id,
      name: ctx.name,
      time: b.time,
      duration: b.durationMin,
      treatment: ctx.treatment,
      count: p?.visits.length ?? 0,
      last: p?.visits[0]?.date,
      note: p?.visits[0]?.notes,
      warning: people.find((x) => x.id === b.patientId)?.warning,
      status: b.status === 'annullato' ? 'annullato' : b.status === 'fatto' ? 'fatto' : undefined,
      task: b.id === '2-2' ? 'Guanti senza lattice' : b.id === '2-3' ? 'Foto profilo e anamnesi' : undefined,
    }
  })
}
