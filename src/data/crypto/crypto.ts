/**
 * Primitive crittografiche (Web Crypto + Argon2id via hash-wasm).
 *
 * Formato di un campo cifrato (stringa): "v1." + base64url(IV 12 byte || ciphertext+tag)
 * Formato binario (foto): IV 12 byte || ciphertext+tag
 * AAD sempre "tabella:id:v1" (o "photos:id:blob:v1" per i file), così un dato
 * cifrato non può essere spostato su un altro record senza che la decifratura fallisca.
 */
import { argon2id } from 'hash-wasm'

const subtle = globalThis.crypto.subtle
const enc = new TextEncoder()
const dec = new TextDecoder()

export const PAYLOAD_PREFIX = 'v1.'

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(n))
}

export function toB64Url(bytes: Uint8Array): string {
  let out = ''
  for (const part of b64UrlChunks(bytes)) out += part
  return out
}

/**
 * Base64url a pezzi (la loro unione è quella di toB64Url). Con un backup di molte foto le copie intere
 * intermedie esaurirebbero la memoria del telefono. Il passo è multiplo di 3: nessun riempimento a metà.
 */
export function* b64UrlChunks(bytes: Uint8Array): Generator<string> {
  for (let i = 0; i < bytes.length; i += 0x6000) {
    // apply e non `...`: otto volte più veloce, e con molte foto si sente.
    const bin = String.fromCharCode.apply(null, bytes.subarray(i, i + 0x6000) as unknown as number[])
    yield btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
}

export function fromB64Url(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.floor((s.length * 3) / 4))
  let n = 0
  // A pezzi (multipli di 4 caratteri): vedi b64UrlChunks.
  for (let i = 0; i < s.length; i += 0x8000) {
    const part = s.slice(i, i + 0x8000).replace(/-/g, '+').replace(/_/g, '/')
    const bin = atob(part + '==='.slice((part.length + 3) % 4))
    for (let j = 0; j < bin.length; j++) out[n++] = bin.charCodeAt(j)
  }
  return n === out.length ? out : out.slice(0, n)
}

export function aad(table: string, id: string, extra?: string): Uint8Array<ArrayBuffer> {
  return enc.encode(extra ? `${table}:${id}:${extra}:v1` : `${table}:${id}:v1`)
}

export async function generateKey(): Promise<CryptoKey> {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

export async function importRawKey(raw: Uint8Array<ArrayBuffer>, extractable = false): Promise<CryptoKey> {
  return subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt'])
}

export async function exportRawKey(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle.exportKey('raw', key))
}

export async function encryptBytes(
  key: CryptoKey,
  plain: Uint8Array<ArrayBuffer>,
  additionalData: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = randomBytes(12)
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, plain))
  const out = new Uint8Array(12 + ct.length)
  out.set(iv, 0)
  out.set(ct, 12)
  return out
}

export async function decryptBytes(
  key: CryptoKey,
  data: Uint8Array<ArrayBuffer>,
  additionalData: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = data.slice(0, 12)
  const ct = data.slice(12)
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, ct))
}

export async function encryptJson(key: CryptoKey, value: unknown, additionalData: Uint8Array<ArrayBuffer>): Promise<string> {
  const bytes = await encryptBytes(key, enc.encode(JSON.stringify(value)), additionalData)
  return PAYLOAD_PREFIX + toB64Url(bytes)
}

export async function decryptJson<T>(key: CryptoKey, payload: string, additionalData: Uint8Array<ArrayBuffer>): Promise<T> {
  if (!payload.startsWith(PAYLOAD_PREFIX)) throw new Error('Formato cifrato sconosciuto')
  const bytes = await decryptBytes(key, fromB64Url(payload.slice(PAYLOAD_PREFIX.length)), additionalData)
  return JSON.parse(dec.decode(bytes)) as T
}

export interface KdfParams {
  algo: 'argon2id'
  /** Memoria in KiB. */
  memorySize: number
  iterations: number
  parallelism: number
  salt: string // base64url
}

export const DEFAULT_KDF: Omit<KdfParams, 'salt'> = {
  algo: 'argon2id',
  memorySize: 64 * 1024, // 64 MiB
  iterations: 3,
  parallelism: 1,
}

/** Deriva la chiave che incarta la DEK a partire dalla frase segreta. */
export async function deriveFromPassphrase(passphrase: string, params: KdfParams): Promise<CryptoKey> {
  const raw = await argon2id({
    password: passphrase.normalize('NFKC'),
    salt: fromB64Url(params.salt),
    iterations: params.iterations,
    memorySize: params.memorySize,
    parallelism: params.parallelism,
    hashLength: 32,
    outputType: 'binary',
  })
  return importRawKey(new Uint8Array(raw))
}

/** La chiave di recupero ha 160 bit casuali: basta HKDF, non serve un KDF lento. */
export async function deriveFromRecoveryKey(recoveryKey: string, salt: string): Promise<CryptoKey> {
  const raw = decodeRecoveryKey(recoveryKey)
  const base = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey'])
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: fromB64Url(salt), info: enc.encode('agenda-igienista recovery v1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/**
 * Chiave che incarta la DEK a partire dall'uscita PRF di una passkey (32 byte
 * casuali generati dall'autenticatore, mai salvati): basta HKDF.
 */
export async function deriveFromPrf(prfOutput: Uint8Array<ArrayBuffer>, salt: string): Promise<CryptoKey> {
  const base = await subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey'])
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: fromB64Url(salt), info: enc.encode('agenda-igienista passkey v1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

// Alfabeto Crockford base32: niente I, L, O, U per evitare errori di lettura su carta.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** Chiave di recupero: 20 byte → 32 caratteri in 8 gruppi da 4 (es. "7K2D-…"). */
export function newRecoveryKey(): string {
  const bytes = randomBytes(20)
  let bits = 0
  let value = 0
  let out = ''
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  return out.match(/.{4}/g)!.join('-')
}

export function decodeRecoveryKey(key: string): Uint8Array<ArrayBuffer> {
  const clean = key
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  if (clean.length !== 32) throw new Error('La chiave di recupero deve avere 32 caratteri.')
  const out = new Uint8Array(20)
  let bits = 0
  let value = 0
  let i = 0
  for (const ch of clean) {
    const v = B32.indexOf(ch)
    if (v < 0) throw new Error('Carattere non valido nella chiave di recupero.')
    value = (value << 5) | v
    bits += 5
    if (bits >= 8) {
      out[i++] = (value >>> (bits - 8)) & 0xff
      bits -= 8
    }
  }
  return out
}
