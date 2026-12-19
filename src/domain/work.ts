/**
 * Lavoro: quanto ti deve ogni studio, cosa ti ha già pagato, crediti ECM e scadenze.
 * Solo logica pura: nessun accesso al database né al browser.
 */
import type {
  Appointment,
  Deadline,
  EcmCourse,
  ISODate,
  Payment,
  Studio,
  StudioPay,
  WorkDoc,
} from '../data/types'
import { addDays, fromISODate, toMinutes, toISODate } from './dates'

// ---------------- Compensi ----------------

export const PAY_MODEL_LABEL: Record<StudioPay['model'], string> = {
  seduta: 'A seduta',
  percentuale: 'A percentuale',
  ora: "All'ora",
  giornata: 'A giornata',
  mensile: 'Fisso mensile',
}

/** Unità dell'importo, da mostrare accanto al campo. */
export const PAY_MODEL_UNIT: Record<StudioPay['model'], string> = {
  seduta: '€ a seduta',
  percentuale: '% di quanto paga il paziente',
  ora: "€ all'ora",
  giornata: '€ al giorno',
  mensile: '€ al mese',
}

export function euro(n: number, decimals: 0 | 2 = 2): string {
  return n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

/** Numero scritto all'italiana ("1.234,50") o all'inglese ("12.50"); undefined se vuoto o non valido. */
export function parseNum(s: string | number | undefined): number | undefined {
  if (s === undefined) return undefined
  if (typeof s === 'number') return Number.isFinite(s) ? s : undefined
  let t = s.trim().replace(/[€\s]/g, '')
  if (!t) return undefined
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Mese 'YYYY-MM' di una data. */
export const monthOf = (date: ISODate) => date.slice(0, 7)

/** Primo e ultimo giorno di un mese 'YYYY-MM'. */
export function monthRange(month: string): { from: ISODate; to: ISODate } {
  const [y, m] = month.split('-').map(Number)
  return { from: `${month}-01`, to: toISODate(new Date(y, m, 0)) }
}

export function addMonthsYM(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export interface StudioEarnings {
  studioId: string
  /** Sedute pagate (fatte, più i "non presentato" se lo studio li paga). */
  sessions: number
  /** Giorni diversi in cui hai lavorato lì. */
  days: number
  /** Minuti contati per il compenso orario. */
  minutes: number
  /** Quanto hai maturato con le sedute fatte. */
  earned: number
  /** Quanto maturerai con le sedute ancora previste nel periodo. */
  planned: number
  /** Ci sono sedute senza prezzo (percentuale) o lo studio non ha un compenso impostato. */
  incomplete: boolean
}

function counts(a: Appointment, pay: StudioPay | undefined): 'done' | 'planned' | null {
  if (a.status === 'fatto') return 'done'
  if (a.status === 'non_presentato' && pay?.payNoShow) return 'done'
  if (a.status === 'previsto') return 'planned'
  return null
}

function valueOf(appts: Appointment[], studio: Studio): { value: number; days: number; minutes: number; incomplete: boolean } {
  const pay = studio.pay
  const days = new Set(appts.map((a) => a.date))
  if (!pay) return { value: 0, days: days.size, minutes: 0, incomplete: appts.length > 0 }
  let incomplete = false
  let minutes = 0
  let value = 0
  switch (pay.model) {
    case 'seduta':
      for (const a of appts) value += pay.byTreatment?.[a.treatmentTypeId] ?? pay.amount
      break
    case 'percentuale':
      for (const a of appts) {
        const price = pay.byTreatment?.[a.treatmentTypeId]
        if (price === undefined) incomplete = true
        else value += (price * pay.amount) / 100
      }
      break
    case 'ora': {
      // Ore del turno se lo studio ha un orario, altrimenti la durata delle sedute.
      const shift =
        studio.startTime && studio.endTime ? Math.max(0, toMinutes(studio.endTime) - toMinutes(studio.startTime)) : 0
      if (shift) minutes = shift * days.size
      else for (const a of appts) minutes += a.durationMin
      value = (minutes / 60) * pay.amount
      break
    }
    case 'giornata':
      value = days.size * pay.amount
      break
    case 'mensile':
      // Il fisso non dipende dalle sedute: lo conta monthEarnings una volta al mese.
      value = 0
      break
  }
  return { value: round2(value), days: days.size, minutes, incomplete }
}

/**
 * Compensi di un periodo per ogni studio.
 * `months` = quanti mesi interi copre il periodo (per il fisso mensile).
 */
export function earnings(
  studios: Studio[],
  appointments: Appointment[],
  opts: { months?: string[] } = {},
): StudioEarnings[] {
  const out: StudioEarnings[] = []
  for (const s of studios) {
    const mine = appointments.filter((a) => a.studioId === s.id)
    const done = mine.filter((a) => counts(a, s.pay) === 'done')
    const planned = mine.filter((a) => counts(a, s.pay) === 'planned')
    if (!mine.length && (s.archived || s.pay?.model !== 'mensile')) continue
    const d = valueOf(done, s)
    const p = valueOf(planned, s)
    let earned = d.value
    if (s.pay?.model === 'mensile') {
      const months = opts.months ?? [...new Set(mine.map((a) => monthOf(a.date)))]
      earned = round2(months.length * s.pay.amount)
    }
    out.push({
      studioId: s.id,
      sessions: done.length,
      days: d.days,
      minutes: d.minutes,
      earned,
      planned: s.pay?.model === 'mensile' ? 0 : p.value,
      incomplete: d.incomplete || p.incomplete,
    })
  }
  return out.sort((a, b) => b.earned - a.earned)
}

export interface MonthBalance {
  month: string
  studioId: string
  earned: number
  received: number
  /** Quanto manca da incassare (negativo = ti ha pagato di più). */
  due: number
}

/**
 * Per ogni mese e studio: maturato contro incassato.
 * Restituisce solo le righe con qualcosa da dire (maturato o incassato diverso da zero).
 */
export function balances(
  studios: Studio[],
  appointments: Appointment[],
  payments: Payment[],
  months: string[],
): MonthBalance[] {
  const out: MonthBalance[] = []
  for (const month of months) {
    const inMonth = appointments.filter((a) => monthOf(a.date) === month)
    const e = earnings(studios, inMonth, { months: [month] })
    const ids = new Set([...e.map((x) => x.studioId), ...payments.filter((p) => p.month === month).map((p) => p.studioId)])
    for (const studioId of ids) {
      const earned = e.find((x) => x.studioId === studioId)?.earned ?? 0
      const received = round2(payments.filter((p) => p.month === month && p.studioId === studioId).reduce((t, p) => t + p.amount, 0))
      const from = studios.find((s) => s.id === studioId)?.pay?.trackFrom
      if (from && month < from) continue
      if (!earned && !received) continue
      out.push({ month, studioId, earned, received, due: round2(earned - received) })
    }
  }
  return out
}

/** Data entro cui lo studio di solito paga il lavoro di un mese (fine mese + giorni). */
export function expectedPaymentDate(month: string, pay?: StudioPay): ISODate | undefined {
  if (pay?.paymentDays === undefined) return undefined
  return addDays(monthRange(month).to, pay.paymentDays)
}

// ---------------- ECM ----------------

export const DEFAULT_ECM_TARGET = 150
export const DEFAULT_ECM_START = 2026

export interface EcmProgress {
  from: number
  to: number
  target: number
  total: number
  remaining: number
  byYear: { year: number; credits: number }[]
  byKind: Record<string, number>
  /** Crediti da fare in ognuno degli anni che restano (anno in corso compreso). */
  perYearLeft: number
  courses: EcmCourse[]
}

/** Il triennio che contiene un anno, partendo da quello in corso (2026–2028, 2029–2031…). */
export function trienniumFor(year: number, start = DEFAULT_ECM_START): number {
  return start + Math.floor((year - start) / 3) * 3
}

export function ecmProgress(courses: EcmCourse[], start: number, target: number, now: ISODate): EcmProgress {
  const to = start + 2
  const inside = courses.filter((c) => {
    const y = Number(c.date.slice(0, 4))
    return y >= start && y <= to
  })
  const total = round2(inside.reduce((t, c) => t + c.credits, 0))
  const byYear = [start, start + 1, start + 2].map((year) => ({
    year,
    credits: round2(inside.filter((c) => Number(c.date.slice(0, 4)) === year).reduce((t, c) => t + c.credits, 0)),
  }))
  const byKind: Record<string, number> = {}
  for (const c of inside) byKind[c.kind] = round2((byKind[c.kind] ?? 0) + c.credits)
  const remaining = Math.max(0, round2(target - total))
  const nowYear = Number(now.slice(0, 4))
  const yearsLeft = Math.max(1, to - Math.max(start, nowYear) + 1)
  return {
    from: start,
    to,
    target,
    total,
    remaining,
    byYear,
    byKind,
    perYearLeft: nowYear > to ? remaining : Math.ceil(remaining / yearsLeft),
    courses: inside,
  }
}

// ---------------- Scadenze ----------------

export const DEADLINE_CATEGORY_LABEL: Record<Deadline['category'], string> = {
  albo: 'Albo',
  assicurazione: 'Assicurazione',
  ecm: 'ECM',
  pec: 'PEC',
  firma: 'Firma digitale',
  contratto: 'Contratto',
  salute: 'Salute e sicurezza',
  altro: 'Altro',
}

/** Scadenze tipiche di un'igienista libera professionista, da aggiungere con un tocco. */
export const DEADLINE_PRESETS: { title: string; category: Deadline['category']; month: number; day: number; notes?: string }[] = [
  {
    title: "Quota annuale dell'Ordine (TSRM-PSTRP)",
    category: 'albo',
    month: 1,
    day: 31,
    notes: "La data esatta la decide il tuo Ordine provinciale: controlla l'avviso PagoPA.",
  },
  { title: 'Rinnovo polizza RC professionale', category: 'assicurazione', month: 1, day: 1, notes: 'Obbligatoria per chi esercita (legge Gelli-Bianco).' },
  { title: 'Rinnovo PEC', category: 'pec', month: 1, day: 1 },
  { title: 'Rinnovo firma digitale / SPID', category: 'firma', month: 1, day: 1 },
  { title: 'Fine triennio ECM: controlla i crediti su Co.Ge.A.P.S.', category: 'ecm', month: 12, day: 31 },
]

export type DeadlineState = 'scaduta' | 'imminente' | 'futura' | 'fatta'

/** Giorni da oggi alla data (negativo = passata). */
export function daysUntil(date: ISODate, now: ISODate): number {
  return Math.round((fromISODate(date).getTime() - fromISODate(now).getTime()) / 86_400_000)
}

export function deadlineState(d: Pick<Deadline, 'due' | 'done'>, now: ISODate, soonDays = 30): DeadlineState {
  if (d.done) return 'fatta'
  const n = daysUntil(d.due, now)
  if (n < 0) return 'scaduta'
  if (n <= soonDays) return 'imminente'
  return 'futura'
}

/** Stessa data un anno dopo (il 29 febbraio diventa 28). */
export function nextYear(date: ISODate): ISODate {
  const [y, m, d] = date.split('-').map(Number)
  const last = new Date(y + 1, m, 0).getDate()
  return `${y + 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

/** Segna come fatta: quelle annuali passano all'anno dopo, le altre si chiudono. */
export function completeDeadline(d: Deadline, now: ISODate): Deadline {
  if (d.repeat === 'annuale') {
    let due = nextYear(d.due)
    while (daysUntil(due, now) < 0) due = nextYear(due)
    return { ...d, due, lastDoneAt: now, done: false }
  }
  return { ...d, done: true, lastDoneAt: now }
}

export interface Reminder {
  kind: 'scadenza' | 'documento'
  id: string
  title: string
  date: ISODate
  state: DeadlineState
  days: number
}

/** Scadenze e documenti in scadenza da mostrare in Oggi (scaduti o entro `soonDays`). */
export function reminders(deadlines: Deadline[], docs: WorkDoc[], now: ISODate, soonDays = 30): Reminder[] {
  const out: Reminder[] = []
  for (const d of deadlines) {
    const state = deadlineState(d, now, soonDays)
    if (state === 'scaduta' || state === 'imminente')
      out.push({ kind: 'scadenza', id: d.id, title: d.title, date: d.due, state, days: daysUntil(d.due, now) })
  }
  for (const doc of docs) {
    if (!doc.expires) continue
    const state = deadlineState({ due: doc.expires }, now, soonDays)
    if (state === 'scaduta' || state === 'imminente')
      out.push({ kind: 'documento', id: doc.id, title: `Scade: ${doc.title}`, date: doc.expires, state, days: daysUntil(doc.expires, now) })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

export function whenText(days: number): string {
  if (days === 0) return 'oggi'
  if (days === 1) return 'domani'
  if (days === -1) return 'ieri'
  if (days < 0) return `${-days} giorni fa`
  return `tra ${days} giorni`
}

export const DOC_CATEGORY_LABEL: Record<WorkDoc['category'], string> = {
  identita: 'Identità',
  titoli: 'Titoli di studio',
  albo: 'Albo',
  assicurazione: 'Assicurazione',
  ecm: 'Attestati ECM',
  contratto: 'Contratti',
  fiscale: 'Fiscale',
  altro: 'Altro',
}
