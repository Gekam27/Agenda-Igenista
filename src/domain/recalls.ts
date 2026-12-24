import type { AppointmentSlot, DataStore, VisitDates } from '../data/store'
import type { ISODate, Patient, RecallContactStatus, Settings, Visit } from '../data/types'
import { nowIso } from '../data/util'
import { addDays, fromISODate, toISODate } from './dates'

/**
 * Lista richiami: chi va richiamato per la prossima igiene.
 *
 * Scadenza ('YYYY-MM') di un paziente:
 * 1. il "prossimo richiamo" scritto nell'ultima seduta, se c'è;
 * 2. altrimenti ultima seduta + intervallo del paziente (o quello predefinito).
 * Conta come seduta anche un appuntamento segnato "fatto" senza note.
 * Chi non ha mai fatto una seduta non entra nella lista.
 */

export const DEFAULT_RECALL_MONTHS = 6
export const DEFAULT_RECALL_MESSAGE =
  'Buongiorno {nome}, sono la sua igienista dello {studio}. Sono passati circa {mesi} mesi dall’ultima seduta di igiene: le va di fissare il prossimo appuntamento? Avrei posto {giorni}. Mi dica pure giorno e orario che preferisce.'

/** Quanto avanti guardare: scadenze fino al mese di oggi + 4 settimane. */
export const RECALL_LOOKAHEAD_DAYS = 28

export type RecallState = 'da_contattare' | RecallContactStatus

/** L'ultima seduta: una visita, oppure un appuntamento fatto di cui non si sono scritte le note. */
export type LastSession = Pick<Visit, 'date' | 'nextRecall' | 'treatmentTypeId' | 'studioId'>

export interface RecallItem {
  patient: Patient
  /** Scadenza 'YYYY-MM'. */
  due: string
  /** true se la scadenza è in un mese già passato. */
  overdue: boolean
  lastVisit: LastSession
  /** Intervallo previsto tra due sedute. */
  months: number
  /** Mesi davvero passati dall'ultima seduta (almeno 1). */
  monthsSince: number
  state: RecallState
  /** Primo appuntamento futuro previsto, se c'è (allora lo stato è "prenotato"). */
  nextAppointment?: AppointmentSlot
  contactedAt?: string
}

/** 'YYYY-MM' + n mesi. */
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number)
  const tot = y * 12 + (m - 1) + n
  return `${Math.floor(tot / 12)}-${String((tot % 12) + 1).padStart(2, '0')}`
}

export function recallMonthsFor(p: Patient, s?: Pick<Settings, 'recallMonthsDefault'>): number {
  return p.recallMonths || s?.recallMonthsDefault || DEFAULT_RECALL_MONTHS
}

/** La più recente fino a `date`; nello stesso giorno l'ultima creata, uguale su ogni dispositivo. */
function newest<T extends { id: string; date: ISODate; createdAt: string }>(rows: T[], date: ISODate): T | undefined {
  const after = (x: T, y: T) => {
    if (x.date !== y.date) return x.date > y.date
    return x.createdAt === y.createdAt ? x.id > y.id : x.createdAt > y.createdAt
  }
  return rows.reduce<T | undefined>((best, x) => (x.date <= date && (!best || after(x, best)) ? x : best), undefined)
}

/**
 * L'ultima seduta fino a `date`. Un appuntamento "fatto" più recente dell'ultima visita vale come
 * seduta: il "prossimo richiamo" scritto prima vale solo se è per un mese successivo a quella seduta.
 * Le visite con data futura (scritte male) non contano.
 */
export function lastSession(
  visits: (VisitDates & Pick<Visit, 'nextRecall'>)[],
  appts: AppointmentSlot[],
  date: ISODate,
): LastSession | undefined {
  const visit = newest(visits, date)
  const written = new Set(visits.filter((v) => v.date <= date).map((v) => v.appointmentId).filter(Boolean))
  const appt = newest(appts.filter((a) => a.status === 'fatto' && !written.has(a.id)), date)
  if (!appt || (visit && visit.date >= appt.date)) return visit
  // Un richiamo scritto per un mese ancora successivo a questa seduta resta valido (es. parodontale ogni 3 mesi).
  const nextRecall = visit?.nextRecall && visit.nextRecall > appt.date.slice(0, 7) ? visit.nextRecall : undefined
  return { date: appt.date, nextRecall, treatmentTypeId: appt.treatmentTypeId, studioId: appt.studioId }
}

function monthsBetween(from: ISODate, to: ISODate): number {
  const days = Math.round((fromISODate(to).getTime() - fromISODate(from).getTime()) / 864e5)
  return Math.max(1, Math.round(days / 30.44))
}

export function recallDue(p: Patient, last: LastSession, s?: Pick<Settings, 'recallMonthsDefault'>): string {
  return last.nextRecall || addMonths(last.date.slice(0, 7), recallMonthsFor(p, s))
}

export function recallState(p: Patient, due: string, hasFuture: boolean): RecallState {
  if (hasFuture) return 'prenotato'
  return p.recallContact?.due === due ? p.recallContact.status : 'da_contattare'
}

function byPatient<T extends { patientId: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const r of rows) {
    const list = map.get(r.patientId)
    if (list) list.push(r)
    else map.set(r.patientId, [r])
  }
  return map
}

