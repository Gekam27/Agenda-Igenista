/**
 * Codifiche senza dipendenze (base64url, esadecimale, UUID ↔ byte) per il trasferimento. Volutamente separate da
 * src/data/crypto: la pagina PC non deve caricare la cassaforte né Argon2.
 */
export function toB64Url(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Decodifica base64url (o base64 standard, anche con a capo come quella di Postgres). Lancia se non valida. */
export function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const clean = s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) throw new Error('base64 non valido')
  const bin = atob(clean + '==='.slice((clean.length + 3) % 4))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function fromHex(s: string): Uint8Array<ArrayBuffer> {
  const h = s.replace(/^\\x/, '')
  if (!/^(?:[0-9a-f]{2})*$/i.test(h)) throw new Error('esadecimale non valido')
  const out = new Uint8Array(h.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16)
  return out
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export const isUuidV4 = (s: string) => UUID_V4.test(s)

export function uuidToBytes(id: string): Uint8Array<ArrayBuffer> {
  if (!isUuidV4(id)) throw new Error('UUID non valido')
  return fromHex(id.replace(/-/g, ''))
}

export function bytesToUuid(b: Uint8Array): string {
  const h = toHex(b)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]
  return d === 0
}
