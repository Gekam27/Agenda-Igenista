/**
 * In poltrona, Fase 4 — lato PC del trasferimento (pagina pc.html, senza account).
 *
 * - Tutto in memoria: chiavi (privata non esportabile), segreto, nota. Niente storage, niente cookie, niente token.
 * - Invito rigenerato ogni INVITE_TTL_MS con chiavi nuove finché nessun telefono si abbina; l'invito precedente resta
 *   interrogato per INVITE_GRACE_MS (un telefono che l'ha letto all'ultimo secondo non resta appeso).
 * - Polling ogni PC_POLL_MS; un solo ritiro (take), poi `end` della sessione.
 * - La nota resta in memoria al massimo PC_NOTE_TTL_MS dall'arrivo; `reveal()` la consegna alla UI solo su richiesta.
 * - Le scadenze si controllano anche con l'orologio a ogni giro (i timer possono essere sospesi).
 */
import { generatePcIdentity, openPayload, sasCode } from './crypto'
import { equalBytes } from './encoding'
import type { TransferRemote } from './remote'
import { INVITE_TTL_MS, PC_NOTE_TTL_MS, PC_POLL_MS, SESSION_TTL_MS, TransferError, asTransferError, type PcState, type TransferPayload } from './types'

/** Un invito appena sostituito resta valido ancora per questo tempo. */
export const INVITE_GRACE_MS = 30_000
/** Dopo tanti inviti senza abbinamento la pagina si ferma (niente polling infinito): 15 × 2 min = 30 min. */
export const MAX_INVITE_ROUNDS = 15

type TimerHandle = unknown

export interface PcReceiverDeps {
  remote: TransferRemote
  now(): number
  setTimer(fn: () => void, ms: number): TimerHandle
  clearTimer(h: TimerHandle): void
}

type Listener = (s: PcState, e?: TransferError) => void

interface Identity {
  sessionId: string
  secret: string
  keyPair: CryptoKeyPair
  pcPub: Uint8Array
  inviteText: string
  createdAt: number
}

interface Paired extends Omit<Identity, 'keyPair'> {
  /** Tolta subito dopo il ritiro. */
  keyPair?: CryptoKeyPair
  phonePub: Uint8Array
  code: string
  expiresAt: number
}

const TERMINAL: readonly PcState[] = ['chiusa', 'scaduta', 'revocata', 'errore']

export class PcReceiver {
  private readonly deps: PcReceiverDeps
  private listeners = new Set<Listener>()
  private _state: PcState = 'invito'
  private _error?: TransferError
  private label = ''
  private identities: Identity[] = []
  private paired?: Paired
  private payload?: TransferPayload
  private noteDeadline = 0
  private inviteRounds = 0
  private timer?: TimerHandle
  private busy = false
  private generation = 0
  private ended = false

  constructor(deps: PcReceiverDeps) {
    this.deps = deps
  }

