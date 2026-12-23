import { store, vault } from '../data'
import { onSyncStatus } from '../sync'
import { closeRefusedLinks } from './consentLinks'

let started = false
let running = false
/**
 * Dopo ogni sincronizzazione, anche se una parte non è riuscita (quindi anche appena torna la rete) chiude i link che il paziente
 * non permette più: quelli rimasti aperti offline e quelli revocati da un altro dispositivo.
 */
export function startConsentGuard(): void {
  if (started) return
  started = true
  onSyncStatus((s) => {
    if ((s.state !== 'idle' && s.state !== 'error') || running || !vault.unlocked) return
    running = true
    void closeRefusedLinks(store)
      .catch(() => undefined) // cassaforte bloccata nel mezzo: si riprova al giro dopo
      .finally(() => {
        running = false
      })
  })
}
