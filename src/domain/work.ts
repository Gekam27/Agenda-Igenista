/**
 * Lavoro: quanto ti deve ogni studio, cosa ti ha già pagato, crediti ECM e scadenze.
 * Solo logica pura: nessun accesso al database né al browser.
 */
import type {
  Deadline,
  EcmCourse,
  ISODate,
  PastPay,
  Payment,
  Studio,
  StudioPay,
  WorkDoc,
  WorkDocInput,
  WorkedSession,
} from '../data/types'
import { addDays, fromISODate, monthName, toMinutes, toISODate } from './dates'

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

/**
 * Numero scritto all'italiana ("1.234,50", "1.200") o all'inglese ("12.50", "1,234.50");
 * undefined se vuoto o non valido. Un punto seguito da tre cifre separa le migliaia: "1.200" = milleduecento.
 */
export function parseNum(s: string | number | undefined): number | undefined {
  if (s === undefined) return undefined
  if (typeof s === 'number') return Number.isFinite(s) ? s : undefined
  let t = s.replace(/[€%\s]/g, '')
  if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d*)?$/.test(t)) t = t.replace(/\./g, '')
  else if (/^-?[1-9]\d{0,2}(,\d{3})+\.\d*$/.test(t)) t = t.replace(/,/g, '')
  if (!/^-?(\d+[.,]?\d*|[.,]\d+)$/.test(t)) return undefined
  return Number(t.replace(',', '.'))
}

/** Come parseNum, ma un testo che non è un numero diventa NaN: chi salva può segnalarlo invece di perderlo. */
export function parseField(s: string | undefined): number | undefined {
  return s?.trim() ? (parseNum(s) ?? NaN) : undefined
}

/**
 * Mese 'YYYY-MM' da quello che scrive l'utente: dove il browser non ha il selettore del mese
 * (Safari e Firefox sul computer) il campo è testo libero ("11/2026", "novembre 2026").
 */
export function parseMonth(s: string | undefined): string | undefined {
  const t = (s ?? '').trim().toLowerCase()
  const ok = (y: string, m: number) => (m >= 1 && m <= 12 ? `${y}-${String(m).padStart(2, '0')}` : undefined)
  let r = /^(\d{4})[-/.\s](\d{1,2})$/.exec(t)
  if (r) return ok(r[1], Number(r[2]))
  r = /^(\d{1,2})[-/.\s](\d{4})$/.exec(t)
  if (r) return ok(r[2], Number(r[1]))
  r = /^([a-z]{3,})\.?\s+(\d{4})$/.exec(t)
  if (!r) return undefined
  const name = r[1]
  return ok(r[2], Array.from({ length: 12 }, (_, i) => monthName(i)).findIndex((m) => m.startsWith(name)) + 1)
}

// Il pizzico in più compensa la virgola mobile (1,005 in memoria è 1,00499…).
const round2 = (n: number) => Math.round((n + Math.sign(n) * 1e-9) * 100) / 100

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
  /** Come pagava lo studio in quel periodo (se è cambiato: nell'ultimo mese). */
  model?: StudioPay['model']
  /** Ci sono sedute senza prezzo (percentuale) o lo studio non ha un compenso impostato. */
  incomplete: boolean
}

/** Le condizioni che servono al calcolo di un mese. */
type PayTerms = Omit<PastPay, 'until'>

/** Minuti del turno (0 se lo studio non ha un orario). */
function shiftMinutes(s: Pick<Studio, 'startTime' | 'endTime'>): number {
  return s.startTime && s.endTime ? Math.max(0, toMinutes(s.endTime) - toMinutes(s.startTime)) : 0
}

function currentTerms(s: Studio): PayTerms | undefined {
  if (!s.pay) return undefined
  const { model, amount, byTreatment, payNoShow } = s.pay
  return {
    model,
    amount,
    ...(byTreatment && (model === 'seduta' || model === 'percentuale') ? { byTreatment } : {}),
    ...(payNoShow ? { payNoShow } : {}),
    ...(model === 'ora' ? { shiftMin: shiftMinutes(s) } : {}),
  }
}

/** Le condizioni valide in un mese: quelle di allora, se da allora sono cambiate. */
function termsAt(s: Studio, month: string): PayTerms | undefined {
  const past = (s.pay?.previous ?? []).filter((p) => p.until >= month).sort((a, b) => a.until.localeCompare(b.until))[0]
  return past ?? currentTerms(s)
}

