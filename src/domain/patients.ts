import type { Appointment, ISODate, Patient, Studio } from '../data/types'
import { normalize } from '../data/util'
import { toMinutes, weekdayOf } from './dates'

export function fullName(p: Pick<Patient, 'firstName' | 'lastName'>): string {
  return `${p.firstName} ${p.lastName}`.trim()
}

export function initials(p: Pick<Patient, 'firstName' | 'lastName'>): string {
  return `${p.firstName.charAt(0)}${p.lastName.charAt(0)}`.toUpperCase()
}

export type DuplicateLevel = 'stesso_nome' | 'stesso_nome_e_data'

/**
 * Pazienti esistenti che potrebbero essere la stessa persona della bozza.
 * - stesso nome e cognome (senza accenti/maiuscole) → avviso
 * - stesso nome, cognome e data di nascita → avviso forte
 * - stesso codice fiscale → avviso forte
 */
export function findPossibleDuplicates(
  draft: Pick<Patient, 'firstName' | 'lastName' | 'birthDate' | 'taxCode'> & { id?: string },
  existing: Patient[],
): { patient: Patient; level: DuplicateLevel }[] {
  const name = normalize(`${draft.firstName} ${draft.lastName}`)
  const tax = normalize(draft.taxCode)
  const out: { patient: Patient; level: DuplicateLevel }[] = []
  for (const p of existing) {
    if (p.id === draft.id) continue
    const sameTax = !!tax && normalize(p.taxCode) === tax
    const sameName = !!name && normalize(`${p.firstName} ${p.lastName}`) === name
    if (!sameTax && !sameName) continue
    const sameBirth = !!draft.birthDate && p.birthDate === draft.birthDate
    out.push({ patient: p, level: sameTax || (sameName && sameBirth) ? 'stesso_nome_e_data' : 'stesso_nome' })
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'stesso_nome_e_data' ? -1 : 1))
}

/** Gli studi in cui si lavora in un certo giorno, secondo i giorni fissi. */
export function studiosForDate(studios: Studio[], date: ISODate): Studio[] {
  const wd = weekdayOf(date)
  return studios.filter((s) => !s.archived && s.weekdays.includes(wd))
}

/** Appuntamenti attivi che si sovrappongono a una nuova fascia oraria nello stesso giorno. */
export function findOverlaps(
  candidate: Pick<Appointment, 'date' | 'time' | 'durationMin'> & { id?: string },
  sameDay: Appointment[],
): Appointment[] {
  const start = toMinutes(candidate.time)
  const end = start + candidate.durationMin
  return sameDay.filter((a) => {
    if (a.id === candidate.id || a.date !== candidate.date || a.status === 'annullato') return false
    const s = toMinutes(a.time)
    return s < end && start < s + a.durationMin
  })
}
