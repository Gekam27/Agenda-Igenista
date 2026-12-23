import type { DataStore } from '../data/store'
import { revokeShareLink } from './link'

/**
 * Cancella un paziente revocando prima i link della sua scheda ancora attivi: con lui sparisce
 * anche il registro delle condivisioni, e dopo non ci sarebbe più modo di revocarli.
 * Se qualche link non si riesce a revocare (senza rete, accesso scaduto) decide l'utente.
 * Ritorna false se ha rinunciato: niente è stato cancellato.
 */
export async function deletePatient(
  store: Pick<DataStore, 'shares' | 'patients'>,
  id: string,
  ask: (message: string) => boolean,
): Promise<boolean> {
  const now = Date.now()
  const active = (await store.shares.byPatient(id)).filter(
    (s) => s.linkId && !s.linkRevokedAt && !(s.linkExpiresAt && Date.parse(s.linkExpiresAt) < now),
  )
  const results = await Promise.allSettled(active.map((s) => revokeShareLink(s.linkId!)))
  const left = active.filter((_, i) => results[i].status === 'rejected')
  if (left.length) {
    const until = left.map((s) => s.linkExpiresAt ?? '').sort().pop()
    const when = until ? ` fino al ${new Date(until).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}` : ''
    const what = left.length === 1 ? 'Un link di questa scheda è ancora attivo' : `${left.length} link di questa scheda sono ancora attivi`
    if (!ask(`${what}${when} e non riesco a revocarlo adesso (serve la rete e l'accesso al cloud). Se cancelli la scheda non potrai più farlo. Cancellare lo stesso?`)) return false
  }
  await store.patients.remove(id)
  return true
}
