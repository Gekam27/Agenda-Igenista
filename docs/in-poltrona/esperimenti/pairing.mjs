// Esperimento sintetico: pairing PC<->telefono con primitive standard (WebCrypto Node 22).
// 1) ECDH P-256 + HKDF-SHA256 + AES-256-GCM (composizione "alla HPKE", stessi mattoni di link.ts)
// 2) HPKE RFC 9180 con @hpke/core (DHKEM P-256 / X25519, HKDF-SHA256, AES-256-GCM)
// 3) SAS (codice di verifica) e dimensioni del QR
import { createRequire } from 'node:module'
const require = createRequire(process.argv[2] + '/package.json')
const QRCode = require('qrcode')
const hpke = require('@hpke/core')
const { subtle } = globalThis.crypto
const te = new TextEncoder(), td = new TextDecoder()
const b64u = (b) => Buffer.from(b).toString('base64url')
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n))
const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length }; return o }
const sha256 = async (b) => new Uint8Array(await subtle.digest('SHA-256', b))

// Nota finta (~2 KB)
const note = { v: 1, sezioni: { anamnesi: 'Paziente finto. '.repeat(40), seduta: 'Detartrasi, levigatura radicolare finta. '.repeat(20), consigli: 'Spazzolino morbido. '.repeat(10) } }
const plain = te.encode(JSON.stringify(note))
console.log('nota in chiaro (byte):', plain.length)

// --- PC: chiavi effimere (privata non esportabile), id sessione, segreto di capacità
const pc = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
const pcPub = new Uint8Array(await subtle.exportKey('raw', pc.publicKey)) // 65 byte non compresso
const sessionId = rnd(16)
const pcSecret = rnd(16)          // resta sul PC; il server riceve solo sha256
const pcSecretHash = await sha256(pcSecret)

// --- QR: "AIP1." + base64url(sessionId | pcPub | sha256(pcSecret)[0..16])
const qrBytes = cat(sessionId, pcPub, pcSecretHash.slice(0, 16))
const qrText = 'AIP1.' + b64u(qrBytes)
for (const ecl of ['L', 'M', 'Q']) {
  const q = QRCode.create(qrText, { errorCorrectionLevel: ecl })
  console.log(`QR pairing P-256 ECL=${ecl}: ${qrText.length} caratteri -> versione ${q.version} (${q.modules.size}x${q.modules.size})`)
}
// Variante X25519 (32 byte)
const x = await subtle.generateKey({ name: 'X25519' }, false, ['deriveBits'])
const xPub = new Uint8Array(await subtle.exportKey('raw', x.publicKey))
const qrX = 'AIP1.' + b64u(cat(sessionId, xPub, pcSecretHash.slice(0, 16)))
console.log(`QR pairing X25519 ECL=M: ${qrX.length} caratteri -> versione ${QRCode.create(qrX, { errorCorrectionLevel: 'M' }).version}`)

// --- Telefono: legge il QR, chiave effimera, ECDH, HKDF, AES-GCM
const ph = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
const phPub = new Uint8Array(await subtle.exportKey('raw', ph.publicKey))
const pcPubOnPhone = await subtle.importKey('raw', pcPub, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
async function sessionKey(priv, peerPub, ePc, ePh, sid) {
  const z = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: peerPub }, priv, 256))
  const ikm = await subtle.importKey('raw', z, 'HKDF', false, ['deriveKey', 'deriveBits'])
  z.fill(0)
  const salt = sid, info = cat(te.encode('agenda-igienista poltrona v1|'), ePc, ePh)
  const key = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  return key
}
const kPhone = await sessionKey(ph.privateKey, pcPubOnPhone, pcPub, phPub, sessionId)
const transferId = rnd(16)
const aadT = cat(te.encode('poltrona:'), sessionId, transferId, te.encode(':1'))
const iv = rnd(12)
const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aadT }, kPhone, plain))
const wire = 'v1.' + b64u(cat(iv, ct))
console.log('testo cifrato sul filo (caratteri):', wire.length)

// SAS: 6 cifre da SHA-256(sid | pcPub | phPub), mostrato su entrambi gli schermi
async function sas(sid, a, b) { const h = await sha256(cat(te.encode('poltrona sas v1'), sid, a, b)); return String(new DataView(h.buffer).getUint32(0) % 1_000_000).padStart(6, '0') }
const sasPhone = await sas(sessionId, pcPub, phPub)

// --- PC: riceve phPub (dal server) + testo cifrato
const phPubOnPc = await subtle.importKey('raw', phPub, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
const kPc = await sessionKey(pc.privateKey, phPubOnPc, pcPub, phPub, sessionId)
const raw = Buffer.from(wire.slice(3), 'base64url')
const out = await subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: aadT }, kPc, raw.subarray(12))
console.log('decifrato sul PC uguale:', td.decode(out) === td.decode(plain), '| SAS telefono', sasPhone, '= PC', await sas(sessionId, pcPub, phPub))

// Sostituzione della chiave del telefono da parte del server -> SAS diverso, decifratura fallisce
const evil = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
const evilPub = new Uint8Array(await subtle.exportKey('raw', evil.publicKey))
console.log('server sostituisce chiave telefono: SAS sul PC', await sas(sessionId, pcPub, evilPub), '(diverso)')
// AAD sbagliata (trasferimento spostato su altra sessione)
try { await subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: cat(te.encode('poltrona:'), rnd(16), transferId, te.encode(':1')) }, kPc, raw.subarray(12)); console.log('ERRORE: AAD non verificata') } catch { console.log('AAD diversa -> decifratura rifiutata: OK') }

// --- HPKE RFC 9180 con @hpke/core (variante con libreria)
for (const [name, Kem] of [['P-256', hpke.DhkemP256HkdfSha256], ['X25519', hpke.DhkemX25519HkdfSha256]]) {
  const suite = new hpke.CipherSuite({ kem: new Kem(), kdf: new hpke.HkdfSha256(), aead: new hpke.Aes256Gcm() })
  const rkp = await suite.kem.generateKeyPair()
  const info = te.encode('agenda-igienista poltrona hpke v1')
  const sender = await suite.createSenderContext({ recipientPublicKey: rkp.publicKey, info })
  const c = await sender.seal(plain, aadT)
  const recipient = await suite.createRecipientContext({ recipientKey: rkp.privateKey, enc: sender.enc, info })
  const p = await recipient.open(c, aadT)
  console.log(`HPKE ${name}: enc ${sender.enc.byteLength} B, ct ${c.byteLength} B, ok=${td.decode(p) === td.decode(plain)}`)
}

// QR inverso: nota cifrata dentro un QR (telefono -> webcam PC)
for (const ecl of ['L', 'M']) {
  try { const q = QRCode.create(wire, { errorCorrectionLevel: ecl }); console.log(`QR con la nota cifrata ECL=${ecl}: versione ${q.version} (${q.modules.size}x${q.modules.size})`) }
  catch (e) { console.log(`QR con la nota cifrata ECL=${ecl}: NON ENTRA (${e.message.slice(0, 60)})`) }
}
const big = 'v1.' + b64u(rnd(4000))
try { QRCode.create(big, { errorCorrectionLevel: 'L' }) } catch (e) { console.log('nota da ~4 KB in QR: non entra ->', e.message.slice(0, 50)) }
