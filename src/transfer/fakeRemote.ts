/**
 * In poltrona, Fase 4 — server finto in memoria con la STESSA semantica della migrazione
 * supabase/migrations/0015_poltrona_pc.sql (provata da supabase/tests/18_poltrona.sql). Le prove gemelle sono in
 * fakeRemote.test.ts: se cambia la SQL, cambia anche qui (e viceversa).
 *
 * - `FakeTransferServer` = il database (orologio iniettabile). `server.client(user)` = un `TransferRemote` visto da
 *   un utente (telefono aal2), da un utente aal1 o da nessuno (il PC anonimo usa solo le RPC pc*).
 * - Errori come la SQL: i messaggi del server diventano `TransferError` con lo stesso codice.
 * - `server.admin` espone le righe per le prove (e per simulare un server curioso o compromesso nella QA).
 *
 * Nessuna dipendenza dal DOM: solo WebCrypto (`crypto.subtle`) per l'impronta del segreto.
 */
import type { PcPollResult, PcTakeResult, PhoneStatus, TransferRemote } from './remote'
import { MAX_CIPHERTEXT, TransferError, type TransferErrorCode } from './types'

/** Limiti della SQL (0015). */
export const FAKE_LIMITS = {
  maxActiveSessions: 3,
  maxSessionsPerDay: 300,
  maxSendsPerDay: 300,
  maxSessionMs: 15 * 60_000,
  maxPcFailures: 5,
  cleanupAfterMs: 60 * 60_000,
  minCiphertext: 20,
} as const

export interface FakeSessionRow {
  id: string
  ownerId: string
  mode: 'A'
  pcSecretHash: Uint8Array
  phonePub: Uint8Array
  createdAt: number
  expiresAt: number
  revoked: boolean
  pcSeenAt?: number
  pcFailures: number
  sentAt?: number
  takenAt?: number
}

export interface FakeTransferRow {
  id: string
  sessionId: string
  ownerId: string
  seq: number
  createdAt: number
  expiresAt: number
  ciphertext: string
}

export interface FakeUser {
  id: string
  aal: 'aal1' | 'aal2'
}

type Method = keyof TransferRemote

const iso = (ms: number) => new Date(ms).toISOString()
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const copy = (b: Uint8Array) => new Uint8Array(b)

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]
  return d === 0
}

/** Primi 16 byte di SHA-256(segreto UTF-8), come `poltrona_check`. */
export async function fakeSecretHash(secret: string): Promise<Uint8Array> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return new Uint8Array(d).slice(0, 16)
}

export class FakeTransferServer {
  readonly sessions = new Map<string, FakeSessionRow>()
  readonly transfers = new Map<string, FakeTransferRow>()
  /** owner|giorno UTC → contatori (come poltrona_usage). */
  readonly usage = new Map<string, { sessions: number; sends: number }>()
  /** Chiamate RPC/REST ricevute (metodo e id della sessione, mai segreti né testo cifrato). */
  readonly log: { method: Method; sessionId: string; at: number }[] = []
  private offline = false
  private failures: { method: Method | '*'; code: TransferErrorCode }[] = []

  readonly now: () => number

  /** `now` come funzione o `{ now }`. */
  constructor(now: (() => number) | { now?: () => number } = () => Date.now()) {
    this.now = typeof now === 'function' ? now : (now.now ?? (() => Date.now()))
  }

  /** Accesso diretto alle righe, come un amministratore del DB (prove e simulazioni di server compromesso). */
  get admin() {
    return { sessions: this.sessions, transfers: this.transfers, usage: this.usage }
  }

  /** Rete assente: ogni chiamata fallisce con `rete-assente` finché non si rimette `false`. */
  setOffline(v: boolean): void {
    this.offline = v
  }

  /** La prossima chiamata a `method` (o a qualsiasi metodo con '*') fallisce con `code`, senza effetti. */
  failNext(method: Method | '*', code: TransferErrorCode = 'errore-server'): void {
    this.failures.push({ method, code })
  }

  /** Un `TransferRemote` visto da `user` (undefined = anonimo, come il PC). */
  client(user?: FakeUser): TransferRemote {
    return new FakeClient(this, user)
  }

  /** Il telefono di `userId` (aal2 se non detto altrimenti). */
  phone(userId = 'utente-sintetico-1', aal: FakeUser['aal'] = 'aal2'): TransferRemote {
    return this.client({ id: userId, aal })
  }

  /** Un PC anonimo (solo le RPC pc*). */
  pc(): TransferRemote {
    return this.client()
  }

  /** @internal */
  enter(method: Method, sessionId: string): void {
    this.log.push({ method, sessionId, at: this.now() })
    if (this.offline) throw new TransferError('rete-assente')
    const i = this.failures.findIndex((f) => f.method === method || f.method === '*')
    if (i >= 0) {
      const [f] = this.failures.splice(i, 1)
      throw new TransferError(f.code)
    }
  }

