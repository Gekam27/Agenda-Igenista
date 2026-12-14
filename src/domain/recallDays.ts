import type { Appointment, HHmm, ISODate, Studio } from '../data/types'
import { addDays, displayTime, formatLong, fromMinutes, toMinutes, weekdayOf } from './dates'

/**
 * Richiami nei giorni in cui sei già in quello studio.
 *
 * Un giorno "di studio" è uno dei giorni fissi dello studio (Studio.weekdays)
 * oppure un giorno in cui in agenda hai già appuntamenti lì.
 * Se lo studio ha orari (startTime/endTime) si cercano i buchi liberi
 * abbastanza lunghi per una seduta, togliendo tutti gli appuntamenti del giorno
 * (anche quelli in altri studi: non puoi essere in due posti).
 */

export interface StudioDay {
  date: ISODate
  /** Primo orario libero per una seduta, se lo studio ha orari. */
  time?: HHmm
  /** Appuntamenti già fissati in quello studio quel giorno. */
  booked: number
}

/** Quanti giorni avanti cercare. */
export const STUDIO_DAYS_HORIZON = 28
/** Durata di una seduta se non si sa altro. */
export const DEFAULT_SLOT_MIN = 45

/** Primo buco libero di almeno `slot` minuti tra start e end, arrotondato al quarto d'ora. */
export function firstFreeSlot(start: HHmm, end: HHmm, busy: Pick<Appointment, 'time' | 'durationMin'>[], slot: number): HHmm | undefined {
  const endMin = toMinutes(end)
  const blocks = busy
    .map((a) => [toMinutes(a.time), toMinutes(a.time) + a.durationMin] as const)
    .sort((a, b) => a[0] - b[0])
  let t = Math.ceil(toMinutes(start) / 15) * 15
  for (const [from, to] of blocks) {
    if (from - t >= slot) break
    t = Math.max(t, Math.ceil(to / 15) * 15)
  }
  return t + slot <= endMin ? fromMinutes(t) : undefined
}

/**
 * I prossimi giorni (da domani) in cui sei nello studio e c'è posto.
 * `appointments` = appuntamenti di tutti gli studi nel periodo.
 */
export function studioDays(
  studio: Studio,
  appointments: Appointment[],
  from: ISODate,
  opts: { count?: number; horizon?: number; slotMin?: number } = {},
): StudioDay[] {
  const { count = 3, horizon = STUDIO_DAYS_HORIZON, slotMin = DEFAULT_SLOT_MIN } = opts
  const active = appointments.filter((a) => a.status === 'previsto' || a.status === 'fatto')
  const out: StudioDay[] = []
  for (let i = 1; i <= horizon && out.length < count; i++) {
    const date = addDays(from, i)
    const day = active.filter((a) => a.date === date)
    const here = day.filter((a) => a.studioId === studio.id)
    const elsewhere = day.some((a) => a.studioId !== studio.id)
    const scheduled = studio.weekdays.includes(weekdayOf(date))
    if (!here.length && (!scheduled || elsewhere)) continue
    if (studio.startTime && studio.endTime) {
      const time = firstFreeSlot(studio.startTime, studio.endTime, day, slotMin)
      if (!time) continue
      out.push({ date, time, booked: here.length })
    } else {
      out.push({ date, booked: here.length })
    }
  }
  return out
}

/** "martedì 22 dicembre alle 15:00, giovedì 24 dicembre o martedì 29 dicembre alle 9:00" */
export function studioDaysText(days: StudioDay[]): string {
  const parts = days.map((d) => `${formatLong(d.date)}${d.time ? ` alle ${displayTime(d.time)}` : ''}`)
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} o ${parts.at(-1)}`
}

