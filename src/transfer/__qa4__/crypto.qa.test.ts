// @vitest-environment node
/**
 * QA Fase 4 — crittografia e invito QR (contratto FASE4 §Flusso 1–3, 7; annesso agente3 §6 righe 2, 8, 9).
 * Scritti dal contratto prima del codice. Le verifiche "indipendenti" ricalcolano SAS e hash del segreto con
 * WebCrypto, senza usare il codice in prova.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { loadQa, type QaApi, type Obj } from './adapter'
import { b64uDecode, b64uEncode, errCode, hex } from './harness'

let api: QaApi
let C: Obj
const NOW = Date.parse('2026-12-22T09:00:00Z')

beforeAll(async () => {
  api = await loadQa()
  C = api.crypto
})

const payload = (extra: Obj = {}) => ({
  v: 1,
  kind: 'nota-approvata',
  patient: { initials: 'Z.Q.', birthDate: '1961-03-14' },
  visitDate: '2026-12-22',
  noteVersion: 1,
  noteHash: 'a'.repeat(64),
  sections: [{ section: 'osservazioni', title: 'Osservazioni cliniche', lines: ['Non si osserva sanguinamento (sintetico)'] }],
  sentAt: '2026-12-22T09:01:00.000Z',
  ...extra,
})

async function rawPub(k: CryptoKeyPair): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))
}

function uuidBytes(id: string): Uint8Array {
  return Uint8Array.from(id.replace(/-/g, '').match(/../g)!.map((h) => parseInt(h, 16)))
}

async function sasRef(sessionBytes: Uint8Array, pcPub: Uint8Array, phonePub: Uint8Array): Promise<string> {
  const pre = new TextEncoder().encode('AIP1-SAS')
  const all = new Uint8Array(pre.length + sessionBytes.length + pcPub.length + phonePub.length)
  all.set(pre, 0)
  all.set(sessionBytes, pre.length)
  all.set(pcPub, pre.length + sessionBytes.length)
  all.set(phonePub, pre.length + sessionBytes.length + pcPub.length)
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', all))
  const n = ((h[0] << 24) >>> 0) + (h[1] << 16) + (h[2] << 8) + h[3]
  return String(n % 1_000_000).padStart(6, '0')
}

describe('QA4-C invito QR', () => {
  it('C1 identità del PC: prefisso, UUID v4, chiave P-256 non compressa, hash del segreto, etichetta', async () => {
    const id = await C.generatePcIdentity('Poltrona 2')
    expect(id.inviteText.startsWith(api.T.INVITE_PREFIX)).toBe(true)
    expect(api.T.INVITE_PREFIX).toBe('AIP1.')
    expect(id.invite.sessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(id.invite.pcPub).toBeInstanceOf(Uint8Array)
    expect(id.invite.pcPub.length).toBe(65)
    expect(id.invite.pcPub[0]).toBe(4)
    expect(id.invite.label).toBe('Poltrona 2')
    // hash del segreto = primi 16 byte di SHA-256(segreto UTF-8), calcolato in modo indipendente
    const ref = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id.secret))).slice(0, 16)
    expect(hex(id.invite.secretHash)).toBe(hex(ref))
    expect(hex(await C.secretHash(id.secret))).toBe(hex(ref))
    // il segreto deve passare il controllo SQL (20–30 caratteri) e valere 128 bit
    expect(id.secret.length).toBeGreaterThanOrEqual(20)
    expect(id.secret.length).toBeLessThanOrEqual(30)
    // la chiave privata del PC non è esportabile
    expect(id.keyPair.privateKey.extractable).toBe(false)
  })

  it('C2 struttura binaria: sessionId 16 B ‖ pcPub 65 B ‖ H(segreto) 16 B ‖ etichetta ≤ 24 B', async () => {
    const id = await C.generatePcIdentity('Poltrona 2')
    const b = b64uDecode(id.inviteText.slice(5))
    expect(hex(b.slice(0, 16))).toBe(hex(uuidBytes(id.invite.sessionId)))
    expect(hex(b.slice(16, 81))).toBe(hex(id.invite.pcPub))
    expect(hex(b.slice(81, 97))).toBe(hex(id.invite.secretHash))
    // il resto è l'etichetta (eventualmente preceduta/seguita da un'estensione documentata, p.es. la scadenza)
    expect(new TextDecoder().decode(b.slice(97))).toContain('Poltrona 2')
    // il QR non contiene il segreto in chiaro
    expect(id.inviteText).not.toContain(id.secret)
  })

  it('C3 due identità sono indipendenti (sessione, chiave, segreto)', async () => {
    const a = await C.generatePcIdentity('A')
    const b = await C.generatePcIdentity('A')
    expect(a.invite.sessionId).not.toBe(b.invite.sessionId)
    expect(hex(a.invite.pcPub)).not.toBe(hex(b.invite.pcPub))
    expect(a.secret).not.toBe(b.secret)
  })

  it('C4 parseInvite accetta un invito valido e restituisce gli stessi campi', async () => {
    const id = await C.generatePcIdentity('Poltrona 2')
    const inv = C.parseInvite(id.inviteText, Date.now())
    expect(inv.sessionId).toBe(id.invite.sessionId)
    expect(hex(inv.pcPub)).toBe(hex(id.invite.pcPub))
    expect(hex(inv.secretHash)).toBe(hex(id.invite.secretHash))
    expect(inv.label).toBe('Poltrona 2')
  })

  it('C5 etichetta troppo lunga: troncata a ≤ 24 byte UTF-8 o rifiutata, mai un invito fuori formato', async () => {
    let id: Obj | undefined
    try {
      id = await C.generatePcIdentity('Poltrona con un nome davvero molto lungo èèè')
    } catch {
      return
    }
    const b = b64uDecode(id!.inviteText.slice(5))
    expect(new TextEncoder().encode(id!.invite.label).length).toBeLessThanOrEqual(24)
    expect(b.length).toBeLessThanOrEqual(97 + 24 + 16)
  })

  describe('C6 inviti alterati → qr-non-valido', () => {
    const cases: [string, (t: string) => string][] = [
      ['prefisso sbagliato', (t) => 'AIP2.' + t.slice(5)],
      ['senza prefisso', (t) => t.slice(5)],
      ['prefisso minuscolo', (t) => 'aip1.' + t.slice(5)],
      ['troncato a metà chiave', (t) => t.slice(0, 5 + 40)],
      ['troncato prima dell\'hash', (t) => 'AIP1.' + b64uEncode(b64uDecode(t.slice(5)).slice(0, 90))],
      ['vuoto dopo il prefisso', () => 'AIP1.'],
      ['caratteri non base64url', (t) => t.slice(0, 20) + '$%&' + t.slice(23)],
      ['spazi e a capo in mezzo', (t) => t.slice(0, 30) + '\n' + t.slice(30)],
      ['URL invece di invito', () => 'https://example.invalid/pc.html#AIP1.'],
      ['punto P-256 non sulla curva', (t) => {
        const b = b64uDecode(t.slice(5))
        for (let i = 17; i < 81; i++) b[i] = 0x11
        return 'AIP1.' + b64uEncode(b)
      }],
      ['chiave compressa/byte iniziale sbagliato', (t) => {
        const b = b64uDecode(t.slice(5))
        b[16] = 0x02
        return 'AIP1.' + b64uEncode(b)
      }],
      ['chiave tutta zeri', (t) => {
        const b = b64uDecode(t.slice(5))
        b.fill(0, 16, 81)
        b[16] = 4
        return 'AIP1.' + b64uEncode(b)
      }],
      ['etichetta oltre 24 byte', (t) => {
        const b = b64uDecode(t.slice(5))
        const extra = new TextEncoder().encode('X'.repeat(60))
        const n = new Uint8Array(b.length + extra.length)
        n.set(b)
        n.set(extra, b.length)
        return 'AIP1.' + b64uEncode(n)
      }],
      ['etichetta UTF-8 non valida', (t) => {
        const b = b64uDecode(t.slice(5))
        const n = new Uint8Array(97 + 3)
        n.set(b.slice(0, 97))
        n.set([0xff, 0xfe, 0xc3], 97)
        return 'AIP1.' + b64uEncode(n)
      }],
      ['testo enorme', (t) => t + 'A'.repeat(5000)],
    ]
    // Il punto sulla curva si può verificare solo in modo asincrono (WebCrypto): parseInvite è sincrona per
    // contratto. Per questi casi è ammesso il rifiuto più tardi, all'abbinamento (F16 in flow.qa.test.ts).
    const curve = new Set(['punto P-256 non sulla curva', 'chiave tutta zeri'])
    for (const [name, mut] of cases) {
      it(name, async () => {
        const id = await C.generatePcIdentity('Poltrona 2')
        const code = await errCode(() => C.parseInvite(mut(id.inviteText), NOW))
        if (curve.has(name) && code === undefined) {
          const inv = C.parseInvite(mut(id.inviteText), NOW)
          const ph = await C.generatePhoneKeys()
          const ctx = { sessionId: inv.sessionId, transferId: inv.sessionId, seq: 1 }
          expect(await errCode(C.sealPayload(payload(), { pcPub: inv.pcPub, phoneKeys: ph, ...ctx }))).toBe('qr-non-valido')
          return
        }
        expect(code).toBe('qr-non-valido')
      })
    }
    it('non stringa / null', async () => {
      expect(await errCode(() => C.parseInvite(undefined, NOW))).toBe('qr-non-valido')
      expect(await errCode(() => C.parseInvite(42, NOW))).toBe('qr-non-valido')
    })
  })

  it('C7 invito scaduto: qr-scaduto, oppure (invito senza ora, scelta dell\'Agente 1) expiresAt = lettura + 2 min', async () => {
    // AMBIGUITÀ DEL CONTRATTO (FASE4-QA.md §Ambiguità 1): il layout binario non ha la scadenza. L'implementazione
    // non mette l'ora nell'invito; la protezione reale contro un QR vecchio è che il PC lo rigenera e non interroga
    // più la vecchia sessione (F14). Qui si verifica che expiresAt non superi mai lettura + INVITE_TTL_MS.
    const id = await C.generatePcIdentity('Poltrona 2')
    const t0 = Date.now()
    expect(api.T.INVITE_TTL_MS).toBe(120_000)
    expect(await errCode(() => C.parseInvite(id.inviteText, t0 + 60_000))).toBeUndefined()
    const late = t0 + api.T.INVITE_TTL_MS + 5_000
    const code = await errCode(() => C.parseInvite(id.inviteText, late))
    if (code !== undefined) expect(code).toBe('qr-scaduto')
    else expect(C.parseInvite(id.inviteText, late).expiresAt).toBeLessThanOrEqual(late + api.T.INVITE_TTL_MS)
  })
})

describe('QA4-S codice di verifica (SAS)', () => {
  it('S1 6 cifre, stesso valore dalle due parti, formula del contratto ricalcolata', async () => {
    const id = await C.generatePcIdentity('P')
    const ph = await C.generatePhoneKeys()
    const phonePub = await rawPub(ph)
    const code = await C.sasCode(id.invite.sessionId, id.invite.pcPub, phonePub)
    expect(code).toMatch(/^\d{6}$/)
    expect(await C.sasCode(id.invite.sessionId, id.invite.pcPub, phonePub)).toBe(code)
    // AMBIGUITÀ: sessionId nel SAS come 16 byte (come nel QR) o come testo UUID. Una delle due deve coincidere.
    const asBytes = await sasRef(uuidBytes(id.invite.sessionId), id.invite.pcPub, phonePub)
    const asText = await sasRef(new TextEncoder().encode(id.invite.sessionId), id.invite.pcPub, phonePub)
    expect([asBytes, asText]).toContain(code)
  })

  it('S2 chiave del telefono sostituita (server malevolo) → codice diverso', async () => {
    const id = await C.generatePcIdentity('P')
    const real = await rawPub(await C.generatePhoneKeys())
    const fake = await rawPub(await C.generatePhoneKeys())
    expect(await C.sasCode(id.invite.sessionId, id.invite.pcPub, real)).not.toBe(
      await C.sasCode(id.invite.sessionId, id.invite.pcPub, fake),
    )
  })

  it('S3 codici con zeri iniziali restano a 6 cifre (100 prove)', async () => {
    const id = await C.generatePcIdentity('P')
    for (let i = 0; i < 100; i++) {
      const c = await C.sasCode(id.invite.sessionId, id.invite.pcPub, await rawPub(await C.generatePhoneKeys()))
      expect(c).toMatch(/^\d{6}$/)
    }
  })

  it('S4 chiavi del telefono nuove per ogni abbinamento', async () => {
    const a = await rawPub(await C.generatePhoneKeys())
    const b = await rawPub(await C.generatePhoneKeys())
    expect(hex(a)).not.toBe(hex(b))
  })
})

describe('QA4-E cifratura HPKE (auth) e AAD', () => {
  async function setup() {
    const pc = await C.generatePcIdentity('P')
    const phoneKeys = await C.generatePhoneKeys()
    const phonePub = await rawPub(phoneKeys)
    const ctx = { sessionId: pc.invite.sessionId, transferId: '0a0a0a0a-0000-4000-8000-00000000abcd', seq: 1 }
    const ct: string = await C.sealPayload(payload(), { pcPub: pc.invite.pcPub, phoneKeys, ...ctx })
    return { pc, phoneKeys, phonePub, ctx, ct }
  }
  const open = (s: Awaited<ReturnType<typeof setup>>, over: Obj = {}, ct = s.ct) =>
    C.openPayload(ct, { pcKeys: s.pc.keyPair, phonePub: s.phonePub, ...s.ctx, ...over })

  it('E1 andata e ritorno; testo cifrato base64url senza testo in chiaro', async () => {
    const s = await setup()
    expect(s.ct).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(s.ct).not.toContain('sanguinamento')
    expect(new TextDecoder().decode(b64uDecode(s.ct))).not.toContain('sanguinamento')
    expect(await open(s)).toEqual(payload())
  })

  it('E2 due cifrature dello stesso payload sono diverse (chiave effimera)', async () => {
    const s = await setup()
    const ct2 = await C.sealPayload(payload(), { pcPub: s.pc.invite.pcPub, phoneKeys: s.phoneKeys, ...s.ctx })
    expect(ct2).not.toBe(s.ct)
  })

  const bad: [string, (s: Awaited<ReturnType<typeof setup>>) => Promise<unknown>][] = [
    ['seq diverso (replay/riordino)', (s) => open(s, { seq: 2 })],
    ['transferId diverso', (s) => open(s, { transferId: '0a0a0a0a-0000-4000-8000-00000000ffff' })],
    ['sessionId diverso (nota spostata tra sessioni)', (s) => open(s, { sessionId: '0a0a0a0a-0000-4000-8000-00000000eeee' })],
    ['chiave del telefono sbagliata (sostituita dal server)', async (s) => open(s, { phonePub: await rawPub(await C.generatePhoneKeys()) })],
    ['chiave del PC di un\'altra postazione', async (s) => open(s, { pcKeys: (await C.generatePcIdentity('Q')).keyPair })],
    ['un bit cambiato a metà', (s) => {
      const b = b64uDecode(s.ct)
      b[Math.floor(b.length / 2)] ^= 1
      return open(s, {}, b64uEncode(b))
    }],
    ['ultimo byte cambiato (tag)', (s) => {
      const b = b64uDecode(s.ct)
      b[b.length - 1] ^= 0x80
      return open(s, {}, b64uEncode(b))
    }],
    ['troncato', (s) => open(s, {}, s.ct.slice(0, s.ct.length - 10))],
    ['vuoto', (s) => open(s, {}, '')],
    ['non base64url', (s) => open(s, {}, '!!!' + s.ct)],
    ['cifrato per un altro destinatario con la chiave del telefono giusta', async (s) => {
      const other = await C.generatePcIdentity('Q')
      const ct = await C.sealPayload(payload(), { pcPub: other.invite.pcPub, phoneKeys: s.phoneKeys, ...s.ctx })
      return open(s, {}, ct)
    }],
    ['cifrato da un intruso (mittente con chiave non confermata)', async (s) => {
      const intruder = await C.generatePhoneKeys()
      const ct = await C.sealPayload(payload({ sections: [] }), { pcPub: s.pc.invite.pcPub, phoneKeys: intruder, ...s.ctx })
      return open(s, {}, ct)
    }],
  ]
  for (const [name, f] of bad) {
    it(`E3 ${name} → decifratura-fallita`, async () => {
      const s = await setup()
      expect(await errCode(f(s))).toBe('decifratura-fallita')
    })
  }

  it('E4 payload decifrato ma non conforme (kind/v sbagliati) → decifratura-fallita', async () => {
    const s = await setup()
    for (const p of [payload({ v: 2 }), payload({ kind: 'appunti' }), { ...payload(), sections: 'x' }]) {
      const ct = await C.sealPayload(p, { pcPub: s.pc.invite.pcPub, phoneKeys: s.phoneKeys, ...s.ctx }).catch(() => null)
      if (ct === null) continue // rifiutato già in cifratura: va bene
      expect(await errCode(open(s, {}, ct))).toBe('decifratura-fallita')
    }
  })

  it('E5 testo cifrato oltre MAX_CIPHERTEXT → troppo-grande (in cifratura o, al più tardi, nell\'invio: vedi F12)', async () => {
    const s = await setup()
    expect(api.T.MAX_CIPHERTEXT).toBe(65_536)
    const big = payload({ sections: [{ section: 'osservazioni', title: 'Osservazioni cliniche', lines: ['x'.repeat(70_000)] }] })
    try {
      const ct = await C.sealPayload(big, { pcPub: s.pc.invite.pcPub, phoneKeys: s.phoneKeys, ...s.ctx })
      expect(ct.length).toBeGreaterThan(api.T.MAX_CIPHERTEXT)
    } catch (e) {
      expect((e as Obj).code).toBe('troppo-grande')
    }
  })
})
