import type { DataStore } from '../data/store'
import type { ShareRecord } from '../data/types'
import { linkMustClose } from '../domain/informativa'
import { within } from '../sync/within'
import { revokeShareLink } from './link'

type Stores = Pick<DataStore, 'shares' | 'consents' | 'photos'>

/** I link che si possono ancora aprire. */
export function openLinks(shares: ShareRecord[], now = Date.now()): ShareRecord[] {
  return shares.filter((s) => s.linkId && !s.linkRevokedAt && !(s.linkExpiresAt && Date.parse(s.linkExpiresAt) < now))
}

/** Il registro da mostrare: senza gli invii annullati (di un link, solo se sul server è già chiuso). */
export const sentShares = (shares: ShareRecord[]) => shares.filter((s) => s.delivery !== 'annullato' || (s.linkId && !s.linkRevokedAt))

/** Gli id dei link che si possono revocare da una scheda: quelli nel registro di un paziente che c'è. */
export async function knownLinkIds(store: Pick<DataStore, 'shares' | 'patients'>): Promise<Set<string>> {
  const [shares, patients] = await Promise.all([store.shares.list(), store.patients.list({ includeArchived: true })])
  const here = new Set(patients.map((p) => p.id))
  return new Set(shares.flatMap((s) => (s.linkId && !s.linkRevokedAt && here.has(s.patientId) ? [s.linkId] : [])))
}

/** I link ancora aperti che il paziente non permette più (negazione o revoca del consenso). */
export async function linksToClose(store: Stores, patientId?: string): Promise<ShareRecord[]> {
  const open = openLinks(patientId ? await store.shares.byPatient(patientId) : await store.shares.list())
  const out: ShareRecord[] = []
  for (const id of new Set(open.map((s) => s.patientId))) {
    const [consents, photos] = await Promise.all([store.consents.byPatient(id), store.photos.byPatient(id)])
    out.push(...open.filter((s) => s.patientId === id && linkMustClose(s, consents, photos)))
  }
  return out
}

/** Revoca sul server e, solo se il server conferma, lo segna nel registro. false = il link è ancora aperto. */
export async function closeLink(store: Pick<DataStore, 'shares'>, s: ShareRecord): Promise<boolean> {
  if (!(await within(8000, revokeShareLink(s.linkId!).then(() => true, () => false)))) return false
  // Il registro può essere cambiato intanto (scheda cancellata, revoca da un'altra parte): si riparte da com'è adesso.
  const now = (await store.shares.byPatient(s.patientId)).find((x) => x.id === s.id)
  if (now && !now.linkRevokedAt) await store.shares.add({ ...now, linkRevokedAt: new Date().toISOString() })
  return true
}

/**
 * Chiude i link non più permessi. Si decide ogni volta da registro e consensi, senza una coda a parte:
 * quello che non riesce ora (niente rete, accesso scaduto) si ritrova uguale al prossimo giro.
 */
export async function closeRefusedLinks(store: Stores, patientId?: string): Promise<{ closed: number; left: number }> {
  const links = await linksToClose(store, patientId)
  const done = await Promise.all(links.map((s) => closeLink(store, s)))
  const closed = done.filter(Boolean).length
  return { closed, left: links.length - closed }
}

/** Frase da aggiungere al messaggio dopo un consenso negato o revocato. */
export function closedMessage({ closed, left }: { closed: number; left: number }): string {
  const ok = closed === 1 ? ' Il link già mandato non si apre più.' : closed ? ` ${closed} link già mandati non si aprono più.` : ''
  const ko =
    left === 1
      ? ' Attenzione: un link già mandato è ancora aperto. Riprovo da solo quando torna il collegamento al cloud.'
      : left
        ? ` Attenzione: ${left} link già mandati sono ancora aperti. Riprovo da solo quando torna il collegamento al cloud.`
        : ''
  return ok + ko
}
