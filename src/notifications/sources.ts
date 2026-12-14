import type { AgendaDB } from '../data/dexieStore'
import type { DataStore } from '../data/store'
import { DEFAULT_SETTINGS, type Settings } from '../data/types'
import { addDays, addMinutes } from '../domain/dates'
import { buildGiornale } from '../domain/giornale'
import { buildWeeklyRecap } from '../domain/recap'
import type { NotificationSource, WeekSummary } from './schedule'

/** Fonte completa: app sbloccata, usa il giornale (con nomi degli studi). */
export function unlockedSource(store: DataStore): NotificationSource {
  return {
    settings: () => store.settings.get(),
    saveSettings: (s) => store.settings.save(s),
    async day(date) {
      const g = await buildGiornale(store, date)
      if (!g.count) return null
      return {
        count: g.count,
        firstTime: g.firstTime!,
        endTime: g.endTime!,
        studios: g.studios.length,
        studioNames: g.studios.map((s) => s.studio?.name ?? 'Studio'),
        prepareCount: g.prepareSummary.length,
      }
    },
    async week(weekStart) {
      const r = await buildWeeklyRecap(store, weekStart)
      return { seen: r.current.seen, previousSeen: r.previous.seen, nextWeekPlanned: r.nextWeekPlanned }
    },
  }
}

/**
 * Fonte ridotta per il service worker ad app chiusa (cassaforte bloccata):
 * legge solo le colonne in chiaro (date, orari, stato, numero di studi).
 */
export function lockedSource(db: AgendaDB): NotificationSource {
  type Plain = { date: string; time: string; durationMin: number; studioId: string; status: string }
  const range = async (from: string, to: string) =>
    (await db.appointments.where('date').between(from, to, true, true).toArray()) as unknown as Plain[]
  return {
    async settings() {
      const s = await db.settings.get('app')
      return { ...DEFAULT_SETTINGS, ...s, lastShown: { ...(s?.lastShown ?? {}) } } as Settings
    },
    async saveSettings(s) {
      await db.settings.put(s)
    },
    async day(date) {
      const rows = (await range(date, date)).filter((r) => r.status !== 'annullato')
      if (!rows.length) return null
      const starts = rows.map((r) => r.time).sort()
      const ends = rows.map((r) => addMinutes(r.time, r.durationMin)).sort()
      return { count: rows.length, firstTime: starts[0], endTime: ends.at(-1)!, studios: new Set(rows.map((r) => r.studioId)).size }
    },
    async week(weekStart): Promise<WeekSummary> {
      const rows = await range(addDays(weekStart, -7), addDays(weekStart, 13))
      const inRange = (from: string, to: string, status: string) =>
        rows.filter((r) => r.date >= from && r.date <= to && r.status === status).length
      return {
        seen: inRange(weekStart, addDays(weekStart, 6), 'fatto'),
        previousSeen: inRange(addDays(weekStart, -7), addDays(weekStart, -1), 'fatto'),
        nextWeekPlanned: inRange(addDays(weekStart, 7), addDays(weekStart, 13), 'previsto'),
      }
    },
  }
}
