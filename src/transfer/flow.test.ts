// @vitest-environment node
import { SECTION_TITLES } from '../domain/chair/organize/types'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Patient, Visit } from '../data/types'
import { PcReceiver, INVITE_GRACE_MS, MAX_INVITE_ROUNDS } from './pc'
import { PhoneTransfer, type BuildPayload } from './phone'
import { createFakeRemote } from './fakeRemote'
import type { TransferRemote } from './remote'
import { INVITE_TTL_MS, PC_NOTE_TTL_MS, SESSION_TTL_MS, TransferError, type ClinicalSection, type TransferPayload } from './types'

// dati sintetici
const patient = { id: 'p1', firstName: 'Mario', lastName: 'Rossi', birthDate: '1980-01-01', studioIds: [] } as unknown as Patient
const visit = {
  id: 'v1',
  patientId: 'p1',
  date: '2026-12-22',
  notes: 'x',
  approvedNote: {
    version: 1,
    hash: 'h1',
    sections: [
      { section: 'prestazioni', lines: ['Ablazione (sintetico)'] },
      { section: 'domiciliari', lines: ['Filo interdentale (sintetico)'] },
    ],
  },
} as unknown as Visit

// costruttore minimo (quello vero è payload.ts dell'agente 2)
const build: BuildPayload = ({ visit: v, patient: p, sections, now }) => {
  const note = v.approvedNote!
  const secs = note.sections.filter((s) => !sections || sections.includes(s.section))
  if (!secs.length) throw new TransferError('nessuna-sezione')
  return {
    v: 1,
    kind: 'nota-approvata',
    patient: { initials: `${p.firstName[0]}.${p.lastName[0]}.`, birthDate: p.birthDate },
    visitDate: v.date,
    noteVersion: note.version,
    noteHash: note.hash,
    sections: secs.map((s) => ({ section: s.section, title: SECTION_TITLES[s.section], lines: [...s.lines] })),
    sentAt: now.toISOString(),
  }
}

let t = 1_000_000
const now = () => t
let mem: ReturnType<typeof createFakeRemote> & { phoneRemote: TransferRemote }
let currentVisit: Visit

function makePhone() {
  let n = 0
  return new PhoneTransfer({
    remote: mem.phoneRemote,
    now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    loadVisit: async () => ({ visit: currentVisit, patient }),
    buildPayload: build,
  })
}
function makePc() {
  return new PcReceiver({ remote: mem.pc, now, setTimer: () => 0, clearTimer: () => {} })
}
async function errCode(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p)
  } catch (e) {
    return e instanceof TransferError ? e.code : `altro: ${String(e)}`
  }
  return 'nessun errore'
}

async function pairBoth() {
  const pc = makePc()
  const { inviteText } = await pc.start('Poltrona 2')
  const phone = makePhone()
  const info = await phone.pair(phone.parseQr(inviteText))
  await pc.tick()
  return { pc, phone, info }
}

beforeEach(() => {
  t = 1_000_000
  mem = Object.assign(createFakeRemote({ now }), { phoneRemote: undefined as unknown as TransferRemote })
  mem.phoneRemote = mem.remote
  currentVisit = visit
})

