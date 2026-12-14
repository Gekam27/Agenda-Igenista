import { store, vault } from '../data'
import { buildMessage, checkAndNotify, type NotificationMessage } from './schedule'
import { lockedSource, unlockedSource } from './sources'

/**
 * Notifiche nella versione 1 (senza server):
 * 1. App aperta o riaperta: controlla ogni minuto e al ritorno in primo piano.
 * 2. Android/Chrome con app installata: "Periodic Background Sync" sveglia il
 *    service worker circa una volta ogni ora anche ad app chiusa.
 * 3. iPhone ad app chiusa: serve il Web Push da un server (fase cloud). Il
 *    service worker gestisce già l'evento `push` con lo stesso formato.
 */

export type PermissionState = 'granted' | 'denied' | 'default' | 'unsupported'

export function notificationPermission(): PermissionState {
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission
}

export async function requestPermission(): Promise<PermissionState> {
  if (typeof Notification === 'undefined') return 'unsupported'
  const res = await Notification.requestPermission()
  if (res === 'granted') await registerPeriodicSync()
  return res
}

async function show(msg: NotificationMessage) {
  if (notificationPermission() !== 'granted') return
  const reg = await navigator.serviceWorker?.getRegistration()
  const options: NotificationOptions = {
    body: msg.body,
    tag: msg.kind,
    icon: './pwa-192.png',
    badge: './pwa-192.png',
    data: { url: msg.url },
  }
  if (reg) await reg.showNotification(msg.title, options)
  else new Notification(msg.title, options)
}

interface PeriodicSyncManager {
  register(tag: string, opts: { minInterval: number }): Promise<void>
}

export async function registerPeriodicSync(): Promise<boolean> {
  try {
    const reg = await navigator.serviceWorker?.ready
    const ps = (reg as ServiceWorkerRegistration & { periodicSync?: PeriodicSyncManager })?.periodicSync
    if (!ps) return false
    const status = await navigator.permissions.query({
      name: 'periodic-background-sync' as PermissionName,
    })
    if (status.state !== 'granted') return false
    await ps.register('agenda-notifiche', { minInterval: 60 * 60 * 1000 })
    return true
  } catch {
    return false
  }
}

export function supportsBackgroundNotifications(): boolean {
  return typeof ServiceWorkerRegistration !== 'undefined' && 'periodicSync' in ServiceWorkerRegistration.prototype
}

let started = false
export function startNotificationLoop() {
  if (started) return
  started = true
  const tick = () => {
    const src = vault.unlocked ? unlockedSource(store) : lockedSource(store.db)
    checkAndNotify(src, show).catch((e) => console.warn('Notifiche:', e))
  }
  tick()
  setInterval(tick, 60_000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tick()
  })
  if (notificationPermission() === 'granted') registerPeriodicSync()
}

/** Mostra subito la notifica del mattino di oggi (per provarla dalle impostazioni). */
export async function testNotification(): Promise<boolean> {
  const src = vault.unlocked ? unlockedSource(store) : lockedSource(store.db)
  const msg =
    (await buildMessage(src, 'morning', new Date())) ?? {
      kind: 'morning' as const,
      title: 'Agenda Igienista',
      body: 'Le notifiche funzionano. Oggi non hai appuntamenti.',
      url: '/',
    }
  if (notificationPermission() !== 'granted') return false
  await show(msg)
  return true
}
