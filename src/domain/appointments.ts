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

const STATUS: Record<Appointment['status'], string> = {
  previsto: 'previsto',
  fatto: 'fatto',
  annullato: 'annullato',
  non_presentato: 'non presentato',
}

/** L'appuntamento è cambiato altrove negli stessi campi: si mostra il messaggio e si riparte da `current`. */
export class AppointmentChangedError extends Error {
  readonly current: Appointment
  /** `fields` = i campi cambiati sia qui sia altrove: il messaggio mostra il valore dell'altro. */
  constructor(current: Appointment, fields: readonly (keyof Appointment)[]) {
    const now: string[] = []
    if (SLOT.some((k) => fields.includes(k)))
      now.push(`è ${formatLong(current.date)} alle ${displayTime(current.time)} (${current.durationMin} min)`)
    if (fields.includes('status')) now.push(`lo stato è “${STATUS[current.status]}”`)
    if (fields.includes('notes')) now.push(current.notes?.trim() ? `le note sono “${current.notes.trim()}”` : 'le note sono state tolte')
    if (fields.includes('patientId')) now.push('il paziente è un altro')
    if (fields.includes('treatmentTypeId')) now.push('il tipo di seduta è un altro')
    super(
      `Questo appuntamento è stato modificato nel frattempo, forse su un altro dispositivo. Adesso ${now.join('; ')}. Se salvi di nuovo valgono i dati scritti qui.`,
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
    const fields = [...(clash(SLOT) ? SLOT : []), ...OTHER.filter((k) => clash([k]))]
    if (fields.length) throw new AppointmentChangedError(current, fields)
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
