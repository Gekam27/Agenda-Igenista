/**
 * Notifica del mattino ad app chiusa (Web Push dal cloud).
 *
 * Su iPhone una web app non può svegliarsi da sola: la notifica deve arrivare
 * da un server. Il telefono registra presso Supabase solo il proprio indirizzo
 * push, l'ora scelta, il fuso orario e i giorni in cui lavora; il server manda
 * ogni mattina lo stesso testo generico ("Il giornale di oggi è pronto").
 * Il giornale vero si costruisce sul telefono quando apri l'app.
 *
 * Serve la sincronizzazione attiva (accesso con secondo fattore) e, su iPhone,
 * l'app aggiunta alla schermata Home (iOS 16.4 o successivo).
 */
import type { DataStore } from '../data/store'
import type { HHmm, Studio } from '../data/types'
import { client, cloudConfigured, currentSession } from '../sync/cloud'

export const VAPID_PUBLIC_KEY: string = import.meta.env.VITE_VAPID_PUBLIC_KEY ?? ''

export type PushAvailability = 'ok' | 'not-configured' | 'unsupported' | 'install-first'

/** Riga salvata sul server (tabella push_subscriptions). */
export interface PushRow {
  endpoint: string
  p256dh: string
  auth: string
  morning_time: HHmm
  time_zone: string
  weekdays: number[]
  enabled: boolean
}

/** Chiave VAPID "base64url" → byte, come la vuole pushManager.subscribe. */
export function base64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Giorni in cui arriva: quelli fissi degli studi; se non ce ne sono, da lunedì a sabato. */
export function pushWeekdays(studios: Pick<Studio, 'weekdays' | 'archived'>[]): number[] {
  const days = new Set(studios.filter((s) => !s.archived).flatMap((s) => s.weekdays))
  return days.size ? [...days].sort((a, b) => a - b) : [1, 2, 3, 4, 5, 6]
}

export function pushRow(
  sub: { endpoint?: string; keys?: Record<string, string> },
  morningTime: HHmm,
  weekdays: number[],
  timeZone: string,
): PushRow {
  if (!sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error('Iscrizione alle notifiche non valida.')
  return {
    endpoint: sub.endpoint,
    p256dh: sub.keys.p256dh,
    auth: sub.keys.auth,
    morning_time: morningTime,
    time_zone: timeZone || 'Europe/Rome',
    weekdays,
    enabled: true,
  }
}

export function pushAvailability(): PushAvailability {
  if (!cloudConfigured() || !VAPID_PUBLIC_KEY) return 'not-configured'
  const isIOS = /iPhone|iPad/.test(navigator.userAgent)
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone
  if (isIOS && !standalone) return 'install-first'
  if (!('serviceWorker' in navigator) || typeof PushManager === 'undefined' || typeof Notification === 'undefined') return 'unsupported'
  return 'ok'
}

async function subscription(create: boolean): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready
  const existing = await reg.pushManager.getSubscription()
  if (existing || !create) return existing
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(VAPID_PUBLIC_KEY) })
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Attiva (o aggiorna) la notifica del mattino ad app chiusa su questo telefono. */
export async function enablePush(morningTime: HHmm, weekdays: number[]): Promise<void> {
  if (!(await currentSession())) throw new Error('Attiva prima la sincronizzazione (Più telefoni) e accedi al cloud.')
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') {
    throw new Error('Permesso per le notifiche non concesso.')
  }
  const sub = await subscription(true)
  if (!sub) throw new Error('Il telefono non ha dato un indirizzo per le notifiche.')
  const sb = await client()
  const { error } = await sb
    .from('push_subscriptions')
    .upsert(pushRow(sub.toJSON(), morningTime, weekdays, timeZone()), { onConflict: 'endpoint' })
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'Nessuna connessione con il cloud.' : error.message)
}

/** Toglie la notifica dal server e l'iscrizione dal telefono. */
export async function disablePush(): Promise<void> {
  const sub = await subscription(false).catch(() => null)
  if (!sub) return
  // Senza rete l'iscrizione si toglie comunque dal telefono.
  if (await currentSession().catch(() => null)) {
    const sb = await client()
    await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  }
  await sub.unsubscribe()
}

/**
 * All'avvio e quando cambiano ora o studi: riallinea ora, fuso e giorni.
 * Silenziosa: se manca la rete o l'accesso riprova la volta dopo.
 */
export async function refreshPush(morningTime: HHmm, weekdays: number[]): Promise<void> {
  try {
    if (pushAvailability() !== 'ok' || Notification.permission !== 'granted') return
    if (!(await subscription(false))) return
    await enablePush(morningTime, weekdays)
  } catch (e) {
    console.warn('Notifica del mattino:', e)
  }
}

/** Riallinea dai dati dell'app (ora del mattino e giorni degli studi), se è attiva. */
export async function refreshMorningPush(store: DataStore): Promise<void> {
  const s = await store.settings.get()
  if (!s.pushMorning || !s.morningEnabled) return
  await refreshPush(s.morningTime, pushWeekdays(await store.studios.list()))
}
