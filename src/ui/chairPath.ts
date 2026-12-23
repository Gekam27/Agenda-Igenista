import type { Appointment } from '../data/types'

/**
 * Punto d’ingresso della seduta attuale. Dall’agenda si ricavano entrambi gli
 * identificativi dallo stesso appuntamento, mai dal nome o dalla selezione UI.
 * La risoluzione della visita e la visibilità degli appunti restano alla seduta.
 */
export function chairPath(source: Pick<Appointment, 'patientId' | 'id'> | string) {
  const patient = typeof source === 'string' ? source : source.patientId
  const path = `/pazienti/${encodeURIComponent(patient)}/poltrona`
  return typeof source === 'string' ? path : `${path}?appt=${encodeURIComponent(source.id)}`
}
