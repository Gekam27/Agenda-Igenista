import { store } from '../data'
import { disablePush } from '../notifications/push'
import { signedInUser, signOut } from './cloud'
import { syncEngine } from './index'
import { within } from './within'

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
    await within(5000, disablePush().catch(() => undefined))
    await store.settings.save({ ...(await store.settings.get()), pushMorning: false })
  }
  await syncEngine.unlink()
  await signOut()
}

/**
 * Accesso lasciato a metà o rifiutato: resta solo la sessione dell'account a cui questo
 * dispositivo è collegato. Se non è collegato a nessuno non ne resta nessuna. Non lancia.
 */
export async function dropUnlinkedSession(): Promise<void> {
  try {
    const meta = await syncEngine.getMeta()
    if (meta) {
      const user = await within(3000, signedInUser())
      if (!user || user === meta.userId) return
    }
    await signOut()
  } catch {
    // Chi chiude un foglio non deve restare bloccato.
  }
}
