/**
 * Link cifrato con scadenza per la scheda paziente.
 *
 * Il PDF si cifra sul telefono con una chiave AES-256 casuale, una per link.
 * La chiave sta solo dopo "#" nell'indirizzo (i browser non la mandano mai al
 * server): Supabase conserva testo cifrato, scadenza e numero di aperture.
 * Revocare = il server non lo consegna più (e cancella il testo cifrato).
 *
 * Limiti (migrazione 0004): il link si apre al massimo `maxOpens` volte
 * (predefinito 5). Con il PIN facoltativo, da dire a voce, la chiave di
 * cifratura dipende anche dal PIN e il server consegna il testo cifrato solo a
 * chi manda la prova del PIN giusto: dopo 5 errori il link si revoca da solo.
 * La prova del PIN deriva dalla chiave del "#", quindi il server non può
 * risalire al PIN provando tutte le combinazioni.
 */
import { aad, decryptJson, encryptJson, fromB64Url, importRawKey, randomBytes, toB64Url } from '../data/crypto/crypto'
import { newId } from '../data/util'
import { client, currentSession } from '../sync/cloud'

export const LINK_DAYS = 7
export const LINK_MAX_OPENS = 5
export const LINK_OPEN_CHOICES = [1, 3, 5, 10] as const
export const PIN_LENGTH = 6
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

/** PIN casuale di 6 cifre (non scelto a mano: niente date di nascita o 123456). */
export function newPin(): string {
  const n = new Uint32Array(1)
  let v: number
  do v = globalThis.crypto.getRandomValues(n)[0]
  while (v >= 4_294_000_000) // scarta la coda per non favorire alcune cifre
  return String(v % 10 ** PIN_LENGTH).padStart(PIN_LENGTH, '0')
}

export const normalizePin = (pin: string) => pin.replace(/\D/g, '')

async function hkdf(raw: Uint8Array<ArrayBuffer>, id: string, info: string): Promise<Uint8Array<ArrayBuffer>> {
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(id), info: new TextEncoder().encode(info) },
    base,
    256,
  )
  return new Uint8Array(bits)
}

/** Chiave AES del link: la chiave del "#" da sola, oppure legata anche al PIN. */
async function cardKey(raw: Uint8Array<ArrayBuffer>, id: string, pin?: string): Promise<CryptoKey> {
  if (!pin) return importRawKey(raw)
  return importRawKey(await hkdf(raw, id, `agenda-igienista link pin v1:${normalizePin(pin)}`))
}

/** Prova del PIN da mandare al server: senza la chiave del "#" non si può ricavare il PIN. */
export async function pinProof(id: string, key: string, pin: string): Promise<string> {
  return toB64Url(await hkdf(fromB64Url(key), id, `agenda-igienista link pin check v1:${normalizePin(pin)}`))
}

/** Cifra la scheda con una chiave nuova. Ritorna testo cifrato e chiave (base64url). */
export async function sealCard(id: string, card: SharedCard, pin?: string): Promise<{ ciphertext: string; key: string; pinCheck?: string }> {
  const raw = randomBytes(32)
  const ciphertext = await encryptJson(await cardKey(raw, id, pin), card, linkAad(id))
  const key = toB64Url(raw)
  raw.fill(0)
  return { ciphertext, key, pinCheck: pin ? await pinProof(id, key, pin) : undefined }
}

export async function openCard(id: string, key: string, ciphertext: string, pin?: string): Promise<SharedCard> {
  try {
    const raw = fromB64Url(key)
    if (raw.length !== 32) throw new Error()
    return await decryptJson<SharedCard>(await cardKey(raw, id, pin), ciphertext, linkAad(id))
  } catch {
    throw new Error('Il link è incompleto o sbagliato: chiedi di rimandarlo.')
  }
}

/** Cifra il PDF e ottiene il link. Serve l'accesso al cloud (sincronizzazione attiva). */
export async function createShareLink(
  pdf: Uint8Array<ArrayBuffer>,
  opts: { title: string; fileName: string; days?: number; maxOpens?: number; pin?: string },
): Promise<{ id: string; url: string; expiresAt: string; maxOpens: number }> {
  const session = await currentSession()
  if (!session) throw new Error('Per i link serve l’accesso al cloud: attiva la sincronizzazione nelle impostazioni.')
  const id = newId()
  const createdAt = new Date().toISOString()
  const expiresAt = new Date(Date.now() + (opts.days ?? LINK_DAYS) * 86_400_000).toISOString()
  const maxOpens = opts.maxOpens ?? LINK_MAX_OPENS
  const pin = opts.pin ? normalizePin(opts.pin) : undefined
  const { ciphertext, key, pinCheck } = await sealCard(
    id,
    { v: 1, title: opts.title, fileName: opts.fileName, createdAt, expiresAt, pdf: toB64Url(pdf) },
    pin,
  )
  const sb = await client()
  const { error } = await sb
    .from('shared_cards')
    .insert({ id, owner_id: session.userId, expires_at: expiresAt, ciphertext, max_opens: maxOpens, pin_check: pinCheck ?? null })
  if (error) throw new Error(/too long|payload/i.test(error.message) ? 'Scheda troppo grande per un link: togli qualche foto.' : error.message)
  return { id, url: shareUrl(id, key), expiresAt, maxOpens }
}

