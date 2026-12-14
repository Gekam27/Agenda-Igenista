/**
 * Link cifrato con scadenza per la scheda paziente.
 *
 * Il PDF si cifra sul telefono con una chiave AES-256 casuale, una per link.
 * La chiave sta solo dopo "#" nell'indirizzo (i browser non la mandano mai al
 * server): Supabase conserva testo cifrato, scadenza e numero di aperture.
 * Revocare = il server non lo consegna più (e cancella il testo cifrato).
 */
import { aad, decryptJson, encryptJson, fromB64Url, importRawKey, randomBytes, toB64Url } from '../data/crypto/crypto'
import { newId } from '../data/util'
import { client, currentSession } from '../sync/cloud'

export const LINK_DAYS = 7
export const LINK_ROUTE = '/scheda-condivisa'

export interface SharedCard {
  v: 1
  title: string
  fileName: string
  createdAt: string
  expiresAt: string
  /** PDF in base64url. */
  pdf: string
}

const linkAad = (id: string) => aad('share', id)

export function shareUrl(id: string, key: string, base = `${location.origin}${location.pathname}`): string {
  return `${base}#${LINK_ROUTE}/${id}/${key}`
}

/** Cifra la scheda con una chiave nuova. Ritorna testo cifrato e chiave (base64url). */
export async function sealCard(id: string, card: SharedCard): Promise<{ ciphertext: string; key: string }> {
  const raw = randomBytes(32)
  const ciphertext = await encryptJson(await importRawKey(raw), card, linkAad(id))
  const key = toB64Url(raw)
  raw.fill(0)
  return { ciphertext, key }
}

export async function openCard(id: string, key: string, ciphertext: string): Promise<SharedCard> {
  try {
    const raw = fromB64Url(key)
    if (raw.length !== 32) throw new Error()
    return await decryptJson<SharedCard>(await importRawKey(raw), ciphertext, linkAad(id))
  } catch {
    throw new Error('Il link è incompleto o sbagliato: chiedi di rimandarlo.')
  }
}

/** Cifra il PDF e ottiene il link. Serve l'accesso al cloud (sincronizzazione attiva). */
export async function createShareLink(
  pdf: Uint8Array<ArrayBuffer>,
  opts: { title: string; fileName: string; days?: number },
): Promise<{ id: string; url: string; expiresAt: string }> {
  const session = await currentSession()
  if (!session) throw new Error('Per i link serve l’accesso al cloud: attiva la sincronizzazione nelle impostazioni.')
  const id = newId()
  const createdAt = new Date().toISOString()
  const expiresAt = new Date(Date.now() + (opts.days ?? LINK_DAYS) * 86_400_000).toISOString()
  const { ciphertext, key } = await sealCard(id, { v: 1, title: opts.title, fileName: opts.fileName, createdAt, expiresAt, pdf: toB64Url(pdf) })
  const sb = await client()
  const { error } = await sb.from('shared_cards').insert({ id, owner_id: session.userId, expires_at: expiresAt, ciphertext })
  if (error) throw new Error(/too long|check|payload/i.test(error.message) ? 'Scheda troppo grande per un link: togli qualche foto.' : error.message)
  return { id, url: shareUrl(id, key), expiresAt }
}

export async function revokeShareLink(id: string): Promise<void> {
  const sb = await client()
  const { error } = await sb.from('shared_cards').update({ revoked: true, ciphertext: '' }).eq('id', id)
  if (error) throw new Error(error.message)
}

export interface LinkStat {
  opened: number
  lastOpenedAt?: string
  revoked: boolean
  expiresAt: string
}

/** Aperture e stato dei link (per il registro delle condivisioni). */
export async function linkStats(ids: string[]): Promise<Record<string, LinkStat>> {
  if (!ids.length || !(await currentSession())) return {}
  const sb = await client()
  const { data } = await sb.from('shared_cards').select('id, opened_count, last_opened_at, revoked, expires_at').in('id', ids)
  return Object.fromEntries(
    (data ?? []).map((r) => [
      r.id,
      { opened: r.opened_count, lastOpenedAt: r.last_opened_at ?? undefined, revoked: r.revoked, expiresAt: r.expires_at },
    ]),
  )
}

/** Lato destinatario: scarica e decifra. undefined = scaduto, revocato o inesistente. */
export async function fetchSharedCard(id: string, key: string): Promise<SharedCard | undefined> {
  const sb = await client()
  const { data, error } = await sb.rpc('open_shared_card', { p_id: id })
  if (error) throw new Error('Non riesco a raggiungere il server. Riprova tra poco.')
  if (!data) return undefined
  return openCard(id, key, data as string)
}