  /** @internal Revoca + cancellazione delle note non ritirate (trigger poltrona_on_revoke). */
  revokeRow(s: FakeSessionRow): void {
    if (s.revoked) return
    s.revoked = true
    for (const [id, t] of this.transfers) if (t.sessionId === s.id) this.transfers.delete(id)
  }

  /** @internal Elimina una sessione e le sue note (on delete cascade). */
  deleteSession(id: string): void {
    this.sessions.delete(id)
    for (const [tid, t] of this.transfers) if (t.sessionId === id) this.transfers.delete(tid)
  }

  /** @internal */
  counters(owner: string): { sessions: number; sends: number } {
    const k = `${owner}|${day(this.now())}`
    let c = this.usage.get(k)
    if (!c) {
      c = { sessions: 0, sends: 0 }
      this.usage.set(k, c)
    }
    return c
  }

  /** @internal Pulizia all'inserimento di una sessione (come il trigger). */
  cleanup(): void {
    const now = this.now()
    for (const s of [...this.sessions.values()]) if (s.expiresAt < now - FAKE_LIMITS.cleanupAfterMs) this.deleteSession(s.id)
    const cutoff = day(now - 2 * 86_400_000)
    for (const k of [...this.usage.keys()]) if (k.split('|')[1] < cutoff) this.usage.delete(k)
  }

  /** @internal `poltrona_check`: la sessione se il segreto è giusto; altrimenti conta l'errore (5 → revoca). */
  async check(sessionId: string, secret: string | null | undefined): Promise<FakeSessionRow | undefined> {
    const s = this.sessions.get(sessionId)
    if (!s) return undefined
    const ok =
      typeof secret === 'string' && secret.length >= 16 && secret.length <= 64 && equalBytes(await fakeSecretHash(secret), s.pcSecretHash)
    if (!ok) {
      if (!s.revoked) {
        s.pcFailures = Math.min(s.pcFailures + 1, FAKE_LIMITS.maxPcFailures)
        if (s.pcFailures >= FAKE_LIMITS.maxPcFailures) this.revokeRow(s)
      }
      return undefined
    }
    return s
  }
}

class FakeClient implements TransferRemote {
  private readonly srv: FakeTransferServer
  private readonly user?: FakeUser

  constructor(srv: FakeTransferServer, user?: FakeUser) {
    this.srv = srv
    this.user = user
  }

  /** Telefono: utente aal2 (RLS owner). aal1 → la SQL rifiuta per RLS; anonimo → nessun permesso. */
  private phoneUser(): FakeUser {
    if (!this.user || this.user.aal !== 'aal2') throw new TransferError('non-autenticato')
    return this.user
  }

  private visible(sessionId: string): FakeSessionRow | undefined {
    const s = this.srv.sessions.get(sessionId)
    return s && this.user && this.user.aal === 'aal2' && s.ownerId === this.user.id ? s : undefined
  }

  async createSession(r: { id: string; pcSecretHash: Uint8Array; phonePub: Uint8Array; expiresAt: string }): Promise<void> {
    this.srv.enter('createSession', r.id)
    const u = this.phoneUser()
    const now = this.srv.now()
    const exp = Date.parse(r.expiresAt)
    // Il trigger fa la pulizia prima dei controlli, ma un errore annulla tutto: la si fa solo se l'inserimento passa.
    if (!Number.isFinite(exp) || exp <= now) throw new TransferError('sessione-scaduta')
    if (r.pcSecretHash.length !== 16 || r.phonePub.length !== 65 || r.phonePub[0] !== 4) throw new TransferError('qr-non-valido')
    const active = [...this.srv.sessions.values()].filter((s) => s.ownerId === u.id && !s.revoked && s.expiresAt > now)
    if (active.length >= FAKE_LIMITS.maxActiveSessions) throw new TransferError('troppe-postazioni')
    if (this.srv.counters(u.id).sessions >= FAKE_LIMITS.maxSessionsPerDay) throw new TransferError('troppe-postazioni')
    this.srv.cleanup()
    if (this.srv.sessions.has(r.id)) throw new TransferError('errore-server') // chiave primaria già usata
    this.srv.counters(u.id).sessions++
    this.srv.sessions.set(r.id, {
      id: r.id,
      ownerId: u.id,
      mode: 'A',
      pcSecretHash: copy(r.pcSecretHash),
      phonePub: copy(r.phonePub),
      createdAt: now,
      expiresAt: Math.min(exp, now + FAKE_LIMITS.maxSessionMs),
      revoked: false,
      pcFailures: 0,
    })
  }

