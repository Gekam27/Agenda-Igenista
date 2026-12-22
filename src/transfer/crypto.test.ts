// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  checkPayload,
  cleanLabel,
  exportPublicKey,
  generatePcIdentity,
  generatePhoneKeys,
  openPayload,
  parseInvite,
  sasCode,
  sealPayload,
  secretHash,
} from './crypto'
import { fromB64, toB64Url } from './encoding'
import { INVITE_PREFIX, INVITE_TTL_MS, TransferError, type TransferPayload } from './types'

const payload: TransferPayload = {
  v: 1,
  kind: 'nota-approvata',
  patient: { initials: 'M.R.', birthDate: '1980-01-01' },
  visitDate: '2026-12-22',
  noteVersion: 1,
  noteHash: 'abc',
  sections: [{ section: 'prestazioni', title: 'Prestazioni effettuate', lines: ['Ablazione del tartaro (dato sintetico)'] }],
  sentAt: '2026-12-22T10:00:00.000Z',
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    return e instanceof TransferError ? e.code : `altro: ${String(e)}`
  }
  return 'nessun errore'
}
function codeSync(f: () => unknown): string {
  return code(Promise.resolve().then(f)) as unknown as string
}

describe('invito', () => {
  it('genera e rilegge un invito', async () => {
    const id = await generatePcIdentity('Poltrona 2', 1000)
    expect(id.inviteText.startsWith(INVITE_PREFIX)).toBe(true)
    expect(id.secret).toMatch(/^[A-Za-z0-9_-]{22}$/)
    const inv = parseInvite(id.inviteText, 5000)
    expect(inv.sessionId).toBe(id.invite.sessionId)
    expect(inv.label).toBe('Poltrona 2')
    expect(Array.from(inv.pcPub)).toEqual(Array.from(id.invite.pcPub))
    expect(Array.from(inv.secretHash)).toEqual(Array.from(await secretHash(id.secret)))
    expect(inv.expiresAt).toBe(5000 + INVITE_TTL_MS)
    // lunghezza attesa: 135 caratteri senza etichetta
    expect((await generatePcIdentity('')).inviteText.length).toBe(135)
  })
  it('la chiave privata del PC non è esportabile', async () => {
    const id = await generatePcIdentity('X')
    expect(id.keyPair.privateKey.extractable).toBe(false)
    expect((await generatePhoneKeys()).privateKey.extractable).toBe(false)
  })
  it('accorcia l’etichetta a 24 byte e toglie i caratteri di controllo', () => {
    expect(new TextEncoder().encode(cleanLabel('è'.repeat(30))).length).toBeLessThanOrEqual(24)
    expect(cleanLabel('a\u0000b\u202Ec')).toBe('a b c')
  })
  it('rifiuta inviti alterati', async () => {
    const id = await generatePcIdentity('P')
    const raw = fromB64(id.inviteText.slice(5))
    const bad = (b: Uint8Array) => INVITE_PREFIX + toB64Url(b)
    expect(await codeSync(() => parseInvite('AIP2.' + id.inviteText.slice(5), 0))).toBe('qr-non-valido')
    expect(await codeSync(() => parseInvite(id.inviteText + '!', 0))).toBe('qr-non-valido')
    expect(await codeSync(() => parseInvite(bad(raw.slice(0, 96)), 0))).toBe('qr-non-valido')
    expect(await codeSync(() => parseInvite(bad(new Uint8Array([...raw, ...new Uint8Array(30).fill(65)])), 0))).toBe('qr-non-valido')
    const v = raw.slice()
    v[6] = 0x10 // non è un UUID v4
    expect(await codeSync(() => parseInvite(bad(v), 0))).toBe('qr-non-valido')
    const k = raw.slice()
    k[16] = 0x02 // chiave compressa
    expect(await codeSync(() => parseInvite(bad(k), 0))).toBe('qr-non-valido')
    const l = new Uint8Array([...raw, 0xff])
    expect(await codeSync(() => parseInvite(bad(l), 0))).toBe('qr-non-valido')
    expect(await codeSync(() => parseInvite('', 0))).toBe('qr-non-valido')
  })
})

