import type { DataStore } from '../data/store'
import type { ShareRecord } from '../data/types'
import { revokeShareLink } from './link'

/** I link della scheda che si possono ancora aprire. */
export function openLinks(shares: ShareRecord[], now = Date.now()): ShareRecord[] {
  return shares.filter((s) => s.linkId && !s.linkRevokedAt && (!s.linkExpiresAt || Date.parse(s.linkExpiresAt) > now))
}

/**
 * Cancella la scheda e prima revoca i suoi link ancora attivi: il registro sparisce con il paziente, quindi dopo
 * non si potrebbero più revocare e la scheda resterebbe leggibile fino alla scadenza.
 * Se la revoca non riesce (offline, cloud scollegato) decide l'utente con `confirmAnyway`. false = annullato.
 */
export async function removePatientAndLinks(
  store: Pick<DataStore, 'patients' | 'shares'>,
  patientId: string,
  confirmAnyway: (message: string) => boolean,
  revoke: (linkId: string) => Promise<void> = revokeShareLink,
): Promise<boolean> {
  const links = openLinks(await store.shares.byPatient(patientId))
  const results = await Promise.allSettled(links.map((s) => revoke(s.linkId!)))
  const left = results.filter((r) => r.status === 'rejected').length
  if (
    left &&
    !confirmAnyway(
      `${left === 1 ? 'Un link a questa scheda è ancora attivo' : `${left} link a questa scheda sono ancora attivi`} e adesso non si può revocare (serve la connessione al cloud). Se cancelli ora, chi ha il link può aprire la scheda fino alla scadenza. Cancellare lo stesso?`,
    )
  )
    return false
  await store.patients.remove(patientId)
  return true
}