  get state(): PcState {
    return this._state
  }
  get error(): TransferError | undefined {
    return this._error
  }
  /** Codice di 6 cifre, dopo l'abbinamento. */
  get code(): string | undefined {
    return this.paired?.code
  }
  /** Testo dell'invito corrente (per il QR), solo nello stato 'invito'. */
  get inviteText(): string | undefined {
    return this._state === 'invito' ? this.identities[this.identities.length - 1]?.inviteText : undefined
  }
  /** Scadenza dell'invito corrente (ms epoch). */
  get inviteExpiresAt(): number | undefined {
    const cur = this.identities[this.identities.length - 1]
    return this._state === 'invito' && cur ? cur.createdAt + INVITE_TTL_MS : undefined
  }
  /** Scadenza della sessione abbinata, o della nota se arrivata (ms epoch). */
  get expiresAt(): number | undefined {
    if (this.payload) return this.noteDeadline
    return this.paired?.expiresAt
  }
  get stationLabel(): string {
    return this.label
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private set(s: PcState, e?: TransferError): void {
    this._state = s
    this._error = e
    for (const fn of [...this.listeners]) fn(s, e)
  }

  /** Prepara il primo invito e avvia il polling. Si può richiamare dopo uno stato finale per ricominciare. */
  async start(label: string): Promise<{ inviteText: string }> {
    this.clearAll()
    const gen = ++this.generation
    this.label = label
    this.inviteRounds = 0
    this.ended = false
    const id = await this.newIdentity()
    if (gen !== this.generation) throw new TransferError('sessione-revocata')
    this.identities = [id]
    this.set('invito')
    this.schedule()
    return { inviteText: id.inviteText }
  }

  private async newIdentity(): Promise<Identity> {
    const now = this.deps.now()
    const { invite, inviteText, secret, keyPair } = await generatePcIdentity(this.label, now)
    this.label = invite.label
    return { sessionId: invite.sessionId, secret, keyPair, pcPub: invite.pcPub, inviteText, createdAt: now }
  }

  private schedule(): void {
    if (this.timer !== undefined) this.deps.clearTimer(this.timer)
    const gen = this.generation
    this.timer = this.deps.setTimer(() => {
      this.timer = undefined
      if (gen !== this.generation) return
      void this.tick()
        .catch((e) => {
          if (gen === this.generation) this.set(this._state, asTransferError(e))
        })
        .finally(() => {
        if (gen === this.generation && !TERMINAL.includes(this._state)) this.schedule()
      })
    }, PC_POLL_MS)
  }

  /**
   * Un giro: scadenze locali, rotazione dell'invito, polling, ritiro. Pubblico per i test e per `visibilitychange`
   * (dopo una sospensione la pagina controlla subito).
   */
  async tick(): Promise<void> {
    if (this.busy || TERMINAL.includes(this._state)) return
    this.busy = true
    const gen = this.generation
    try {
      const now = this.deps.now()
      if (this.payload) {
        if (now >= this.noteDeadline) this.wipe('scaduta')
        return
      }
      if (this.paired) {
        if (now >= this.paired.expiresAt) return this.wipe('scaduta')
        await this.pollPaired(gen)
        return
      }
      await this.rotate(now, gen)
      if (gen !== this.generation) return
      await this.pollInvites(gen)
    } finally {
      if (gen === this.generation) this.busy = false
    }
  }

  private async rotate(now: number, gen: number): Promise<void> {
    this.identities = this.identities.filter((i) => now < i.createdAt + INVITE_TTL_MS + INVITE_GRACE_MS)
    const cur = this.identities[this.identities.length - 1]
    if (cur && now < cur.createdAt + INVITE_TTL_MS) return
    if (++this.inviteRounds >= MAX_INVITE_ROUNDS) return this.wipe('scaduta')
    const id = await this.newIdentity()
    if (gen !== this.generation) return
    this.identities.push(id)
    this.set('invito')
  }

  private async pollInvites(gen: number): Promise<void> {
    for (const id of [...this.identities].reverse()) {
      let r
      try {
        r = await this.deps.remote.pcPoll(id.sessionId, id.secret)
      } catch (e) {
        if (gen === this.generation) this.set(this._state, asTransferError(e))
        return
      }
      if (gen !== this.generation) return
      if (r.status === 'waiting') continue
      if (r.status === 'gone') {
        // invito letto e poi chiuso (revoca dal telefono prima dell'abbinamento, segreto sbagliato…): invito nuovo
        this.identities = this.identities.filter((i) => i !== id)
        if (!this.identities.length) {
          const fresh = await this.newIdentity()
          if (gen !== this.generation) return
          this.identities = [fresh]
          this.set('invito')
        }
        continue
      }
      const code = await sasCode(id.sessionId, id.pcPub, r.phonePub)
      if (gen !== this.generation) return
      // Scadenza in tempo locale: l'orologio del PC può essere sfasato rispetto al server (QA4 D2). La scadenza vera la
      // fa rispettare il server (poll → gone); qui un tetto prudente, mai una scadenza già passata per colpa dell'orologio.
      const now = this.deps.now()
      const srv = Date.parse(r.expiresAt) || 0
      const expiresAt = srv > now ? Math.min(srv, now + SESSION_TTL_MS) : now + SESSION_TTL_MS
      this.paired = { ...id, phonePub: r.phonePub, code, expiresAt }
      // gli altri inviti non servono più: le loro chiavi si buttano
      this.identities = []
      this.set('abbinato')
      if (r.pending.length) await this.takeFirst(r.pending, gen)
      return
    }
    if (this._error) this.set(this._state)
  }

  private async pollPaired(gen: number): Promise<void> {
    const p = this.paired!
    let r
    try {
      r = await this.deps.remote.pcPoll(p.sessionId, p.secret)
    } catch (e) {
      if (gen === this.generation) this.set(this._state, asTransferError(e))
      return
    }
    if (gen !== this.generation) return
    if (r.status === 'gone') return this.wipe(this.deps.now() >= p.expiresAt ? 'scaduta' : 'revocata')
    if (r.status === 'waiting') return this.wipe('revocata') // la sessione non esiste più
    if (!equalBytes(r.phonePub, p.phonePub)) return this.fatal(new TransferError('decifratura-fallita'))
    if (this._error) this.set(this._state)
    if (r.pending.length) await this.takeFirst(r.pending, gen)
  }

  private async takeFirst(pending: { id: string; seq: number }[], gen: number): Promise<void> {
    const p = this.paired!
    const item = [...pending].sort((a, b) => a.seq - b.seq)[0]
    let r
    try {
      r = await this.deps.remote.pcTake(p.sessionId, p.secret, item.id)
    } catch (e) {
      // esito sconosciuto: al prossimo giro la nota è ancora in attesa oppure risulta ritirata (used)
      if (gen === this.generation) this.set(this._state, asTransferError(e))
      return
    }
    if (gen !== this.generation) return
    if (r.status === 'gone') return this.wipe('revocata')
    if (r.status === 'used') return this.fatal(new TransferError('errore-server', 'La nota risulta già ritirata.'))
    let payload: TransferPayload
    try {
      if (!p.keyPair) throw new TransferError('decifratura-fallita')
      payload = await openPayload(r.ciphertext, {
        pcKeys: p.keyPair,
        phonePub: p.phonePub,
        sessionId: p.sessionId,
        transferId: item.id,
        seq: r.seq,
      })
    } catch (e) {
      return this.fatal(asTransferError(e))
    }
    if (gen !== this.generation) return
    await this.end()
    // "Annulla" o chiusura durante la chiusura della sessione: la pagina resta chiusa, la nota non si mostra.
    if (gen !== this.generation) return
    this.payload = payload
    this.noteDeadline = this.deps.now() + PC_NOTE_TTL_MS
    // la chiave privata non serve più
    this.paired = { ...p, keyPair: undefined, secret: '' }
    this.set('nota-pronta')
  }

  private async end(): Promise<void> {
    const p = this.paired
    if (!p || this.ended || !p.secret) return
    this.ended = true
    await this.deps.remote.pcEnd(p.sessionId, p.secret).catch(() => {})
  }

  private fatal(e: TransferError): void {
    void this.end()
    this.clearAll()
    this.generation++
    this.set('errore', e)
  }

  /** Consegna la nota alla UI (solo dopo il clic su "Mostra nota"). */
  reveal(): TransferPayload {
    if ((this._state !== 'nota-pronta' && this._state !== 'nota-mostrata') || !this.payload) {
      throw new TransferError('nota-non-approvata', 'Nessuna nota da mostrare.')
    }
    if (this.deps.now() >= this.noteDeadline) {
      this.wipe('scaduta')
      throw new TransferError('sessione-scaduta')
    }
    if (this._state !== 'nota-mostrata') this.set('nota-mostrata')
    return this.payload
  }

  /** "Ho finito" / "Chiudi": fine della sessione sul server (se ancora aperta) e azzeramento. */
  async close(): Promise<void> {
    const p = this.paired
    const endIt = !!(p && p.secret && !this.ended)
    this.ended = true
    this.wipe('chiusa')
    // inviti non abbinati: il server non li conosce, non c'è niente da chiudere
    if (endIt) await this.deps.remote.pcEnd(p!.sessionId, p!.secret).catch(() => {})
  }

  /** Cancella tutto dalla memoria: chiavi, segreti, nota, timer. Per pagehide, scadenza, revoca. */
  wipe(reason: PcState): void {
    const p = this.paired
    if (p && p.secret && !this.ended && reason === 'chiusa') {
      // best effort: la sessione si chiude anche sul server
      this.ended = true
      void this.deps.remote.pcEnd(p.sessionId, p.secret).catch(() => {})
    }
    this.clearAll()
    this.generation++
    this.set(reason)
  }

  private clearAll(): void {
    if (this.timer !== undefined) this.deps.clearTimer(this.timer)
    this.timer = undefined
    this.identities = []
    this.paired = undefined
    if (this.payload) {
      for (const s of this.payload.sections) s.lines.fill('')
      this.payload.patient.initials = ''
    }
    this.payload = undefined
    this.noteDeadline = 0
    this.busy = false
  }
}