describe('codice di verifica', () => {
  it('è di 6 cifre, uguale sui due lati, diverso se cambia una chiave', async () => {
    const id = await generatePcIdentity('P')
    const a = await exportPublicKey((await generatePhoneKeys()).publicKey)
    const b = await exportPublicKey((await generatePhoneKeys()).publicKey)
    const c1 = await sasCode(id.invite.sessionId, id.invite.pcPub, a)
    expect(c1).toMatch(/^\d{6}$/)
    expect(await sasCode(id.invite.sessionId, id.invite.pcPub, a)).toBe(c1)
    expect(await sasCode(id.invite.sessionId, id.invite.pcPub, b)).not.toBe(c1)
  })
  it('vettore fisso: zeri iniziali conservati', async () => {
    const pc = new Uint8Array(65).fill(1)
    pc[0] = 4
    const ph = new Uint8Array(65).fill(2)
    ph[0] = 4
    const s = await sasCode('00000000-0000-4000-8000-000000000000', pc, ph)
    // calcolo indipendente
    const data = new Uint8Array([...new TextEncoder().encode('AIP1-SAS'), ...new Uint8Array(16).map((_, i) => (i === 6 ? 0x40 : i === 8 ? 0x80 : 0)), ...pc, ...ph])
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
    const n = ((d[0] << 24) >>> 0) + (d[1] << 16) + (d[2] << 8) + d[3]
    expect(s).toBe(String(n % 1e6).padStart(6, '0'))
  })
})

describe('cifratura HPKE auth', () => {
  async function setup() {
    const id = await generatePcIdentity('P')
    const phoneKeys = await generatePhoneKeys()
    const phonePub = await exportPublicKey(phoneKeys.publicKey)
    return { id, phoneKeys, phonePub, sessionId: id.invite.sessionId, transferId: crypto.randomUUID() }
  }
  it('andata e ritorno', async () => {
    const s = await setup()
    const ct = await sealPayload(payload, { pcPub: s.id.invite.pcPub, phoneKeys: s.phoneKeys, sessionId: s.sessionId, transferId: s.transferId, seq: 1 })
    expect(ct).not.toContain('sintetico')
    const p = await openPayload(ct, { pcKeys: s.id.keyPair, phonePub: s.phonePub, sessionId: s.sessionId, transferId: s.transferId, seq: 1 })
    expect(p).toEqual(payload)
  })
  it('fallisce con AAD diversa, mittente diverso, testo alterato', async () => {
    const s = await setup()
    const ct = await sealPayload(payload, { pcPub: s.id.invite.pcPub, phoneKeys: s.phoneKeys, sessionId: s.sessionId, transferId: s.transferId, seq: 1 })
    const base = { pcKeys: s.id.keyPair, phonePub: s.phonePub, sessionId: s.sessionId, transferId: s.transferId, seq: 1 }
    expect(await code(openPayload(ct, { ...base, seq: 2 }))).toBe('decifratura-fallita')
    expect(await code(openPayload(ct, { ...base, transferId: crypto.randomUUID() }))).toBe('decifratura-fallita')
    expect(await code(openPayload(ct, { ...base, sessionId: crypto.randomUUID() }))).toBe('decifratura-fallita')
    const other = await exportPublicKey((await generatePhoneKeys()).publicKey)
    expect(await code(openPayload(ct, { ...base, phonePub: other }))).toBe('decifratura-fallita')
    const raw = fromB64(ct)
    raw[raw.length - 1] ^= 1
    expect(await code(openPayload(toB64Url(raw), base))).toBe('decifratura-fallita')
    expect(await code(openPayload('', base))).toBe('decifratura-fallita')
    const other2 = await generatePcIdentity('Q')
    expect(await code(openPayload(ct, { ...base, pcKeys: other2.keyPair }))).toBe('decifratura-fallita')
  })
  it('troppo grande', async () => {
    const s = await setup()
    const big = { ...payload, sections: [{ ...payload.sections[0], lines: ['x'.repeat(70_000)] }] }
    expect(await code(sealPayload(big, { pcPub: s.id.invite.pcPub, phoneKeys: s.phoneKeys, sessionId: s.sessionId, transferId: s.transferId, seq: 1 }))).toBe('troppo-grande')
  })
  it('rifiuta una nota con sezione personali o forma sbagliata', () => {
    expect(() => checkPayload({ ...payload, sections: [{ section: 'personali', title: 'x', lines: ['a'] }] })).toThrow()
    expect(() => checkPayload({ ...payload, kind: 'seduta' })).toThrow()
    expect(() => checkPayload({ ...payload, sections: [] })).toThrow()
    expect(() => checkPayload({ ...payload, sections: [payload.sections[0], payload.sections[0]] })).toThrow()
    expect(() => checkPayload({ ...payload, extra: 1 })).toThrow()
    expect(checkPayload(payload)).toEqual(payload)
  })
})
