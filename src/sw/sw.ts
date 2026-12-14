/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'
import { AgendaDB } from '../data/dexieStore'
import { lockedSource } from '../notifications/sources'
import { checkAndNotify, type NotificationMessage } from '../notifications/schedule'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> }

// L'app funziona offline: tutti i file dell'app sono in cache.
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

function show(msg: NotificationMessage) {
  return self.registration.showNotification(msg.title, {
    body: msg.body,
    tag: msg.kind,
    icon: './pwa-192.png',
    badge: './pwa-192.png',
    data: { url: msg.url },
  })
}

// Android/Chrome: il browser sveglia il service worker periodicamente.
self.addEventListener('periodicsync', (event: Event) => {
  const e = event as ExtendableEvent & { tag: string }
  if (e.tag !== 'agenda-notifiche') return
  e.waitUntil(checkAndNotify(lockedSource(new AgendaDB('agenda-igienista')), show).then(() => undefined))
})

// Web Push (fase cloud): il server manda { title, body, url, kind }.
self.addEventListener('push', (event) => {
  const data = (event.data?.json() ?? {}) as Partial<NotificationMessage>
  event.waitUntil(
    show({
      kind: data.kind ?? 'morning',
      title: data.title ?? 'Agenda Igienista',
      body: data.body ?? '',
      url: data.url ?? '/',
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data?.url as string | undefined) ?? '/'
  const target = new URL(`./#${url}`, self.registration.scope).href
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const c of all) {
        if ('focus' in c) {
          await (c as WindowClient).navigate(target)
          return (c as WindowClient).focus()
        }
      }
      return self.clients.openWindow(target)
    })(),
  )
})
