import type { DataStore } from '../data/store'
import type { Appointment, ISODate } from '../data/types'
import { addDays, ageAt, formatLong, startOfWeek } from './dates'
import { indexTrend } from './progress'

/** Un "momento" della settimana, come le schede delle app del sonno. */
export interface Moment {
  kind: 'improved' | 'lightest' | 'busiest' | 'longest-day' | 'all-present' | 'welcome' | 'loyal' | 'gums'
  /** Testo corto in alto (sopratitolo). */
  label: string
  /** La frase principale. */
  title: string
  /** Dettaglio sotto. */
  detail?: string
  /** Paziente collegato (per aprire la scheda). */
  patientId?: string
}

const done = (a: Appointment) => a.status === 'fatto'
const monthsWord = (weeks: number) => {
  const m = Math.round(weeks / 4.35)
  return m >= 12 && m % 12 === 0 ? (m === 12 ? 'un anno' : `${m / 12} anni`) : m <= 1 ? 'un mese' : `${m} mesi`
}

/**
 * I momenti della settimana che contiene `date`, dal più interessante.
 * Guarda indietro fino a un anno per i confronti ("la più leggera da 3 mesi").
 */
export async function buildMoments(store: DataStore, date: ISODate, max = 4): Promise<Moment[]> {
  const from = startOfWeek(date)
  const to = addDays(from, 6)
  const histFrom = addDays(from, -52 * 7)
  const appts = await store.appointments.range(histFrom, to)
  const week = appts.filter((a) => a.date >= from && done(a))
  if (!week.length) return []
  const out: Moment[] = []

  // Settimane precedenti, dalla più vicina: sedute fatte per settimana.
  const prevWeeks: number[] = []
  for (let w = 1; w <= 52; w++) {
    const f = addDays(from, -7 * w)
    const t = addDays(f, 6)
    prevWeeks.push(appts.filter((a) => a.date >= f && a.date <= t && done(a)).length)
  }
  // Ignora le settimane prima dell'inizio dell'uso dell'app.
  const lastActive = prevWeeks.reduce((last, n, i) => (n > 0 ? i : last), -1)
  const history = prevWeeks.slice(0, lastActive + 1)
  const n = week.length

  // 1. Il paziente più migliorato (visite della settimana con indici).
  const patientIds = [...new Set(week.map((a) => a.patientId))]
  let best: { id: string; gain: number; from: number; to: number; what: string } | undefined
  await Promise.all(
    patientIds.map(async (id) => {
      const visits = (await store.visits.byPatient(id)).filter((v) => v.date <= to)
      for (const [key, what] of [['bleedingIndex', 'sanguinamento'], ['plaqueIndex', 'placca']] as const) {
        const t = indexTrend(visits, key)
        if (!t.last || t.last.date < from || t.points.length < 2) continue
        const prev = t.points.at(-2)!
        const gain = prev.value - t.last.value
        if (gain >= 10 && (!best || gain > best.gain)) best = { id, gain, from: prev.value, to: t.last.value, what }
      }
    }),
  )
  if (best) {
    const p = await store.patients.get(best.id)
    out.push({
      kind: 'improved',
      label: 'Il più migliorato',
      title: p ? `${p.firstName} ${p.lastName}` : 'Un paziente',
      detail: `${best.what[0].toUpperCase()}${best.what.slice(1)} dal ${best.from}% al ${best.to}%`,
      patientId: best.id,
    })
  }

  // 2. Settimana più leggera / più piena da N mesi (servono almeno 6 settimane di storia).
  if (history.length >= 6) {
    const lighterRun = history.findIndex((x) => x <= n && x > 0)
    const heavierRun = history.findIndex((x) => x >= n)
    const runLight = lighterRun === -1 ? history.length : lighterRun
    const runHeavy = heavierRun === -1 ? history.length : heavierRun
    if (runHeavy >= 6) {
      out.push({
        kind: 'busiest',
        label: 'Record',
        title: runHeavy === history.length ? 'La settimana più piena di sempre' : `La settimana più piena da ${monthsWord(runHeavy)}`,
        detail: `${n} sedute fatte`,
      })
    } else if (runLight >= 6) {
      out.push({
        kind: 'lightest',
        label: 'Respiro',
        title: `La settimana più leggera da ${monthsWord(runLight)}`,
        detail: `${n} ${n === 1 ? 'seduta' : 'sedute'}: un po’ di riposo meritato`,
      })
    }
  }

  // 3. Gengive: media del sanguinamento della settimana contro le 4 settimane prima.
  const visitsWeek = await store.visits.range(from, to)
  const visitsBefore = await store.visits.range(addDays(from, -28), addDays(from, -1))
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : undefined)
  const bw = avg(visitsWeek.flatMap((v) => (v.bleedingIndex != null ? [v.bleedingIndex] : [])))
  const bb = avg(visitsBefore.flatMap((v) => (v.bleedingIndex != null ? [v.bleedingIndex] : [])))
  if (bw != null && bb != null && bb - bw >= 5) {
    out.push({
      kind: 'gums',
      label: 'Gengive più sane',
      title: `Sanguinamento medio ${Math.round(bw)}%`,
      detail: `${Math.round(bb - bw)} punti meno del mese prima`,
    })
  }

  // 4. Tutti presenti (almeno 5 sedute e nessun non presentato).
  const noShow = appts.filter((a) => a.date >= from && a.status === 'non_presentato').length
  if (n >= 5 && noShow === 0) {
    out.push({ kind: 'all-present', label: 'Tutti presenti', title: 'Nessun appuntamento saltato', detail: `${n} su ${n}, nessuno è mancato` })
  }

  // 5. Nuovi pazienti.
  const firstSeen = new Map<string, ISODate>()
  for (const a of appts) if (done(a) && !firstSeen.has(a.patientId)) firstSeen.set(a.patientId, a.date)
  const knownBefore = await Promise.all(
    patientIds.map(async (id) => (await store.appointments.byPatient(id)).find(done)?.date ?? firstSeen.get(id)!),
  )
  const newcomers = knownBefore.filter((d) => d >= from).length
  if (newcomers >= 1) {
    out.push({
      kind: 'welcome',
      label: 'Benvenuti',
      title: newcomers === 1 ? 'Un paziente nuovo' : `${newcomers} pazienti nuovi`,
      detail: 'Alla prima seduta con te',
    })
  }

  // 6. Il paziente più fedele visto in settimana (da almeno 2 anni).
  const loyal = patientIds
    .map((id, i) => ({ id, since: knownBefore[i] }))
    .filter((x) => x.since < from)
    .sort((a, b) => a.since.localeCompare(b.since))[0]
  if (loyal) {
    const seen = week.filter((a) => a.patientId === loyal.id).at(-1)!.date
    const years = ageAt(loyal.since, seen)
    if (years >= 2) {
      const p = await store.patients.get(loyal.id)
      out.push({
        kind: 'loyal',
        label: 'Fedeltà',
        title: p ? `${p.firstName} ${p.lastName}` : 'Un paziente',
        detail: `Con te da ${years} anni`,
        patientId: loyal.id,
      })
    }
  }

  // 7. Il giorno più lungo in poltrona.
  const perDay = new Map<ISODate, number>()
  for (const a of week) perDay.set(a.date, (perDay.get(a.date) ?? 0) + a.durationMin)
  const [longDate, longMin] = [...perDay].sort((a, b) => b[1] - a[1])[0]
  if (longMin >= 240) {
    const h = Math.floor(longMin / 60)
    const m = longMin % 60
    out.push({
      kind: 'longest-day',
      label: 'Il giorno più lungo',
      title: formatLong(longDate)[0].toUpperCase() + formatLong(longDate).slice(1),
      detail: `${h} h${m ? ` ${m} min` : ''} in poltrona`,
    })
  }

  return out.slice(0, max)
}