  async putTransfer(r: { id: string; sessionId: string; seq: number; ciphertext: string }): Promise<void> {
    this.srv.enter('putTransfer', r.sessionId)
    const u = this.phoneUser()
    const now = this.srv.now()
    if (typeof r.ciphertext !== 'string' || r.ciphertext.length > MAX_CIPHERTEXT) throw new TransferError('troppo-grande')
    const s = this.srv.sessions.get(r.sessionId)
    if (!s || s.ownerId !== u.id) throw new TransferError('sessione-scaduta')
    if (s.revoked) throw new TransferError('sessione-revocata')
    if (s.expiresAt <= now) throw new TransferError('sessione-scaduta')
    if (s.sentAt !== undefined || s.takenAt !== undefined) throw new TransferError('gia-inviata')
    if (this.srv.counters(u.id).sends >= FAKE_LIMITS.maxSendsPerDay) throw new TransferError('troppe-postazioni')
    // vincoli di tabella (dopo il trigger): lunghezza minima, seq = 1, id unico
    if (r.ciphertext.length < FAKE_LIMITS.minCiphertext || r.seq !== 1 || this.srv.transfers.has(r.id)) {
      throw new TransferError('errore-server')
    }
    this.srv.counters(u.id).sends++
    s.sentAt = now
    this.srv.transfers.set(r.id, {
      id: r.id,
      sessionId: s.id,
      ownerId: u.id,
      seq: r.seq,
      createdAt: now,
      expiresAt: Math.min(now + 10 * 60_000, s.expiresAt),
      ciphertext: r.ciphertext,
    })
  }

  async revoke(sessionId: string): Promise<void> {
    this.srv.enter('revoke', sessionId)
    this.phoneUser()
    const s = this.visible(sessionId)
    if (s) this.srv.revokeRow(s) // sessione altrui o inesistente: nessuna riga, nessun errore (come PostgREST)
  }

  async phoneStatus(sessionId: string): Promise<PhoneStatus | null> {
    this.srv.enter('phoneStatus', sessionId)
    if (!this.user) throw new TransferError('non-autenticato') // anon: nessun permesso sulla funzione
    const s = this.visible(sessionId) // aal1 o sessione altrui: null (RLS)
    if (!s) return null
    const now = this.srv.now()
    const pending = [...this.srv.transfers.values()].filter((t) => t.sessionId === s.id && t.expiresAt > now).length
    const out: PhoneStatus = { revoked: s.revoked, expiresAt: iso(s.expiresAt), pending }
    if (s.pcSeenAt !== undefined) out.pcSeenAt = iso(s.pcSeenAt)
    if (s.takenAt !== undefined) out.takenAt = iso(s.takenAt)
    return out
  }

  async pcPoll(sessionId: string, secret: string): Promise<PcPollResult> {
    this.srv.enter('pcPoll', sessionId)
    if (!this.srv.sessions.has(sessionId)) return { status: 'waiting' }
    const s = await this.srv.check(sessionId, secret)
    const now = this.srv.now()
    if (!s || s.revoked || s.expiresAt <= now) return { status: 'gone' }
    s.pcSeenAt = now
    const pending = [...this.srv.transfers.values()]
      .filter((t) => t.sessionId === sessionId && t.expiresAt > now)
      .sort((a, b) => a.seq - b.seq)
      .map((t) => ({ id: t.id, seq: t.seq }))
    return { status: 'paired', phonePub: copy(s.phonePub), expiresAt: iso(s.expiresAt), pending }
  }

  async pcTake(sessionId: string, secret: string, transferId: string): Promise<PcTakeResult> {
    this.srv.enter('pcTake', sessionId)
    const s = await this.srv.check(sessionId, secret)
    const now = this.srv.now()
    if (!s || s.revoked || s.expiresAt <= now) return { status: 'gone' }
    const t = this.srv.transfers.get(transferId)
    if (!t || t.sessionId !== sessionId || t.expiresAt <= now) return { status: 'used' }
    this.srv.transfers.delete(transferId)
    s.takenAt = now
    s.pcSeenAt = now
    return { status: 'ok', seq: t.seq, ciphertext: t.ciphertext }
  }

  async pcEnd(sessionId: string, secret: string): Promise<void> {
    this.srv.enter('pcEnd', sessionId)
    const s = await this.srv.check(sessionId, secret)
    if (s) this.srv.revokeRow(s)
  }
}

/** Scorciatoia: server finto con un solo utente aal2. `remote` per il telefono, `pc` anonimo. */
export function createFakeRemote(opts: { now?: () => number; userId?: string } = {}) {
  const server = new FakeTransferServer(opts.now)
  const user: FakeUser = { id: opts.userId ?? 'utente-sintetico-1', aal: 'aal2' }
  return { server, remote: server.client(user), pc: server.client() }
}

/** Server finto (per gli adattatori): `server.phone(utente)`, `server.pc()`, `server.admin`. */
export function createFakeServer(opts: { now?: () => number } = {}): FakeTransferServer {
  return new FakeTransferServer(opts.now)
}