/** Stesso contenuto, qualunque sia l'ordine dei campi. */
export const sameJson = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b))
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (!v || typeof v !== 'object') return v
  return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)]))
}

/** Un compenso impostato davvero (non lasciato a metà). */
const isSet = (t: PayTerms | undefined): t is PayTerms => !!t && (t.amount > 0 || (t.model === 'seduta' && !!t.byTreatment))

/** È cambiato quanto o come paga lo studio? (Non contano nome, colore, giorni di pagamento…) */
export function payTermsChanged(before: Studio, after: Studio): boolean {
  const a = currentTerms(before)
  const b = currentTerms(after)
  return isSet(a) && !!b && !sameJson(a, b)
}

/** Il cambio aggiunge solo prezzi che mancavano nel listino a percentuale: vale anche per i mesi passati. */
export function onlyFillsPrices(before: Studio, after: Studio): boolean {
  const a = currentTerms(before)
  const b = currentTerms(after)
  if (a?.model !== 'percentuale' || b?.model !== 'percentuale') return false
  return sameJson({ ...a, byTreatment: { ...b.byTreatment, ...a.byTreatment } }, b)
}

/**
 * Da applicare quando si salva uno studio esistente. Con `from` = 'YYYY-MM' le nuove condizioni valgono
 * da quel mese e i mesi prima restano calcolati con quelle di allora: senza, un aumento farebbe comparire
 * debiti nei mesi già pagati. Con 'sempre' è una correzione: le condizioni di adesso valgono per tutti
 * i mesi e lo storico si cancella (anche se nient'altro è cambiato).
 */
export function withPayHistory(before: Studio, after: Studio, from: string): Studio {
  if (!after.pay) return after
  let previous = from === 'sempre' ? [] : (before.pay?.previous ?? [])
  if (from !== 'sempre' && payTermsChanged(before, after) && !onlyFillsPrices(before, after)) {
    const until = addMonthsYM(from, -1)
    const old = termsAt(before, until)!
    previous = [...previous.filter((p) => p.until < until), { ...old, until }]
  }
  // I prezzi aggiunti adesso completano anche i listini a percentuale di prima, che ne erano privi.
  if (after.pay.model === 'percentuale')
    previous = previous.map((p) => (p.model === 'percentuale' ? { ...p, byTreatment: { ...after.pay!.byTreatment, ...p.byTreatment } } : p))
  return { ...after, pay: { ...after.pay, previous: previous.length ? previous : undefined } }
}

/** Cosa non va nel compenso scritto (undefined = tutto a posto). Un numero illeggibile arriva come NaN. */
export function checkPay(pay: StudioPay | undefined): string | undefined {
  if (!pay) return undefined
  const prices = Object.values(pay.byTreatment ?? {})
  if (prices.some((p) => !Number.isFinite(p) || p < 0)) return 'Nel listino c’è un prezzo che non si legge: scrivilo come 45 o 45,50.'
  const listOnly = pay.model === 'seduta' && pay.amount === 0 && prices.length > 0
  if (pay.model === 'percentuale') {
    if (!(pay.amount > 0 && pay.amount <= 100)) return 'Scrivi la percentuale, da 1 a 100.'
  } else if (!listOnly && !(pay.amount > 0 && Number.isFinite(pay.amount))) return "Scrivi l'importo del compenso, come 35 o 35,50."
  if (pay.paymentDays !== undefined && !(Number.isInteger(pay.paymentDays) && pay.paymentDays >= 0 && pay.paymentDays <= 365))
    return 'I giorni per il pagamento sono un numero intero, come 30.'
  if (pay.trackFrom !== undefined && parseMonth(pay.trackFrom) !== pay.trackFrom) return 'Scrivi da che mese tenere il conto, come 11/2026.'
  return undefined
}

function counts(a: WorkedSession, pay: PayTerms | undefined): 'done' | 'planned' | null {
  if (a.status === 'fatto') return 'done'
  if (a.status === 'non_presentato' && pay?.payNoShow) return 'done'
  if (a.status === 'previsto') return 'planned'
  return null
}