/**
 * Revoca un link. Le regole del database non danno errore se la riga non è accessibile (sessione
 * senza secondo fattore, link di un altro account): toccano zero righe. Per questo si chiede al
 * server quali righe ha toccato: "revocato" si dice solo se è vero.
 */
export async function revokeShareLink(id: string): Promise<void> {
  if (!(await currentSession())) throw new Error('Accedi di nuovo al cloud (Impostazioni) per revocare il link: per ora è ancora attivo.')
  const sb = await client()
  const { data, error } = await sb.from('shared_cards').update({ revoked: true, ciphertext: '' }).eq('id', id).select('id')
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'Nessuna connessione: il link è ancora attivo, riprova.' : error.message)
  if (!data?.length) throw new Error("Link non trovato nell'account collegato: se l'hai creato con un altro account, revocalo da lì.")
}

export interface LinkStat {
  opened: number
  maxOpens: number
  lastOpenedAt?: string
  revoked: boolean
  expiresAt: string
}

/** Aperture e stato dei link (per il registro delle condivisioni). */
export async function linkStats(ids: string[]): Promise<Record<string, LinkStat>> {
  if (!ids.length || !(await currentSession().catch(() => null))) return {}
  const sb = await client()
  const { data } = await sb.from('shared_cards').select('id, opened_count, max_opens, last_opened_at, revoked, expires_at').in('id', ids)
  return Object.fromEntries(
    (data ?? []).map((r) => [
      r.id,
      { opened: r.opened_count, maxOpens: r.max_opens, lastOpenedAt: r.last_opened_at ?? undefined, revoked: r.revoked, expiresAt: r.expires_at },
    ]),
  )
}

export interface ActiveLink {
  id: string
  createdAt: string
  expiresAt: string
  opened: number
  maxOpens: number
}

/**
 * I link di questo account che si possono ancora aprire, secondo il server: anche quelli spariti dal registro
 * (ripristino di un backup, paziente cancellato senza rete). null = senza accesso al cloud non si può sapere.
 */
export async function activeLinks(): Promise<ActiveLink[] | null> {
  if (!(await currentSession())) return null
  const sb = await client()
  const { data, error } = await sb
    .from('shared_cards')
    .select('id, created_at, expires_at, opened_count, max_opens')
    .eq('revoked', false)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
  if (error) throw new Error('Non riesco a controllare i link ancora aperti: serve la rete.')
  return (data ?? [])
    .filter((r) => r.opened_count < r.max_opens)
    .map((r) => ({ id: r.id, createdAt: r.created_at, expiresAt: r.expires_at, opened: r.opened_count, maxOpens: r.max_opens }))
}

export type OpenResult =
  | { status: 'ok'; card: SharedCard; left: number }
  /** Serve il PIN (wrong = il PIN mandato era sbagliato; left = tentativi rimasti). */
  | { status: 'pin'; wrong: boolean; left: number }
  /** Scaduto, revocato, inesistente o aperture finite. */
  | { status: 'gone' | 'used' }

type RpcAnswer = { status: 'ok'; ciphertext: string; left: number } | { status: 'pin' | 'pin_wrong'; left: number } | { status: 'gone' | 'used' }

/** Lato destinatario: scarica e decifra. Ogni apertura riuscita consuma una delle aperture. */
export async function fetchSharedCard(id: string, key: string, pin?: string): Promise<OpenResult> {
  const proof = pin ? await pinProof(id, key, pin) : null
  const sb = await client()
  const { data, error } = await sb.rpc('open_shared_card', { p_id: id, p_pin_check: proof })
  if (error) throw new Error('Non riesco a raggiungere il server. Riprova tra poco.')
  const r = data as RpcAnswer | null
  if (!r) return { status: 'gone' }
  switch (r.status) {
    case 'ok':
      return { status: 'ok', card: await openCard(id, key, r.ciphertext, pin), left: r.left }
    case 'pin':
    case 'pin_wrong':
      return { status: 'pin', wrong: r.status === 'pin_wrong', left: r.left }
    default:
      return { status: r.status === 'used' ? 'used' : 'gone' }
  }
}
