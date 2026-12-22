/**
 * In poltrona, Fase 4 — crittografia del trasferimento. Solo WebCrypto + @hpke/core (RFC 9180): niente
 * crittografia fatta a mano.
 *
 * - Invito (QR): "AIP1." + base64url(sessionId 16 B ‖ pcPub 65 B ‖ H(pcSecret) 16 B ‖ etichetta UTF-8 ≤ 24 B).
 * - Codice di verifica (SAS): SHA-256("AIP1-SAS" ‖ sessionId 16 B ‖ pcPub 65 B ‖ phonePub 65 B), primi 4 byte
 *   big-endian mod 10^6, con gli zeri iniziali.
 * - Cifratura: HPKE in modalità auth, DHKEM(P-256, HKDF-SHA256) / HKDF-SHA256 / AES-256-GCM. Destinatario = chiave
 *   del PC, mittente = chiave del telefono confermata dal codice. AAD = "AIP1|sessionId|transferId|seq".
 *   Testo cifrato = base64url(enc 65 B ‖ ct).
 * - Chiavi private generate NON esportabili (WebCrypto `extractable: false`): @hpke/core riceve la coppia intera e
 *   non ha bisogno di esportarle.
 */
import { Aes256Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from '@hpke/core'
import { CLINICAL_SECTIONS, SECTION_TITLES } from '../domain/chair/organize/types'
import { bytesToUuid, concatBytes, fromB64, isUuidV4, toB64Url, uuidToBytes } from './encoding'
import {
  INVITE_PREFIX,
  INVITE_TTL_MS,
  MAX_CIPHERTEXT,
  MAX_LABEL_BYTES,
  TransferError,
  type ClinicalSection,
  type PcInvite,
  type TransferPayload,
} from './types'

const enc = new TextEncoder()
const subtle = () => globalThis.crypto.subtle

const PUB_LEN = 65
const HASH_LEN = 16
const ID_LEN = 16
const INVITE_MIN = ID_LEN + PUB_LEN + HASH_LEN
const ENC_LEN = 65

let suiteP: CipherSuite | null = null
function suite(): CipherSuite {
  suiteP ??= new CipherSuite({ kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() })
  return suiteP
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(n))
}

/** Coppia P-256 per ECDH/HPKE con la privata non esportabile. */
async function generateKeyPair(): Promise<CryptoKeyPair> {
  return subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) as Promise<CryptoKeyPair>
}

/** Chiave pubblica non compressa (65 byte). */
export async function exportPublicKey(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle().exportKey('raw', key))
}

/** Importa una chiave pubblica P-256 (65 byte, punto sulla curva). Lancia TransferError se non valida. */
export async function importPublicKey(raw: Uint8Array, code: 'qr-non-valido' | 'decifratura-fallita' = 'qr-non-valido'): Promise<CryptoKey> {
  if (raw.length !== PUB_LEN || raw[0] !== 0x04) throw new TransferError(code)
  try {
    return await suite().kem.deserializePublicKey(raw)
  } catch {
    throw new TransferError(code)
  }
}

/** Primi 16 byte di SHA-256(segreto in UTF-8), come la SQL. */
export async function secretHash(secret: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle().digest('SHA-256', enc.encode(secret))).slice(0, HASH_LEN)
}

/** Etichetta della postazione accorciata a ≤ 24 byte UTF-8, senza caratteri di controllo. */
export function cleanLabel(label: string): string {
  let s = label.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()
  while (enc.encode(s).length > MAX_LABEL_BYTES) s = Array.from(s).slice(0, -1).join('')
  return s.trim()
}

function uuidV4(): string {
  return globalThis.crypto.randomUUID()
}

/** PC: identità temporanea (chiavi, sessione, segreto) e testo dell'invito per il QR. */
export async function generatePcIdentity(
  label: string,
  now: number = Date.now(),
): Promise<{ invite: PcInvite; inviteText: string; secret: string; keyPair: CryptoKeyPair }> {
  const keyPair = await generateKeyPair()
  const pcPub = await exportPublicKey(keyPair.publicKey)
  const sessionId = uuidV4()
  const secret = toB64Url(randomBytes(16))
  const hash = await secretHash(secret)
  const cleaned = cleanLabel(label)
  const inviteText = INVITE_PREFIX + toB64Url(concatBytes(uuidToBytes(sessionId), pcPub, hash, enc.encode(cleaned)))
  return {
    invite: { sessionId, pcPub, secretHash: hash, label: cleaned, expiresAt: now + INVITE_TTL_MS },
    inviteText,
    secret,
    keyPair,
  }
}

/**
 * Telefono: legge il testo dell'invito. Controlla prefisso, lunghezze, UUID v4, formato del punto ed etichetta.
 * Il punto sulla curva si verifica in `importPublicKey` (asincrona), chiamata da `PhoneTransfer.pair`.
 * L'invito non porta l'ora: `expiresAt` = lettura + INVITE_TTL_MS.
 */
