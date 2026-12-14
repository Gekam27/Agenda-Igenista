import type { Appointment, ISODate, Patient, Visit } from '../data/types'
import { toISODate } from './dates'

/** Anni di conservazione suggeriti dalla data dell'ultima visita (prudenziale, art. 2946 c.c.). */
export const RETENTION_YEARS = 10

export interface RetentionItem {
  patient: Patient
  /** Ultima visita o seduta fatta; se non c'è, la data di creazione della scheda. */
  lastActivity: ISODate
}

export function yearsBefore(date: ISODate, years: number): ISODate {
  const [y, m, d] = date.split('-').map(Number)
  // 29 febbraio → 28 febbraio negli anni non bisestili.
  const dt = new Date(y - years, m - 1, 1)
  const last = new Date(dt.getFullYear(), m, 0).getDate()
  dt.setDate(Math.min(d, last))
  return toISODate(dt)
}

/** Data dell'ultima attività clinica del paziente. */
export function lastActivity(patient: Patient, visits: Visit[], appts: Appointment[]): ISODate {
  let last = patient.createdAt.slice(0, 10)
  let any = false
  for (const v of visits) if (v.patientId === patient.id && (!any || v.date > last)) ((last = v.date), (any = true))
  for (const a of appts)
    if (a.patientId === patient.id && a.status === 'fatto' && (!any || a.date > last)) ((last = a.date), (any = true))
  return last
}

/**
 * Schede da rivedere: nessuna attività da più di `years` anni.
 * Ordinate dalla più vecchia. Si usa per decidere se cancellarle.
 */
export function overdueForReview(
  patients: Patient[],
  visits: Visit[],
  appts: Appointment[],
  today: ISODate,
  years = RETENTION_YEARS,
): RetentionItem[] {
  const limit = yearsBefore(today, years)
  const vBy = group(visits)
  const aBy = group(appts)
  return patients
    .map((p) => ({ patient: p, lastActivity: lastActivity(p, vBy.get(p.id) ?? [], aBy.get(p.id) ?? []) }))
    .filter((r) => r.lastActivity < limit)
    .sort((a, b) => a.lastActivity.localeCompare(b.lastActivity))
}

function group<T extends { patientId: string }>(list: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const x of list) {
    const arr = m.get(x.patientId)
    if (arr) arr.push(x)
    else m.set(x.patientId, [x])
  }
  return m
}
