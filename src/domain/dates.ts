import type { HHmm, ISODate } from '../data/types'

const pad = (n: number) => String(n).padStart(2, '0')

/** Data locale (non UTC) in formato 'YYYY-MM-DD'. */
export function toISODate(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Interpreta 'YYYY-MM-DD' come mezzanotte locale. */
/** Il giorno sul telefono di un istante salvato in UTC: tagliare la stringa sbaglia giorno dopo mezzanotte. */
export function localDay(at: string): ISODate {
  return toISODate(new Date(at))
}

export function fromISODate(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

export function today(now = new Date()): ISODate {
  return toISODate(now)
}

export function addDays(date: ISODate, days: number): ISODate {
  const d = fromISODate(date)
  d.setDate(d.getDate() + days)
  return toISODate(d)
}

/** Lunedì della settimana che contiene la data. */
export function startOfWeek(date: ISODate): ISODate {
  const d = fromISODate(date)
  const dow = (d.getDay() + 6) % 7 // 0 = lunedì
  return addDays(date, -dow)
}

export function weekdayOf(date: ISODate): number {
  return fromISODate(date).getDay()
}

export function toMinutes(t: HHmm): number {
  const [h, m] = t.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

export function fromMinutes(min: number): HHmm {
  const m = ((min % 1440) + 1440) % 1440
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
}

export function addMinutes(t: HHmm, min: number): HHmm {
  return fromMinutes(toMinutes(t) + min)
}

export function nowHHmm(now = new Date()): HHmm {
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/** Età compiuta a una certa data. */
export function ageAt(birthDate: ISODate, at: ISODate): number {
  const [by, bm, bd] = birthDate.split('-').map(Number)
  const [ay, am, ad] = at.split('-').map(Number)
  let age = ay - by
  if (am < bm || (am === bm && ad < bd)) age--
  return age
}

const WEEKDAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato']
const WEEKDAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab']
const MONTHS = [
  'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno',
  'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre',
]
const MONTHS_SHORT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic']

export const weekdayName = (wd: number) => WEEKDAYS[wd]
export const weekdayShort = (wd: number) => WEEKDAYS_SHORT[wd]
export const monthName = (m: number) => MONTHS[m]

/** "lunedì 14 dicembre" */
export function formatLong(date: ISODate): string {
  const d = fromISODate(date)
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** "14 dicembre 2026" */
export function formatDate(date: ISODate): string {
  const d = fromISODate(date)
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

/** "14 dic" */
export function formatShort(date: ISODate): string {
  const d = fromISODate(date)
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`
}

/** "marzo 2027" da 'YYYY-MM' */
export function formatMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${MONTHS[(m ?? 1) - 1]} ${y}`
}

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Numero di settimana ISO 8601. */
export function isoWeek(date: ISODate): number {
  const d = fromISODate(date)
  const day = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - day + 3)
  const firstThursday = new Date(d.getFullYear(), 0, 4)
  return 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 864e5 - 3 + ((firstThursday.getDay() + 6) % 7)) / 7)
}

const NUM_WORDS = ['Nessun', 'Un', 'Due', 'Tre', 'Quattro', 'Cinque', 'Sei', 'Sette', 'Otto', 'Nove', 'Dieci', 'Undici', 'Dodici']
/** "Cinque" per 5; oltre 12 resta la cifra. */
export function numberWord(n: number): string {
  return NUM_WORDS[n] ?? String(n)
}

/** Orario da mostrare: "9:00" invece di "09:00". */
export function displayTime(t: string | undefined): string {
  return (t ?? '').replace(/^0(\d)/, '$1')
}