export function parseInvite(text: string, now: number): PcInvite {
  const t = text.trim()
  if (!t.startsWith(INVITE_PREFIX)) throw new TransferError('qr-non-valido')
  let raw: Uint8Array
  try {
    const body = t.slice(INVITE_PREFIX.length)
    if (!/^[A-Za-z0-9_-]+$/.test(body)) throw new Error()
    raw = fromB64(body)
  } catch {
    throw new TransferError('qr-non-valido')
  }
  if (raw.length < INVITE_MIN || raw.length > INVITE_MIN + MAX_LABEL_BYTES) throw new TransferError('qr-non-valido')
  const sessionId = bytesToUuid(raw.subarray(0, ID_LEN))
  if (!isUuidV4(sessionId)) throw new TransferError('qr-non-valido')
  const pcPub = raw.slice(ID_LEN, ID_LEN + PUB_LEN)
  if (pcPub[0] !== 0x04) throw new TransferError('qr-non-valido')
  const hash = raw.slice(ID_LEN + PUB_LEN, INVITE_MIN)
  let label: string
  try {
    label = new TextDecoder('utf-8', { fatal: true }).decode(raw.subarray(INVITE_MIN))
  } catch {
    throw new TransferError('qr-non-valido')
  }
  if (/[\p{Cc}\p{Cf}]/u.test(label)) throw new TransferError('qr-non-valido')
  return { sessionId, pcPub, secretHash: hash, label, expiresAt: now + INVITE_TTL_MS }
}

/** Telefono: coppia P-256 per questo abbinamento (privata non esportabile). */
export function generatePhoneKeys(): Promise<CryptoKeyPair> {
  return generateKeyPair()
}

/** Codice di verifica di 6 cifre, uguale su telefono e PC solo se le chiavi non sono state sostituite. */
export async function sasCode(sessionId: string, pcPub: Uint8Array, phonePub: Uint8Array): Promise<string> {
  const data = concatBytes(enc.encode('AIP1-SAS'), uuidToBytes(sessionId), pcPub, phonePub)
  const d = new DataView(await subtle().digest('SHA-256', data))
  return String(d.getUint32(0, false) % 1_000_000).padStart(6, '0')
}

export function transferAad(sessionId: string, transferId: string, seq: number): Uint8Array<ArrayBuffer> {
  return enc.encode(`AIP1|${sessionId}|${transferId}|${seq}`)
}

/** Telefono: cifra la nota per il PC. Ritorna base64url(enc ‖ ct). */
export async function sealPayload(
  p: TransferPayload,
  o: { pcPub: Uint8Array; phoneKeys: CryptoKeyPair; sessionId: string; transferId: string; seq: number },
): Promise<string> {
  const recipientPublicKey = await importPublicKey(o.pcPub)
  const pt = enc.encode(JSON.stringify(p))
  const { ct, enc: encap } = await suite().seal(
    { recipientPublicKey, senderKey: o.phoneKeys },
    pt,
    transferAad(o.sessionId, o.transferId, o.seq),
  )
  pt.fill(0)
  const out = toB64Url(concatBytes(new Uint8Array(encap), new Uint8Array(ct)))
  if (out.length > MAX_CIPHERTEXT) throw new TransferError('troppo-grande')
  return out
}

/** PC: apre la nota con la propria coppia e la chiave del telefono confermata. TransferError decifratura-fallita. */
export async function openPayload(
  ct: string,
  o: { pcKeys: CryptoKeyPair; phonePub: Uint8Array; sessionId: string; transferId: string; seq: number },
): Promise<TransferPayload> {
  let pt: Uint8Array
  try {
    if (ct.length > MAX_CIPHERTEXT) throw new Error()
    const raw = fromB64(ct)
    if (raw.length <= ENC_LEN + 16) throw new Error()
    const senderPublicKey = await importPublicKey(o.phonePub, 'decifratura-fallita')
    pt = new Uint8Array(
      await suite().open(
        { recipientKey: o.pcKeys, enc: raw.slice(0, ENC_LEN), senderPublicKey },
        raw.slice(ENC_LEN),
        transferAad(o.sessionId, o.transferId, o.seq),
      ),
    )
  } catch {
    throw new TransferError('decifratura-fallita')
  }
  try {
    return checkPayload(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(pt)))
  } catch {
    throw new TransferError('decifratura-fallita')
  } finally {
    pt.fill(0)
  }
}

const isStr = (v: unknown): v is string => typeof v === 'string'

/**
 * Controllo rigido della forma della nota ricevuta: solo i campi previsti, solo sezioni cliniche (mai `personali`),
 * righe di testo. Lancia se qualcosa non torna (il PC non mostra nulla).
 */
export function checkPayload(v: unknown): TransferPayload {
  const o = v as Record<string, unknown>
  if (!o || typeof o !== 'object' || o.v !== 1 || o.kind !== 'nota-approvata') throw new Error('forma')
  const pat = o.patient as Record<string, unknown>
  if (!pat || typeof pat !== 'object' || !isStr(pat.initials) || (pat.birthDate !== undefined && !isStr(pat.birthDate))) throw new Error('paziente')
  if (!isStr(o.visitDate) || !isStr(o.noteHash) || !isStr(o.sentAt) || !Number.isInteger(o.noteVersion)) throw new Error('campi')
  if (!Array.isArray(o.sections) || !o.sections.length) throw new Error('sezioni')
  const seen = new Set<string>()
  const sections = o.sections.map((s: Record<string, unknown>) => {
    if (!s || typeof s !== 'object' || !(CLINICAL_SECTIONS as readonly unknown[]).includes(s.section)) throw new Error('sezione')
    const section = s.section as ClinicalSection
    if (seen.has(section)) throw new Error('sezione doppia')
    seen.add(section)
    if (!Array.isArray(s.lines) || !s.lines.every(isStr)) throw new Error('righe')
    return { section, title: SECTION_TITLES[section], lines: [...(s.lines as string[])] }
  })
  return {
    v: 1,
    kind: 'nota-approvata',
    patient: pat.birthDate !== undefined ? { initials: pat.initials, birthDate: pat.birthDate as string } : { initials: pat.initials },
    visitDate: o.visitDate,
    noteVersion: o.noteVersion as number,
    noteHash: o.noteHash,
    sections,
    sentAt: o.sentAt,
  }
}
