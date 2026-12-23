import type { Appointment, ISODate, Patient, Studio } from '../data/types'
import { normalize } from '../data/util'
import { toMinutes, weekdayOf } from './dates'

export function fullName(p: Pick<Patient, 'firstName' | 'lastName'>): string {
  return `${p.firstName} ${p.lastName}`.trim()
}

/** Nome e data di nascita: dove si scrive, si firma o si cancella, il solo nome non distingue gli omonimi. */
export function nameAndBirth(p: Pick<Patient, 'firstName' | 'lastName' | 'birthDate'>): string {
  return p.birthDate ? `${fullName(p)} · ${p.birthDate.split('-').reverse().join('/')}` : fullName(p)
}

export function initials(p: Pick<Patient, 'firstName' | 'lastName'>): string {
  return `${p.firstName.charAt(0)}${p.lastName.charAt(0)}`.toUpperCase()
}

/** Senza apostrofi: "D'Angelo" e "Dangelo" sono lo stesso cognome scritto in due modi. */
const joined = (s: string) => normalize(s.replace(/['’‘`´]/g, ''))

/** Nome per il confronto degli omonimi: l'ordine di nome e cognome non conta. */
export const nameKey = (s: string) => joined(s).split(' ').sort().join(' ')

/**
 * true se il paziente corrisponde alla ricerca: ogni parola deve comparire in nome, cognome, codice fiscale,
 * telefono o data di nascita. Per il telefono spazi, trattini e prefisso italiano non contano.
 */
export function matchesPatient(p: Patient, query: string): boolean {
  const tokens = normalize(query).split(' ').filter(Boolean)
  const name = fullName(p)
  const hay = `${normalize([name, p.taxCode, p.phone, p.birthDate].join(' '))} ${joined(name)}`
  if (tokens.every((t) => hay.includes(t))) return true
  if (joined(query) && joined(query).split(' ').every((t) => hay.includes(t))) return true
  if (!/^[\d\s+()./-]+$/.test(query)) return false
  const digits = query.replace(/\D/g, '')
  const phone = p.phone?.replace(/\D/g, '') ?? ''
  if (digits.length < 3 || !phone) return false
  const local = query.trim().startsWith('+39') ? digits.slice(2) : digits.replace(/^0039/, '')
  return phone.includes(digits) || (local.length >= 3 && phone.includes(local))
}

export type DuplicateLevel = 'stesso_nome' | 'stesso_nome_e_data'

/**
 * Pazienti esistenti che potrebbero essere la stessa persona della bozza.
 * - stesso nome e cognome (senza accenti, maiuscole, apostrofi, anche scambiati tra loro) → avviso
 * - stesso nome, cognome e data di nascita → avviso forte
 * - stesso codice fiscale → avviso forte
 */
export function findPossibleDuplicates(
  draft: Pick<Patient, 'firstName' | 'lastName' | 'birthDate' | 'taxCode'> & { id?: string },
  existing: Patient[],
): { patient: Patient; level: DuplicateLevel }[] {
  const name = nameKey(fullName(draft))
  const tax = normalize(draft.taxCode)
  const out: { patient: Patient; level: DuplicateLevel }[] = []
  for (const p of existing) {
    if (p.id === draft.id) continue
    const sameTax = !!tax && normalize(p.taxCode) === tax
    const sameName = !!name && nameKey(fullName(p)) === name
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
