import { store } from '../data'
import { disablePush } from '../notifications/push'
import { signOut } from './cloud'
import { syncEngine } from './index'

/**
 * Stacca questo dispositivo dall'account: niente più notifiche del mattino per quell'account,
 * niente collegamento, niente sessione salvata. Prima la notifica: per toglierla dal server
 * serve la sessione. Senza rete si va avanti lo stesso (l'iscrizione si toglie dal telefono e
 * il server la scarta al primo invio).
 */
export async function leaveAccount(): Promise<void> {
  const s = await store.settings.get()
  if (s.pushMorning) {
    // Il service worker può non essere pronto: non si resta ad aspettarlo.
    await Promise.race([disablePush().catch(() => undefined), new Promise((r) => setTimeout(r, 5000))])
    await store.settings.save({ ...(await store.settings.get()), pushMorning: false })
  }
  await syncEngine.unlink()
  await signOut()
}