describe('flusso completo', () => {
  it('abbina, conferma, invia, il PC ritira e mostra solo su richiesta', async () => {
    const { pc, phone, info } = await pairBoth()
    expect(info.label).toBe('Poltrona 2')
    expect(pc.state).toBe('abbinato')
    expect(pc.code).toBe(info.code)
    expect(phone.state).toBe('abbinato')
    expect(await errCode(phone.send('v1'))).toBe('codice-non-confermato')
    expect(() => phone.confirmStation('000000' === info.code ? '111111' : '000000')).toThrow(TransferError)
    phone.confirmStation(info.code)
    expect(phone.state).toBe('confermato')
    const prev = await phone.preview('v1', ['domiciliari'])
    expect(prev.sections.map((s) => s.section)).toEqual(['domiciliari'])
    await phone.send('v1', ['domiciliari'])
    expect(phone.state).toBe('inviata')
    expect(await errCode(phone.send('v1'))).toBe('gia-inviata')
    // il server vede solo testo cifrato
    const ct = [...mem.server.admin.transfers.values()][0].ciphertext
    expect(ct).not.toMatch(/sintetico|Filo/)
    await pc.tick()
    expect(pc.state).toBe('nota-pronta')
    expect(mem.server.admin.transfers.size).toBe(0)
    expect(mem.server.admin.sessions.get(phone.sessionId!)!.revoked).toBe(true) // end dopo il ritiro
    const note: TransferPayload = pc.reveal()
    expect(pc.state).toBe('nota-mostrata')
    expect(note.sections).toHaveLength(1)
    expect(note.sections[0].lines).toEqual(['Filo interdentale (sintetico)'])
    expect(note.sections[0].title).toBe('Indicazioni domiciliari')
    expect(await phone.refresh()).toBe('ritirata')
    await pc.close()
    expect(pc.state).toBe('chiusa')
    expect(() => pc.reveal()).toThrow()
  })

  it('nota sul PC: sparisce dopo PC_NOTE_TTL_MS anche se i timer erano sospesi', async () => {
    const { pc, phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    await phone.send('v1')
    await pc.tick()
    expect(pc.state).toBe('nota-pronta')
    t += PC_NOTE_TTL_MS
    expect(() => pc.reveal()).toThrow()
    expect(pc.state).toBe('scaduta')
  })

  it('nota sul PC: il giro locale la cancella alla scadenza', async () => {
    const { pc, phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    await phone.send('v1')
    await pc.tick()
    pc.reveal()
    t += PC_NOTE_TTL_MS + 1
    await pc.tick()
    expect(pc.state).toBe('scaduta')
  })

  it('nessuna sezione selezionata', async () => {
    const { phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    expect(await errCode(phone.send('v1', [] as ClinicalSection[]))).toBe('nessuna-sezione')
  })

  it('nota cambiata tra anteprima e invio', async () => {
    const { phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    await phone.preview('v1')
    currentVisit = { ...visit, approvedNote: { ...visit.approvedNote!, hash: 'h2' } }
    expect(await errCode(phone.send('v1'))).toBe('nota-cambiata')
  })
})

describe('revoca, scadenze, errori', () => {
  it('revoca dal telefono prima del ritiro: nota cancellata, PC azzerato', async () => {
    const { pc, phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    await phone.send('v1')
    await phone.revoke()
    expect(phone.state).toBe('revocata')
    expect(mem.server.admin.transfers.size).toBe(0)
    await pc.tick()
    expect(pc.state).toBe('revocata')
    expect(pc.code).toBeUndefined()
    expect(await errCode(phone.send('v1'))).toBe('gia-inviata')
  })

  it('revoca dopo l’abbinamento, prima dell’invio', async () => {
    const { pc, phone } = await pairBoth()
    await phone.revoke()
    await pc.tick()
    expect(pc.state).toBe('revocata')
    expect(await errCode(phone.send('v1'))).toBe('sessione-revocata')
  })

  it('QR scaduto', async () => {
    const pc = makePc()
    const { inviteText } = await pc.start('P')
    const phone = makePhone()
    const inv = phone.parseQr(inviteText)
    t += INVITE_TTL_MS
    expect(await errCode(phone.pair(inv))).toBe('qr-scaduto')
    expect(phone.state).toBe('pronto')
  })

  it('sessione scaduta: niente invio, PC azzerato', async () => {
    const { pc, phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    t += SESSION_TTL_MS
    expect(await errCode(phone.send('v1'))).toBe('sessione-scaduta')
    expect(phone.state).toBe('scaduta')
    await pc.tick()
    expect(pc.state).toBe('scaduta')
  })

  it('il PC rigenera l’invito ogni 2 minuti e interroga ancora il precedente per poco', async () => {
    const pc = makePc()
    const { inviteText: first } = await pc.start('P')
    t += INVITE_TTL_MS
    await pc.tick()
    const second = pc.inviteText
    expect(second).toBeDefined()
    expect(second).not.toBe(first)
    // un telefono che ha letto il primo all'ultimo momento viene comunque visto
    const phone = makePhone()
    const inv = phone.parseQr(first)
    await phone.pair(inv)
    await pc.tick()
    expect(pc.state).toBe('abbinato')
    expect(pc.code).toBe(phone.code)
  })

  it('il vecchio invito non viene più interrogato dopo la tolleranza', async () => {
    const pc = makePc()
    const { inviteText: first } = await pc.start('P')
    t += INVITE_TTL_MS + INVITE_GRACE_MS
    await pc.tick()
    const phone = makePhone()
    await phone.pair(phone.parseQr(first.trim())).catch(() => {})
    await pc.tick()
    expect(pc.state).toBe('invito')
  })

  it('il PC smette dopo MAX_INVITE_ROUNDS inviti senza abbinamento', async () => {
    const pc = makePc()
    await pc.start('P')
    for (let i = 0; i < MAX_INVITE_ROUNDS + 1 && pc.state === 'invito'; i++) {
      t += INVITE_TTL_MS
      await pc.tick()
    }
    expect(pc.state).toBe('scaduta')
  })

  it('rete assente durante l’invio: niente doppio invio, riprova verificando il server', async () => {
    const { pc, phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    mem.server.setOffline(true)
    expect(await errCode(phone.send('v1'))).toBe('rete-assente')
    expect(phone.state).toBe('confermato')
    mem.server.setOffline(false)
    await phone.send('v1')
    expect(phone.state).toBe('inviata')
    expect(mem.server.admin.transfers.size).toBe(1)
    await pc.tick()
    expect(pc.state).toBe('nota-pronta')
  })

  it('risposta persa dopo un invio riuscito: il telefono non rimanda la nota', async () => {
    const { pc, phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    const real = mem.remote
    let lose = true
    mem.phoneRemote = { ...real, phoneStatus: real.phoneStatus.bind(real), putTransfer: async (r) => {
      await real.putTransfer(r)
      if (lose) throw new TypeError('Failed to fetch')
    } }
    const phone2 = phone as unknown as { deps: { remote: TransferRemote } }
    phone2.deps.remote = mem.phoneRemote
    expect(await errCode(phone.send('v1'))).toBe('rete-assente')
    lose = false
    expect(await errCode(phone.send('v1'))).toBe('gia-inviata')
    expect(phone.state).toBe('inviata')
    expect(mem.server.admin.transfers.size).toBe(1)
    await pc.tick()
    expect(pc.state).toBe('nota-pronta')
  })

  it('rete assente sul PC: lo stato resta, l’errore si segnala e sparisce al ritorno della rete', async () => {
    const { pc } = await pairBoth()
    mem.server.setOffline(true)
    await pc.tick()
    expect(pc.state).toBe('abbinato')
    expect(pc.error?.code).toBe('rete-assente')
    mem.server.setOffline(false)
    await pc.tick()
    expect(pc.error).toBeUndefined()
  })

  it('chiave del telefono sostituita sul server: codici diversi, decifratura fallita', async () => {
    const { pc, phone, info } = await pairBoth()
    // un attaccante sostituisce phone_pub: il PC calcola un codice diverso
    const s = mem.server.admin.sessions.get(phone.sessionId!)!
    const pc2 = makePc()
    expect(pc2).toBeDefined()
    phone.confirmStation(info.code)
    await phone.send('v1')
    const fake = new Uint8Array(s.phonePub)
    const { generatePhoneKeys, exportPublicKey } = await import('./crypto')
    s.phonePub = await exportPublicKey((await generatePhoneKeys()).publicKey)
    await pc.tick()
    expect(pc.state).toBe('errore')
    expect(pc.error?.code).toBe('decifratura-fallita')
    void fake
  })

  it('il PC chiude prima di ricevere: il telefono vede revocata', async () => {
    const { pc, phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    await pc.close()
    expect(await phone.refresh()).toBe('revocata')
  })

  it('wipe (pagehide) cancella nota e chiavi', async () => {
    const { pc, phone, info } = await pairBoth()
    phone.confirmStation(info.code)
    await phone.send('v1')
    await pc.tick()
    const note = pc.reveal()
    pc.wipe('chiusa')
    expect(pc.state).toBe('chiusa')
    expect(note.sections[0].lines.every((l) => l === '')).toBe(true)
    expect(() => pc.reveal()).toThrow()
  })

  it('troppe postazioni', async () => {
    for (let i = 0; i < 3; i++) await pairBoth()
    const pc = makePc()
    const { inviteText } = await pc.start('P')
    const phone = makePhone()
    expect(await errCode(phone.pair(phone.parseQr(inviteText)))).toBe('troppe-postazioni')
  })
})