/** `skipDays`: giorni già contati altrove (il turno di un giorno si paga una volta sola). */
function valueOf(appts: WorkedSession[], pay: PayTerms | undefined, skipDays = new Set<ISODate>()) {
  const days = new Set(appts.map((a) => a.date))
  if (!pay) return { value: 0, days: days.size, minutes: 0, incomplete: appts.length > 0 }
  const paidDays = [...days].filter((d) => !skipDays.has(d)).length
  let incomplete = appts.length > 0 && !(pay.amount > 0)
  let minutes = 0
  let value = 0
  switch (pay.model) {
    case 'seduta': {
      const price = (a: WorkedSession) => pay.byTreatment?.[a.treatmentTypeId]
      for (const a of appts) value += price(a) ?? pay.amount
      incomplete = incomplete && appts.some((a) => price(a) === undefined)
      break
    }
    case 'percentuale':
      for (const a of appts) {
        const price = pay.byTreatment?.[a.treatmentTypeId]
        if (price === undefined) incomplete = true
        else value += (price * pay.amount) / 100
      }
      break
    case 'ora':
      // Ore del turno se lo studio ha un orario, altrimenti la durata delle sedute.
      if (pay.shiftMin) minutes = pay.shiftMin * paidDays
      else for (const a of appts) minutes += a.durationMin
      value = (minutes / 60) * pay.amount
      break
    case 'giornata':
      value = paidDays * pay.amount
      break
    case 'mensile':
      // Il fisso non dipende dalle sedute: lo conta earnings una volta al mese.
      break
  }
  return { value: round2(value), days: days.size, minutes, incomplete }
}

/**
 * Compensi di un periodo per ogni studio, mese per mese con le condizioni di allora.
 * `months` = i mesi interi del periodo (per il fisso mensile); `now` = oggi: un fisso di un mese
 * che deve ancora cominciare è previsto, non maturato.
 */
