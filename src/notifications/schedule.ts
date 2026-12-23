import type { NotificationKind, Settings } from '../data/types'
import { addDays, displayTime, nowHHmm, startOfWeek, toISODate, weekdayOf } from '../domain/dates'

export interface NotificationMessage {
  kind: NotificationKind
  title: string
  body: string
  /** Percorso dell'app da aprire al tocco (hash router). */
  url: string
}

/** Riassunto di una giornata per la notifica. Mai nomi di pazienti. */
export interface DaySummary {
  count: number
  firstTime: string
  endTime: string
  /** Es. "Studio 1": disponibile solo ad app sbloccata (il nome è cifrato). */
  studioNames?: string[]
  /** Numero di studi (sempre disponibile). */
  studios: number
  /** Cose da preparare: disponibile solo ad app sbloccata. */
  prepareCount?: number
}

export interface WeekSummary {
  seen: number
  previousSeen: number
  nextWeekPlanned: number
}

/** Da dove la notifica legge i dati: app sbloccata (completo) o service worker (solo dati in chiaro). */
export interface NotificationSource {
  settings(): Promise<Settings>
  saveSettings(s: Settings): Promise<void>
  day(date: string): Promise<DaySummary | null>
  week(weekStart: string): Promise<WeekSummary>
}

/** Oltre quest'ora la notifica del mattino non ha più senso e si salta. */
const MORNING_CUTOFF = '12:00'

/** Quali notifiche sono dovute adesso e non ancora mostrate oggi. Funzione pura. */
export function dueNotifications(now: Date, s: Settings): NotificationKind[] {
  const day = toISODate(now)
  const t = nowHHmm(now)
  const due: NotificationKind[] = []
  if (s.morningEnabled && t >= s.morningTime && t < MORNING_CUTOFF && s.lastShown.morning !== day) due.push('morning')
  if (s.eveningEnabled && t >= s.eveningTime && s.lastShown.evening !== day) due.push('evening')
  if (s.weeklyEnabled && weekdayOf(day) === 0 && t >= s.weeklyTime && s.lastShown.weekly !== day) due.push('weekly')
  return due
}

function dayLine(d: DaySummary): string {
  const who = `${d.count} ${d.count === 1 ? 'paziente' : 'pazienti'}`
  const where = d.studioNames?.length
    ? d.studioNames.join(' e ')
    : d.studios > 1
      ? `${d.studios} studi`
      : ''
  return `${where ? `${where} · ` : ''}${who} dalle ${displayTime(d.firstTime)} alle ${displayTime(d.endTime)}`
}

/**
 * Testo delle notifiche. Per privacy NON contiene nomi di pazienti né dati
 * clinici: la schermata di blocco del telefono può essere vista da altri.
 */
export function morningMessage(d: DaySummary | null): NotificationMessage | null {
  if (!d?.count) return null
  const prep = d.prepareCount ?? 0
  return {
    kind: 'morning',
    title: 'Buongiorno! Ecco la tua giornata',
    body: `${dayLine(d)}.${prep ? ` ${prep} ${prep === 1 ? 'cosa' : 'cose'} da preparare.` : ''}`,
    url: '/',
  }
}

export function eveningMessage(date: string, d: DaySummary | null): NotificationMessage | null {
  if (!d?.count) return null
  return {
    kind: 'evening',
    title: 'Il giornale di domani',
    body: `${dayLine(d)}. Apri per vedere cosa preparare.`,
    url: `/giorno/${date}`,
  }
}

export function weeklyMessage(w: WeekSummary): NotificationMessage {
  const diff = w.seen - w.previousSeen
  const diffTxt = diff === 0 ? 'come la settimana prima' : `${diff > 0 ? '+' : ''}${diff} rispetto alla settimana prima`
  return {
    kind: 'weekly',
    title: 'La tua settimana',
    body: `${w.seen} ${w.seen === 1 ? 'seduta' : 'sedute'} (${diffTxt}). La prossima settimana: ${w.nextWeekPlanned} appuntamenti.`,
    url: '/recap',
  }
}

export async function buildMessage(
  src: NotificationSource,
  kind: NotificationKind,
  now: Date,
): Promise<NotificationMessage | null> {
  const day = toISODate(now)
  if (kind === 'morning') return morningMessage(await src.day(day))
  if (kind === 'evening') {
    const tomorrow = addDays(day, 1)
    return eveningMessage(tomorrow, await src.day(tomorrow))
  }
  return weeklyMessage(await src.week(startOfWeek(day)))
}

export type ShowFn = (msg: NotificationMessage) => Promise<void>

/**
 * Controlla le notifiche dovute, le mostra e segna la data per non ripeterle.
 * Usata sia dall'app aperta sia dal service worker (sincronizzazione periodica).
 */
export async function checkAndNotify(src: NotificationSource, show: ShowFn, now = new Date()) {
  const settings = await src.settings()
  const due = dueNotifications(now, settings)
  if (!due.length) return []
  const day = toISODate(now)
  const shown: NotificationMessage[] = []
  for (const kind of due) {
    const msg = await buildMessage(src, kind, now)
    if (msg) {
      await show(msg)
      shown.push(msg)
    }
    // Una alla volta e sulle impostazioni di adesso: se la prossima fallisce questa non si ripete,
    // e non si riscrivono scelte cambiate mentre si preparava il testo.
    const current = await src.settings()
    await src.saveSettings({ ...current, lastShown: { ...current.lastShown, [kind]: day } })
  }
  return shown
}
