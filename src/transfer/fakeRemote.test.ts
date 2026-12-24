/**
 * Prove gemelle di supabase/tests/18_poltrona.sql sul server finto: stessa semantica, stessi esiti.
 * Solo dati sintetici.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { FAKE_LIMITS, FakeTransferServer, fakeSecretHash, type FakeUser } from './fakeRemote'
import type { TransferRemote } from './remote'
import { TransferError, type TransferErrorCode } from './types'

const A: FakeUser = { id: 'utente-a', aal: 'aal2' }
const B: FakeUser = { id: 'utente-b', aal: 'aal2' }
const SEC = 'segreto-sintetico-pc-0001'
const T0 = Date.parse('2026-12-22T09:00:00Z')
const MIN = 60_000

const pub = (n = 1) => {
  const b = new Uint8Array(65).fill(n)
  b[0] = 4
  return b
}

async function code(p: Promise<unknown>): Promise<TransferErrorCode | ''> {
  try {
    await p
    return ''
  } catch (e) {
    if (e instanceof TransferError) return e.code
    throw e
  }
}

let clock: number
let srv: FakeTransferServer
let a: TransferRemote
let b: TransferRemote
let pc: TransferRemote

async function newSession(r: TransferRemote, id: string, minutes = 10, secret = SEC) {
  return code(r.createSession({ id, pcSecretHash: await fakeSecretHash(secret), phonePub: pub(), expiresAt: new Date(clock + minutes * MIN).toISOString() }))
}
const put = (r: TransferRemote, id: string, sessionId: string, len = 100, seq = 1) =>
  code(r.putTransfer({ id, sessionId, seq, ciphertext: 'A'.repeat(len) }))

beforeEach(() => {
  clock = T0
  srv = new FakeTransferServer(() => clock)
  a = srv.client(A)
  b = srv.client(B)
  pc = srv.client()
})

describe('server finto = SQL 0015', () => {
  it('anonimo: niente operazioni del telefono; poll su sessione non creata → waiting', async () => {
    expect(await newSession(pc, 's0')).toBe('non-autenticato')
    expect(await code(pc.phoneStatus('s0'))).toBe('non-autenticato')
    expect(await code(pc.revoke('s0'))).toBe('non-autenticato')
    expect(await pc.pcPoll('s0', 'qualsiasi-segreto-xx')).toEqual({ status: 'waiting' })
  })

  it('aal1 rifiutato: non crea sessioni, non legge lo stato', async () => {
    const a1 = srv.client({ id: A.id, aal: 'aal1' })
    expect(await newSession(a1, 's1')).toBe('non-autenticato')
    expect(srv.sessions.size).toBe(0)
    expect(await newSession(a, 's1')).toBe('')
    expect(await a1.phoneStatus('s1')).toBeNull()
  })

  it('flusso normale: crea, poll, carica, ritira una volta, taken_at, end', async () => {
    expect(await newSession(a, 's1')).toBe('')
    const row = srv.sessions.get('s1')!
    expect(row).toMatchObject({ mode: 'A', revoked: false, pcFailures: 0 })
    expect(row.takenAt === undefined && row.sentAt === undefined).toBe(true)
    expect(row.expiresAt - row.createdAt).toBeLessThanOrEqual(FAKE_LIMITS.maxSessionMs)
    expect((await a.phoneStatus('s1'))!.pcSeenAt).toBeUndefined()

    const p = await pc.pcPoll('s1', SEC)
    expect(p.status).toBe('paired')
    if (p.status === 'paired') {
      expect(p.phonePub).toEqual(pub())
      expect(p.pending).toEqual([])
    }
    expect((await a.phoneStatus('s1'))!.pcSeenAt).toBeDefined()

    expect(await put(a, 't1', 's1')).toBe('')
    expect((await a.phoneStatus('s1'))!.pending).toBe(1)
    expect(await put(a, 't2', 's1')).toBe('gia-inviata')

    const p2 = await pc.pcPoll('s1', SEC)
    expect(p2).toMatchObject({ status: 'paired', pending: [{ id: 't1', seq: 1 }] })
    expect(JSON.stringify(p2)).not.toContain('AAAA') // il poll non porta il testo cifrato

    clock += 1000
    expect(await pc.pcTake('s1', SEC, 't1')).toEqual({ status: 'ok', seq: 1, ciphertext: 'A'.repeat(100) })
    expect(await pc.pcTake('s1', SEC, 't1')).toEqual({ status: 'used' })
    expect(await pc.pcTake('s1', SEC, 'inesistente')).toEqual({ status: 'used' })
    expect(srv.transfers.size).toBe(0)
    expect(srv.sessions.get('s1')!.takenAt).toBe(clock)
    const st = (await a.phoneStatus('s1'))!
    expect(st).toMatchObject({ revoked: false, pending: 0, takenAt: new Date(clock).toISOString() })
    expect(await put(a, 't3', 's1')).toBe('gia-inviata')

    await pc.pcEnd('s1', SEC)
    expect(await pc.pcPoll('s1', SEC)).toEqual({ status: 'gone' })
    expect((await a.phoneStatus('s1'))!.revoked).toBe(true)
  })

  it('isolamento tra utenti', async () => {
    expect(await newSession(a, 's1')).toBe('')
    expect(await b.phoneStatus('s1')).toBeNull()
    expect(await put(b, 'tb', 's1')).toBe('sessione-scaduta')
    await b.revoke('s1')
    expect(srv.sessions.get('s1')!.revoked).toBe(false)
    expect(await newSession(b, 's1')).toBe('errore-server') // id già usato da A
    expect(srv.sessions.get('s1')!.ownerId).toBe(A.id)
  })

  it('segreto sbagliato → gone; 5 errori → revoca e nota cancellata', async () => {
    await newSession(a, 's2')
    expect(await put(a, 't10', 's2')).toBe('')
    expect(await pc.pcPoll('s2', 'segreto-sbagliato-000001')).toEqual({ status: 'gone' })
    expect(await pc.pcTake('s2', 'segreto-sbagliato-000002', 't10')).toEqual({ status: 'gone' })
    expect(await pc.pcPoll('s2', null as unknown as string)).toEqual({ status: 'gone' })
    expect((await pc.pcPoll('s2', SEC)).status).toBe('paired')
    expect(srv.sessions.get('s2')).toMatchObject({ pcFailures: 3, revoked: false })
    await pc.pcEnd('s2', 'segreto-sbagliato-000004')
    expect(await pc.pcPoll('s2', 'x')).toEqual({ status: 'gone' })
    expect(srv.sessions.get('s2')).toMatchObject({ pcFailures: 5, revoked: true })
    expect([...srv.transfers.values()].filter((t) => t.sessionId === 's2')).toEqual([])
    expect(await pc.pcPoll('s2', SEC)).toEqual({ status: 'gone' })
    expect(await pc.pcTake('s2', SEC, 't10')).toEqual({ status: 'gone' })
  })

  it('revoca dal telefono: la nota non ritirata sparisce', async () => {
    await newSession(a, 's3')
    await put(a, 't20', 's3')
    await a.revoke('s3')
    expect(srv.transfers.size).toBe(0)
    expect(await put(a, 't21', 's3')).toBe('sessione-revocata')
    expect(await pc.pcTake('s3', SEC, 't20')).toEqual({ status: 'gone' })
  })

  it('scadenza: poll e take → gone; mai oltre 15 minuti, mai nel passato; campi del server non forzabili', async () => {
    await newSession(a, 's4')
    await put(a, 't30', 's4')
    expect(srv.transfers.get('t30')!.expiresAt).toBeLessThanOrEqual(srv.sessions.get('s4')!.expiresAt)
    clock += 10 * MIN
    expect(await pc.pcPoll('s4', SEC)).toEqual({ status: 'gone' })
    expect(await pc.pcTake('s4', SEC, 't30')).toEqual({ status: 'gone' })
    expect(await put(a, 't31', 's5')).toBe('sessione-scaduta')

    expect(await newSession(a, 's6', 600)).toBe('')
    expect(srv.sessions.get('s6')!.expiresAt).toBe(clock + 15 * MIN)
    expect(await newSession(a, 's7', -1)).toBe('sessione-scaduta')
    expect(await code(a.createSession({ id: 's8', pcSecretHash: new Uint8Array(2), phonePub: pub(), expiresAt: new Date(clock + MIN).toISOString() }))).toBe('qr-non-valido')
    const compressed = pub()
    compressed[0] = 2
    expect(await code(a.createSession({ id: 's8', pcSecretHash: new Uint8Array(16), phonePub: compressed, expiresAt: new Date(clock + MIN).toISOString() }))).toBe('qr-non-valido')
    const forced = { id: 's8', pcSecretHash: new Uint8Array(16), phonePub: pub(), expiresAt: new Date(clock + MIN).toISOString(), revoked: true, takenAt: 1, pcFailures: 4 }
    expect(await code(a.createSession(forced))).toBe('')
    expect(srv.sessions.get('s8')).toMatchObject({ revoked: false, pcFailures: 0 })
    expect(srv.sessions.get('s8')!.takenAt).toBeUndefined()
  })

  it('limiti: 3 attive per utente, 64 KB, seq = 1, 300 invii e 300 abbinamenti al giorno', async () => {
    for (const id of ['x1', 'x2', 'x3']) expect(await newSession(a, id)).toBe('')
    expect(await newSession(a, 'x4')).toBe('troppe-postazioni')
    await a.revoke('x1')
    expect(await newSession(a, 'x4')).toBe('')
    expect(await newSession(b, 'y1')).toBe('')
    expect(await put(b, 'ty', 'y1', 65_537)).toBe('troppo-grande')
    expect(await put(b, 'ty', 'y1', 10)).toBe('errore-server')
    expect(await put(b, 'ty', 'y1', 100, 2)).toBe('errore-server')
    expect(await put(b, 'ty', 'y1', 65_536)).toBe('')
    srv.counters(B.id).sends = 300
    expect(await newSession(b, 'y2')).toBe('')
    expect(await put(b, 'ty2', 'y2')).toBe('troppe-postazioni')
    srv.counters(B.id).sessions = 300
    await b.revoke('y1')
    await b.revoke('y2')
    expect(await newSession(b, 'y3')).toBe('troppe-postazioni')
    // un errore non lascia effetti: il contatore non sale
    expect(srv.counters(B.id).sessions).toBe(300)
  })

  it('il contatore degli invii sopravvive al ritiro (le righe si cancellano)', async () => {
    await newSession(a, 'c1')
    await put(a, 'tc', 'c1')
    await pc.pcTake('c1', SEC, 'tc')
    expect(srv.counters(A.id).sends).toBe(1)
  })

  it('pulizia: sessioni scadute da più di un\'ora cancellate (con le note) al primo inserimento riuscito', async () => {
    await newSession(a, 'old')
    await put(a, 'told', 'old')
    clock += 10 * MIN + 61 * MIN
    expect(srv.sessions.has('old')).toBe(true)
    expect(await newSession(b, 'new')).toBe('')
    expect(srv.sessions.has('old')).toBe(false)
    expect(srv.transfers.has('told')).toBe(false)
  })

  it('rete assente e guasti iniettati: nessun effetto', async () => {
    srv.setOffline(true)
    expect(await newSession(a, 'n1')).toBe('rete-assente')
    expect(await code(pc.pcPoll('n1', SEC))).toBe('rete-assente')
    srv.setOffline(false)
    srv.failNext('createSession')
    expect(await newSession(a, 'n1')).toBe('errore-server')
    expect(srv.sessions.size).toBe(0)
    expect(await newSession(a, 'n1')).toBe('')
    expect(srv.log.map((l) => l.method)).toContain('pcPoll')
    expect(JSON.stringify(srv.log)).not.toContain(SEC)
  })

  it('le righe conservano copie: il chiamante non può alterare il server dopo la chiamata', async () => {
    const key = pub(7)
    await a.createSession({ id: 'k', pcSecretHash: await fakeSecretHash(SEC), phonePub: key, expiresAt: new Date(clock + MIN).toISOString() })
    key[5] = 0
    const p = await pc.pcPoll('k', SEC)
    expect(p.status === 'paired' && p.phonePub[5]).toBe(7)
  })
})