export async function buildRecallList(
  store: DataStore,
  date: ISODate,
  opts: { studioId?: string } = {},
): Promise<RecallItem[]> {
  // Una lettura sola per tabella e solo dati in chiaro: decifrare tutto lo storico richiedeva molti secondi.
  const [settings, patients, allVisits, allAppts] = await Promise.all([
    store.settings.get(),
    store.patients.list({ studioId: opts.studioId }),
    store.visits.dates(date),
    store.appointments.slots('0000-00-00', '9999-12-31'),
  ])
  const visitsOf = byPatient(allVisits)
  const apptsOf = byPatient(allAppts)
  // Il "prossimo richiamo" è cifrato: serve solo quello dell'ultima visita di ogni paziente in elenco.
  const lastIds = patients.map((p) => newest(visitsOf.get(p.id) ?? [], date)?.id).filter((x) => x !== undefined)
  const nextRecall = new Map((await store.visits.getMany(lastIds)).map((v) => [v.id, v.nextRecall]))
  const month = date.slice(0, 7)
  const horizon = addDays(date, RECALL_LOOKAHEAD_DAYS).slice(0, 7)
  const items = patients.map((p): RecallItem | undefined => {
    const appts = apptsOf.get(p.id) ?? []
    const last = lastSession((visitsOf.get(p.id) ?? []).map((v) => ({ ...v, nextRecall: nextRecall.get(v.id) })), appts, date)
    if (!last) return undefined
    const due = recallDue(p, last, settings)
    if (due > horizon) return undefined
    const next = appts
      .filter((a) => a.date >= date && a.status === 'previsto')
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0]
    // Già prenotato con un appuntamento dopo l'ultima seduta: non serve richiamarlo.
    const state = recallState(p, due, !!next)
    return {
      patient: p,
      due,
      overdue: due < month,
      lastVisit: last,
      months: recallMonthsFor(p, settings),
      monthsSince: monthsBetween(last.date, date),
      state,
      nextAppointment: next,
      contactedAt: p.recallContact?.due === due ? p.recallContact.at : undefined,
    }
  })
  const rank: Record<RecallState, number> = { da_contattare: 0, contattato: 1, prenotato: 2 }
  return items.filter((x) => x !== undefined).sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      a.due.localeCompare(b.due) ||
      a.patient.lastName.localeCompare(b.patient.lastName, 'it'),
  )
}

/** Il giorno (locale) in cui è stato segnato il contatto. */
export function contactedDay(at: string): ISODate {
  return toISODate(new Date(at))
}

/**
 * Segna (o toglie) lo stato del contatto. Rilegge la scheda adesso: la lista aperta può essere
 * vecchia e salvarla intera cancellerebbe le modifiche arrivate dopo.
 */
export async function setRecallContact(store: DataStore, patientId: string, due: string, status?: RecallContactStatus): Promise<void> {
  const p = await store.patients.get(patientId)
  if (!p) return
  await store.patients.save({ ...p, recallContact: status ? { status, at: nowIso(), due } : undefined })
}

/**
 * Il primo numero scritto nel campo: "333 1234567 / 02 7654321" sono due numeri, non uno solo.
 * I pezzi si uniscono da sinistra finché non fanno un numero intero: "02/12345678" e
 * "(02) 12345678" sono un numero solo, con il suo prefisso.
 */
function firstPhone(phone?: string): string | undefined {
  if (!phone) return undefined
  const digits = (x: string) => x.replace(/\D/g, '').length
  // "+41 (0)79…": lo zero tra parentesi non si compone (in Italia, +39, invece sì).
  const text = phone.replace(/^(\s*(?:\+|00)(?!39)\d{1,3}\s*)\(0\)/, '$1')
  let out = ''
  for (const part of text.split(/[/,;|()\n]|\s[-–]\s|[a-zà-ù]+/i)) {
    out += part.replace(/[^\d+]/g, '')
    if (digits(out) >= (/^(\+|00)/.test(out) ? 10 : 8)) break
  }
  return out || undefined
}

/** Riempie il modello del messaggio. */
export function fillRecallMessage(
  template: string,
  v: { firstName: string; lastName: string; studio?: string; months: number; days?: string },
): string {
  let t = template
  if (v.days) {
    // Modelli personalizzati scritti prima dei giorni proposti: la frase si aggiunge in fondo.
    if (!t.includes('{giorni}')) t = `${t.trimEnd()}\n\nAvrei posto {giorni}: le andrebbe bene?`
  } else {
    // Nessun giorno da proporre: via la frase che li conteneva.
    t = t.replace(/(^|[.!?][ \t]+|\n)[^.!?\n]*\{giorni\}[^.!?\n]*[.!?:]?[ \t]*/g, '$1').replace(/\n{3,}/g, '\n\n').trim()
  }
  return t
    .replaceAll('{nome}', v.firstName)
    .replaceAll('{cognome}', v.lastName)
    .replaceAll('{studio}', v.studio ?? 'studio')
    .replaceAll('{mesi}', String(v.months))
    .replaceAll('{giorni}', v.days ?? '')
}

/**
 * Numero per wa.me: solo cifre con prefisso internazionale.
 * Numeri italiani senza prefisso (cellulari 3xx, fissi 0xx) prendono il 39.
 */
export function whatsappNumber(phone?: string): string | undefined {
  let d = firstPhone(phone)
  if (!d) return undefined
  if (d.startsWith('+')) d = d.slice(1)
  else if (d.startsWith('00')) d = d.slice(2)
  else if (/^[03]\d{5,10}$/.test(d)) d = `39${d}`
  d = d.replace(/\D/g, '')
  // Oltre 15 cifre non è un numero (E.164): probabilmente due numeri attaccati.
  return d.length >= 8 && d.length <= 15 ? d : undefined
}

export function whatsappLink(phone: string | undefined, text: string): string | undefined {
  const n = whatsappNumber(phone)
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : undefined
}

export function telLink(phone?: string): string | undefined {
  const t = firstPhone(phone)
  return t && t.replace(/\D/g, '').length <= 15 ? `tel:${t}` : undefined
}
