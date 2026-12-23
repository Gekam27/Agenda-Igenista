import type { DataStore } from '../data/store'
import type { Appointment, ISODate } from '../data/types'
import { addDays, startOfWeek } from './dates'
import { buildRecallList } from './recalls'

export interface RecapPeriod {
  from: ISODate
  to: ISODate
  /** Sedute fatte. */
  seen: number
  /** Pazienti diversi visti. */
  uniquePatients: number
  noShow: number
  cancelled: number
  /** Minuti in poltrona (sedute fatte). */
  minutes: number
  perDay: { date: ISODate; count: number; studioIds: string[] }[]
  perTreatment: { treatmentTypeId: string; count: number }[]
  perStudio: { studioId: string; count: number; minutes: number }[]
  /** Pazienti alla prima seduta in assoluto in questo periodo. */
  newPatients: number
}

export interface WeeklyRecap {
  current: RecapPeriod
  previous: RecapPeriod
  /** Appuntamenti previsti nella settimana successiva. */
  nextWeekPlanned: number
  /** Richiami che scadono nel mese corrente o prima, non ancora prenotati. */
  recallsDue: number
}

function countBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const it of items) {
    const k = key(it)
    m.set(k, [...(m.get(k) ?? []), it])
  }
  return m
}

export function summarize(
  from: ISODate,
  to: ISODate,
  appts: Appointment[],
  firstEverDate: Map<string, ISODate>,
): RecapPeriod {
  const inRange = appts.filter((a) => a.date >= from && a.date <= to)
  const done = inRange.filter((a) => a.status === 'fatto')
  const perDay: RecapPeriod['perDay'] = []
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const list = done.filter((a) => a.date === d)
    perDay.push({ date: d, count: list.length, studioIds: [...new Set(list.map((a) => a.studioId))] })
  }
  const patientIds = new Set(done.map((a) => a.patientId))
  return {
    from,
    to,
    seen: done.length,
    uniquePatients: patientIds.size,
    noShow: inRange.filter((a) => a.status === 'non_presentato').length,
    cancelled: inRange.filter((a) => a.status === 'annullato').length,
    minutes: done.reduce((s, a) => s + a.durationMin, 0),
    perDay,
    perTreatment: [...countBy(done, (a) => a.treatmentTypeId)]
      .map(([treatmentTypeId, l]) => ({ treatmentTypeId, count: l.length }))
      .sort((a, b) => b.count - a.count),
    perStudio: [...countBy(done, (a) => a.studioId)]
      .map(([studioId, l]) => ({
        studioId,
        count: l.length,
        minutes: l.reduce((s, a) => s + a.durationMin, 0),
      }))
      .sort((a, b) => b.count - a.count),
    newPatients: [...patientIds].filter((id) => {
      const first = firstEverDate.get(id)
      return !!first && first >= from && first <= to
    }).length,
  }
}

/** Recap della settimana (lunedì–domenica) che contiene `date`. */
export async function buildWeeklyRecap(store: DataStore, date: ISODate): Promise<WeeklyRecap> {
  const from = startOfWeek(date)
  const to = addDays(from, 6)
  const prevFrom = addDays(from, -7)
  const prevTo = addDays(from, -1)
  const appts = await store.appointments.range(prevFrom, addDays(to, 7))

  // Prima seduta fatta di ogni paziente visto nel periodo (per "nuovi pazienti").
  const firstEverDate = new Map<string, ISODate>()
  const seenIds = [...new Set(appts.filter((a) => a.status === 'fatto').map((a) => a.patientId))]
  await Promise.all(
    seenIds.map(async (id) => {
      const first = (await store.appointments.byPatient(id)).find((a) => a.status === 'fatto')
      if (first) firstEverDate.set(id, first.date)
    }),
  )

  const nextWeekPlanned = appts.filter(
    (a) => a.date > to && a.date <= addDays(to, 7) && a.status === 'previsto',
  ).length

  return {
    current: summarize(from, to, appts, firstEverDate),
    previous: summarize(prevFrom, prevTo, appts, firstEverDate),
    nextWeekPlanned,
    recallsDue: await countRecallsDue(store, date),
  }
}

/** Pazienti con il richiamo in scadenza entro il mese di `date` e non ancora prenotati. */
export async function countRecallsDue(store: DataStore, date: ISODate): Promise<number> {
  return (await listRecallsDue(store, date)).length
}

/** Stessa regola della Lista richiami (buildRecallList), così i due elenchi coincidono. */
export async function listRecallsDue(
  store: DataStore,
  date: ISODate,
): Promise<{ patientId: string; recall: string }[]> {
  const month = date.slice(0, 7)
  return (await buildRecallList(store, date))
    .filter((x) => x.due <= month && x.state !== 'prenotato')
    .map((x) => ({ patientId: x.patient.id, recall: x.due }))
}
