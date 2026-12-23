import type { DataStore } from '../data/store'
import type { Appointment, ISODate, Patient, RecallContactStatus, Settings, Visit } from '../data/types'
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
  nextAppointment?: Appointment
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

/**
 * L'ultima seduta fino a `date`. Un appuntamento "fatto" più recente dell'ultima visita vale come
 * seduta: il "prossimo richiamo" scritto in una visita precedente non è più attuale.
 * Le visite con data futura (scritte male) non contano.
 */
export function lastSession(visits: Visit[], appts: Appointment[], date: ISODate): LastSession | undefined {
  const newest = <T extends { date: ISODate }>(xs: T[]) =>
    xs.reduce<T | undefined>((best, x) => (x.date <= date && (!best || x.date > best.date) ? x : best), undefined)
  const visit = newest(visits)
  const written = new Set(visits.map((v) => v.appointmentId).filter(Boolean))
  const appt = newest(appts.filter((a) => a.status === 'fatto' && !written.has(a.id)))
  if (!appt || (visit && visit.date >= appt.date)) return visit
  return { date: appt.date, treatmentTypeId: appt.treatmentTypeId, studioId: appt.studioId }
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

export async function buildRecallList(
  store: DataStore,
  date: ISODate,
  opts: { studioId?: string } = {},
): Promise<RecallItem[]> {
  const [settings, patients] = await Promise.all([
    store.settings.get(),
    store.patients.list({ studioId: opts.studioId }),
  ])
  const month = date.slice(0, 7)
  const horizon = addDays(date, RECALL_LOOKAHEAD_DAYS).slice(0, 7)
  const out: RecallItem[] = []
  for (const p of patients) {
    const appts = await store.appointments.byPatient(p.id)
    const last = lastSession(await store.visits.byPatient(p.id), appts, date)
    if (!last) continue
    const due = recallDue(p, last, settings)
    if (due > horizon) continue
    const next = appts
      .filter((a) => a.date >= date && a.status === 'previsto')
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0]
    // Già prenotato con un appuntamento dopo l'ultima seduta: non serve richiamarlo.
    const state = recallState(p, due, !!next)
    out.push({
      patient: p,
      due,
      overdue: due < month,
      lastVisit: last,
      months: recallMonthsFor(p, settings),
      monthsSince: monthsBetween(last.date, date),
      state,
      nextAppointment: next,
      contactedAt: p.recallContact?.due === due ? p.recallContact.at : undefined,
    })
  }
  const rank: Record<RecallState, number> = { da_contattare: 0, contattato: 1, prenotato: 2 }
  return out.sort(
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
 * "02/1234567" resta un numero (una parte da sola è troppo corta).
 */
function firstPhone(phone?: string): string | undefined {
  if (!phone) return undefined
  const digits = (s: string) => s.replace(/\D/g, '').length
  const first = phone.split(/[/,;|()\n]|[a-zà-ù]+/i).find((x) => digits(x) >= 8)
  return first ?? phone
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
  if (!phone) return undefined
  let d = firstPhone(phone)!.trim().replace(/[^\d+]/g, '')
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
  const t = firstPhone(phone)?.replace(/[^\d+]/g, '')
  return t && t.replace(/\D/g, '').length <= 15 ? `tel:${t}` : undefined
}
