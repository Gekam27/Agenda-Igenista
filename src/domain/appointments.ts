import type { DataStore, Draft } from '../data/store'
import type { Appointment } from '../data/types'
import { displayTime, formatLong } from './dates'

/**
 * Salvataggio di un appuntamento dal modulo.
 *
 * Il modulo può restare aperto a lungo: nel frattempo la sincronizzazione (o
 * un'altra scheda) può aver cambiato lo stesso appuntamento. Qui si parte sempre
 * dalla versione attuale e si applicano solo i campi cambiati nel modulo.
 */

/** Quando e dove: vanno insieme, mescolare due spostamenti darebbe un orario che nessuno ha scelto. */
const SLOT = ['date', 'time', 'durationMin', 'studioId'] as const
const OTHER = ['patientId', 'treatmentTypeId', 'status', 'notes'] as const

/** L'appuntamento è cambiato altrove negli stessi campi: si mostra il messaggio e si riparte da `current`. */
export class AppointmentChangedError extends Error {
  readonly current: Appointment
  constructor(current: Appointment) {
    super(
      `Questo appuntamento è stato modificato nel frattempo, forse su un altro dispositivo: ora è ${formatLong(current.date)} alle ${displayTime(current.time)}. Controlla i dati e salva di nuovo per confermare i tuoi.`,
    )
    this.name = 'AppointmentChangedError'
    this.current = current
  }
}

/** I campi del modulo diversi dalla versione da cui è partito. */
export function appointmentPatch(base: Appointment, form: Draft<Appointment>): Partial<Appointment> {
  const patch: Record<string, unknown> = {}
  if (SLOT.some((k) => form[k] !== base[k])) for (const k of SLOT) patch[k] = form[k]
  for (const k of OTHER) if ((form[k] || undefined) !== (base[k] || undefined)) patch[k] = form[k]
  return patch as Partial<Appointment>
}

/** `base` = l'appuntamento com'era quando si è aperto il modulo (assente = nuovo). */
export async function saveAppointmentEdit(
  store: DataStore,
  base: Appointment | undefined,
  form: Draft<Appointment>,
): Promise<Appointment> {
  let next = form
  if (base) {
    const current = await store.appointments.get(base.id)
    if (!current) throw new Error('Questo appuntamento è stato eliminato nel frattempo. Se serve ancora, creane uno nuovo.')
    const patch = appointmentPatch(base, form)
    const clash = (keys: readonly (keyof Appointment)[]) =>
      keys.some((k) => k in patch) &&
      keys.some((k) => (current[k] || undefined) !== (base[k] || undefined)) &&
      keys.some((k) => (current[k] || undefined) !== (patch[k] || undefined))
    if (clash(SLOT) || OTHER.some((k) => clash([k]))) throw new AppointmentChangedError(current)
    next = { ...current, ...patch }
    if (next.patientId !== current.patientId) {
      const visits = await store.visits.byPatient(current.patientId)
      if (visits.some((v) => v.appointmentId === base.id))
        throw new Error('Questa seduta ha già le note nella scheda del paziente: non si può passare a un altro paziente. Crea un nuovo appuntamento.')
    }
  }
  if (!(await store.patients.get(next.patientId))) throw new Error('Questo paziente non c’è più: scegline un altro.')
  const saved = await store.appointments.save(next)
  // Il paziente risulta seguito anche in questo studio (scheda riletta adesso, per non perdere modifiche recenti).
  const patient = await store.patients.get(saved.patientId)
  if (patient && !patient.studioIds.includes(saved.studioId))
    await store.patients.save({ ...patient, studioIds: [...patient.studioIds, saved.studioId] })
  return saved
}