export function earnings(
  studios: Studio[],
  appointments: WorkedSession[],
  opts: { months?: string[]; now?: ISODate } = {},
): StudioEarnings[] {
  const out: StudioEarnings[] = []
  for (const s of studios) {
    const mine = appointments.filter((a) => a.studioId === s.id)
    const e: StudioEarnings = { studioId: s.id, sessions: 0, days: 0, minutes: 0, earned: 0, planned: 0, incomplete: false }
    const track = parseMonth(s.pay?.trackFrom)
    let fixed = false
    const worked = [...new Set(mine.map((a) => monthOf(a.date)))]
    const full = opts.months ?? worked
    for (const month of [...new Set([...worked, ...full])].sort()) {
      const terms = termsAt(s, month)
      e.model = terms?.model
      const inMonth = mine.filter((a) => monthOf(a.date) === month)
      const done = inMonth.filter((a) => counts(a, terms) === 'done')
      const d = valueOf(done, terms)
      const p = valueOf(inMonth.filter((a) => counts(a, terms) === 'planned'), terms, new Set(done.map((a) => a.date)))
      e.sessions += done.length
      e.days += d.days
      e.minutes += d.minutes
      e.earned += d.value
      e.planned += p.value
      e.incomplete ||= d.incomplete || p.incomplete
      if (terms?.model !== 'mensile' || !full.includes(month)) continue
      // Senza sedute il fisso si conta solo se ci lavori ancora e da quando tieni il conto.
      if (!inMonth.length && (s.archived || (track && month < track))) continue
      fixed = true
      if (opts.now && month > monthOf(opts.now)) e.planned += terms.amount
      else e.earned += terms.amount
    }
    if (!mine.length && !fixed) continue
    out.push({ ...e, earned: round2(e.earned), planned: round2(e.planned) })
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
  appointments: WorkedSession[],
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
      const from = parseMonth(studios.find((s) => s.id === studioId)?.pay?.trackFrom)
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
export interface DeadlinePreset {
  title: string
  category: Deadline['category']
  month: number
  day: number
  notes?: string
  repeat: Deadline['repeat']
}
export const DEADLINE_PRESETS: DeadlinePreset[] = [
  {
    title: "Quota annuale dell'Ordine (TSRM-PSTRP)",
    category: 'albo',
    month: 1,
    day: 31,
    notes: "La data esatta la decide il tuo Ordine provinciale: controlla l'avviso PagoPA.",
    repeat: 'annuale',
  },
  { title: 'Rinnovo polizza RC professionale', category: 'assicurazione', month: 1, day: 1, notes: 'Obbligatoria per chi esercita (legge Gelli-Bianco).', repeat: 'annuale' },
  { title: 'Rinnovo PEC', category: 'pec', month: 1, day: 1, repeat: 'annuale' },
  { title: 'Rinnovo firma digitale / SPID', category: 'firma', month: 1, day: 1, repeat: 'annuale' },
  { title: 'Fine triennio ECM: controlla i crediti su Co.Ge.A.P.S.', category: 'ecm', month: 12, day: 31, repeat: 'nessuna' },
]

/** La prossima data di una scadenza tipica; quella ECM cade alla fine del triennio, non ogni anno. */
export function deadlinePresetDate(p: DeadlinePreset, now: ISODate): ISODate {
  const y = Number(now.slice(0, 4))
  const at = (year: number) => `${year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
  if (p.category === 'ecm') return at(trienniumFor(y) + 2)
  return at(y) < now ? at(y + 1) : at(y)
}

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

/**
 * Segna come fatta: quelle annuali passano all'anno dopo, le altre si chiudono.
 * Una annuale già segnata oggi resta com'è: un doppio tocco non salta un anno.
 */
export function completeDeadline(d: Deadline, now: ISODate): Deadline {
  if (d.repeat === 'annuale') {
    if (d.lastDoneAt === now && d.due > now) return d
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

// ---------------- Moduli ----------------

/**
 * Salva un modulo rimasto aperto mentre lo stesso dato cambiava altrove (un altro telefono, un'altra scheda):
 * dei campi di `mine` si applicano solo quelli cambiati qui rispetto a `start`, gli altri restano quelli di adesso (`now`).
 */
export function mergeEdits<T extends object>(start: Partial<T> | undefined, mine: T, now: T | undefined): T {
  if (!now || !start) return mine
  const out = { ...now }
  for (const k of Object.keys(mine) as (keyof T)[]) if (!sameJson(start[k], mine[k])) out[k] = mine[k]
  return clash(start, mine, now) && 'updatedAt' in start ? { ...out, updatedAt: start.updatedAt } : out
}

/**
 * Un campo è stato cambiato, in modo diverso, sia qui sia altrove. Vince quello di qui, ma si salva con l'updatedAt
 * di partenza: così l'archivio si accorge della versione mai vista e la conserva come conflitto.
 */
function clash<T extends object>(start: Partial<T>, mine: T, now: T): boolean {
  return (Object.keys(mine) as (keyof T)[]).some(
    (k) => k !== 'updatedAt' && !sameJson(start[k], mine[k]) && !sameJson(start[k], now[k]) && !sameJson(mine[k], now[k]),
  )
}

/**
 * mergeEdits per un documento. Anche il file è un campo: se è stato sostituito sia qui sia altrove vale quello di
 * qui, e l'archivio conserva l'altro. Un file cambiato solo altrove resta (qui non se ne manda uno).
 */
export function mergeDoc(start: Partial<WorkDoc>, mine: WorkDocInput, now: WorkDoc | undefined, file?: Pick<WorkDocInput, 'file' | 'fileName' | 'thumb'>): WorkDocInput {
  const { id, updatedAt, title, category, date, expires, notes } = mergeEdits<WorkDocInput>(start, mine, now)
  const fileClash = !!file && !!now && (['fileName', 'size', 'mime'] as const).some((k) => start[k] !== now[k])
  return { id, updatedAt: fileClash ? start.updatedAt : updatedAt, title, category, date, expires, notes, ...file }
}

/**
 * mergeEdits per uno studio. Anche dentro il compenso contano solo i campi cambiati qui; modello, importo e
 * listino però vanno sempre insieme. Lo storico resta quello più recente.
 */
export function mergeStudio(start: Studio | undefined, mine: Studio, now: Studio | undefined): Studio {
  if (!start?.pay || !mine.pay || !now?.pay) return mergeEdits(start, mine, now)
  // Il compenso diviso in: condizioni (un blocco solo) e il resto. Lo storico lo gestisce withPayHistory.
  const split = ({ model, amount, byTreatment, previous: _p, ...rest }: StudioPay) => ({ ...rest, price: { model, amount, byTreatment } })
  const [a, b, c] = [split(start.pay), split(mine.pay), split(now.pay)]
  const { price, ...rest } = mergeEdits(a, b, c)
  const out = mergeEdits(start, { ...mine, pay: start.pay }, now)
  return { ...out, ...(clash(a, b, c) ? { updatedAt: start.updatedAt } : {}), pay: { ...rest, ...price, previous: now.pay.previous } }
}
