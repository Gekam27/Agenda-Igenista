import type { DataStore } from '../data/store'
import { within } from '../sync/within'
import { revokeShareLink } from './link'

/**
 * Cancella un paziente revocando prima i link della sua scheda ancora attivi: con lui sparisce
 * anche il registro delle condivisioni, e dopo restano solo tra i link senza scheda (vedi pages/OpenLinks).
 * Se qualche link non si riesce a revocare (senza rete, accesso scaduto) decide l'utente.
 * Ritorna false se ha rinunciato: niente è stato cancellato, e il registro segna i link già revocati.
 */
export async function deletePatient(
  store: Pick<DataStore, 'shares' | 'patients'>,
  id: string,
  ask: (message: string) => boolean,
  /** Come si cancella: da "Da rivedere" si risolve il conflitto, che cancella anche il paziente. */
  remove: () => Promise<void> = () => store.patients.remove(id),
): Promise<boolean> {
  const now = Date.now()
  const active = (await store.shares.byPatient(id)).filter(
    (s) => s.linkId && !s.linkRevokedAt && !(s.linkExpiresAt && Date.parse(s.linkExpiresAt) < now),
  )
  const revoked = await Promise.all(
    active.map((s) => within(8000, revokeShareLink(s.linkId!).then(() => true, () => false))),
  )
  const left = active.filter((_, i) => !revoked[i])
  // Il paziente resta: il registro deve dire che questi link sono già chiusi.
  const noteRevoked = async () => {
    const linkRevokedAt = new Date().toISOString()
    for (const s of active.filter((_, i) => revoked[i])) await store.shares.add({ ...s, linkRevokedAt })
  }
  if (left.length) {
    const until = left.map((s) => s.linkExpiresAt ?? '').sort().pop()
    const when = until ? ` fino al ${new Date(until).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}` : ''
    const what = left.length === 1 ? 'Un link di questa scheda è ancora attivo' : `${left.length} link di questa scheda sono ancora attivi`
    if (!ask(`${what}${when} e non riesco a revocarlo adesso (serve la rete e l'accesso al cloud). Dopo la cancellazione lo ritrovi, senza il nome, in «Privacy e GDPR». Cancellare lo stesso?`)) {
      await noteRevoked()
      return false
    }
  }
  try {
    await remove()
  } catch (e) {
    await noteRevoked().catch(() => undefined)
    throw e
  }
  return true
}
