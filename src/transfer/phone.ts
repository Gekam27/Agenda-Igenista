/**
 * In poltrona, Fase 4 — lato telefono del trasferimento (modalità A: un abbinamento, una nota, un invio).
 *
 * Sequenza: parseQr → pair (crea la sessione sul server, calcola il codice) → confirmStation (stesso codice sul PC)
 * → preview → send (una sola volta) → refresh (ritirata/scaduta/revocata) · revoke in ogni momento.
 * La nota si costruisce SOLO da `Visit.approvedNote` (buildTransferPayload): mai sedute, bozze o appunti personali.
 */
import type { ClinicalSection, Patient, Visit } from '../data/types'
import type { ApprovalStatus } from '../domain/chair/organize/types'
import { exportPublicKey, generatePhoneKeys, importPublicKey, parseInvite, sasCode, sealPayload } from './crypto'
import { buildTransferPayload } from './payload'
import type { TransferRemote } from './remote'
import { SESSION_TTL_MS, TransferError, asTransferError, type PcInvite, type PhoneState, type TransferPayload } from './types'

export { asTransferError } from './types'

export type BuildPayload = (input: {
  visit: Visit
  patient: Patient
  sections?: readonly ClinicalSection[]
  now: Date
  status?: Pick<ApprovalStatus, 'state'>
}) => TransferPayload

/** Visita da inviare; `status` = stato dell'approvazione calcolato con la seduta, se disponibile. */
export interface LoadedVisit {
  visit: Visit
  patient: Patient
  status?: Pick<ApprovalStatus, 'state'>
}

export interface PhoneTransferDeps {
  remote: TransferRemote
  now(): number
  newId(): string
  loadVisit(id: string): Promise<LoadedVisit>
  /** Costruzione della nota (predefinita: buildTransferPayload di payload.ts, SOLO dalla nota approvata). */
  buildPayload?: BuildPayload
}

type Listener = (s: PhoneState, e?: TransferError) => void

interface Pairing {
  invite: PcInvite
  /** Tolta dopo ritiro, revoca o scadenza. */
  keys?: CryptoKeyPair
  phonePub: Uint8Array
  code: string
  expiresAt: number
}

export class PhoneTransfer {
  private readonly deps: PhoneTransferDeps
  private listeners = new Set<Listener>()
  private _state: PhoneState = 'pronto'
  private _error?: TransferError
  private pairing?: Pairing
  private confirmed = false
  private sent = false
  /** Invio partito ma esito sconosciuto (rete caduta): prima di riprovare si controlla il server. */
  private inFlight?: { transferId: string }
  /** Un send() in corso: un secondo tocco su Invia non cambia lo stato (QA4 D1). */
  private sending = false
  /** Chiavi di un abbinamento con esito sconosciuto (risposta persa): il nuovo tentativo riusa le stesse (QA4 D3). */
  private pendingPair?: { sessionId: string; keys: CryptoKeyPair; phonePub: Uint8Array }
  private previewHash = new Map<string, string>()

  constructor(deps: PhoneTransferDeps) {
    this.deps = deps
  }

  get state(): PhoneState {
    return this._state
  }
  get error(): TransferError | undefined {
    return this._error
  }
  /** Codice di verifica calcolato (dopo pair). */
  get code(): string | undefined {
    return this.pairing?.code
  }
  get sessionId(): string | undefined {
    return this.pairing?.invite.sessionId
  }
  get expiresAt(): number | undefined {
    return this.pairing?.expiresAt
  }
  get stationConfirmed(): boolean {
    return this.confirmed
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private set(s: PhoneState, e?: TransferError): void {
    this._state = s
    this._error = e
    for (const fn of [...this.listeners]) fn(s, e)
  }

  private fail(e: unknown, keep?: PhoneState): never {
    const err = asTransferError(e)
    this.set(keep ?? 'errore', err)
    throw err
  }

  private async build(visitId: string, sections?: readonly ClinicalSection[]): Promise<TransferPayload> {
    const { visit, patient, status } = await this.deps.loadVisit(visitId)
    return (this.deps.buildPayload ?? buildTransferPayload)({ visit, patient, sections, status, now: new Date(this.deps.now()) })
  }

  parseQr(text: string): PcInvite {
    return parseInvite(text, this.deps.now())
  }

  /** Abbina il telefono alla postazione del QR: crea la sessione sul server e calcola il codice di 6 cifre. */
  async pair(invite: PcInvite): Promise<{ code: string; label: string; expiresAt: number }> {
    if (this.pairing) throw new TransferError('gia-inviata', 'Questo collegamento è già abbinato: ricomincia per un’altra postazione.')
    if (invite.expiresAt <= this.deps.now()) this.fail(new TransferError('qr-scaduto'), 'pronto')
    this.set('abbinamento')
    try {
      await importPublicKey(invite.pcPub) // punto valido sulla curva, altrimenti qr-non-valido
      const retry = this.pendingPair?.sessionId === invite.sessionId ? this.pendingPair : undefined
      const keys = retry?.keys ?? (await generatePhoneKeys())
      const phonePub = retry?.phonePub ?? (await exportPublicKey(keys.publicKey))
      this.pendingPair = { sessionId: invite.sessionId, keys, phonePub }
      const expiresAt = this.deps.now() + SESSION_TTL_MS
      try {
        await this.deps.remote.createSession({
          id: invite.sessionId,
          pcSecretHash: invite.secretHash,
          phonePub,
          expiresAt: new Date(expiresAt).toISOString(),
        })
      } catch (e) {
        // Risposta persa al tentativo precedente: la sessione esiste già, è nostra (RLS) e ha la nostra chiave
        // (riusata). Se è ancora valida si prosegue; altrimenti l'errore resta.
        if (!retry || asTransferError(e).code === 'rete-assente') throw e
        const st = await this.deps.remote.phoneStatus(invite.sessionId).catch(() => null)
        if (!st || st.revoked || Date.parse(st.expiresAt) <= this.deps.now()) throw e
      }
      this.pendingPair = undefined
      const code = await sasCode(invite.sessionId, invite.pcPub, phonePub)
      this.pairing = { invite, keys, phonePub, code, expiresAt }
      this.set('abbinato')
      return { code, label: invite.label, expiresAt }
    } catch (e) {
      this.fail(e, 'pronto')
    }
  }

  /** Conferma esplicita della postazione: il codice deve essere quello calcolato. */
  confirmStation(code: string): void {
    const p = this.pairing
    if (!p || this._state === 'revocata' || this._state === 'scaduta') throw new TransferError('codice-non-confermato')
    if (code.replace(/\D/g, '') !== p.code) throw new TransferError('codice-non-confermato')
    this.confirmed = true
    if (this._state === 'abbinato') this.set('confermato')
  }

  private checkLive(): Pairing {
    const p = this.pairing
    if (this._state === 'revocata') throw new TransferError('sessione-revocata')
    if (!p) throw new TransferError('codice-non-confermato')
    if (p.expiresAt <= this.deps.now()) {
      this.set('scaduta')
      throw new TransferError('sessione-scaduta')
    }
    return p
  }

  /** Anteprima di ciò che parte: solo la nota approvata (sezioni intere selezionabili). */
  async preview(visitId: string, sections?: readonly ClinicalSection[]): Promise<TransferPayload> {
    const p = await this.build(visitId, sections)
    this.previewHash.set(visitId, p.noteHash)
    return p
  }

  /** Cifra e carica la nota. Una sola volta per collegamento (gia-inviata). */
  async send(visitId: string, sections?: readonly ClinicalSection[]): Promise<{ sentAt: string }> {
    if (this.sent || this.sending) throw new TransferError('gia-inviata')
    this.sending = true
    try {
      return await this.sendOnce(visitId, sections)
    } finally {
      this.sending = false
    }
  }

  private async sendOnce(visitId: string, sections?: readonly ClinicalSection[]): Promise<{ sentAt: string }> {
    const p = this.checkLive()
    const keys = p.keys
    if (!keys) throw new TransferError('sessione-revocata')
    if (!this.confirmed) throw new TransferError('codice-non-confermato')
    const before = this._state
    // Un invio precedente con esito sconosciuto: se la nota è sul server (o già ritirata) non si rimanda.
    if (this.inFlight) {
      const st = await this.deps.remote.phoneStatus(p.invite.sessionId).catch((e) => this.fail(e, before))
      if (st && (st.pending > 0 || st.takenAt)) {
        this.sent = true
        this.inFlight = undefined
        this.set(st.takenAt ? 'ritirata' : 'inviata')
        throw new TransferError('gia-inviata')
      }
      if (!st || st.revoked) return this.fail(new TransferError(st ? 'sessione-revocata' : 'sessione-scaduta'), st ? 'revocata' : 'scaduta')
    }
    const payload = await this.build(visitId, sections)
    const seen = this.previewHash.get(visitId)
    if (seen && seen !== payload.noteHash) throw new TransferError('nota-cambiata')
    this.set('invio')
    const transferId = this.inFlight?.transferId ?? this.deps.newId()
    try {
      const ciphertext = await sealPayload(payload, {
        pcPub: p.invite.pcPub,
        phoneKeys: keys,
        sessionId: p.invite.sessionId,
        transferId,
        seq: 1,
      })
      this.inFlight = { transferId }
      await this.deps.remote.putTransfer({ id: transferId, sessionId: p.invite.sessionId, seq: 1, ciphertext })
    } catch (e) {
      const err = asTransferError(e)
      if (err.code !== 'rete-assente') this.inFlight = undefined
      this.fail(err, err.code === 'sessione-revocata' ? 'revocata' : err.code === 'sessione-scaduta' ? 'scaduta' : before)
    }
    this.inFlight = undefined
    this.sent = true
    this.set('inviata')
    return { sentAt: payload.sentAt }
  }

  /** Revoca: la sessione si chiude e la nota non ritirata si cancella dal server. */
  async revoke(): Promise<void> {
    const p = this.pairing
    if (!p) {
      this.set('revocata')
      return
    }
    try {
      await this.deps.remote.revoke(p.invite.sessionId)
    } catch (e) {
      this.fail(e, this._state)
    }
    this.dropKeys()
    this.set('revocata')
  }

  /** Aggiorna lo stato dal server: ritirata dal PC (mai "letta"), scaduta, revocata. */
  async refresh(): Promise<PhoneState> {
    const p = this.pairing
    if (!p || this._state === 'revocata' || this._state === 'scaduta' || this._state === 'ritirata') return this._state
    let st
    try {
      st = await this.deps.remote.phoneStatus(p.invite.sessionId)
    } catch (e) {
      const err = asTransferError(e)
      this.set(this._state, err)
      return this._state
    }
    const expired = p.expiresAt <= this.deps.now() || (!!st && Date.parse(st.expiresAt) <= this.deps.now())
    if (st?.takenAt) {
      this.sent = true
      this.dropKeys()
      this.set('ritirata')
    } else if (!st || expired) {
      this.dropKeys()
      this.set('scaduta')
    } else if (st.revoked) {
      this.dropKeys()
      this.set('revocata')
    } else if (st.pending > 0 && this._state !== 'inviata') {
      this.sent = true
      this.set('inviata')
    } else if (this._error) {
      this.set(this._state)
    }
    return this._state
  }

  /** true se il server ha visto il PC interrogare la sessione (solo informativo). */
  async pcSeen(): Promise<boolean> {
    const p = this.pairing
    if (!p) return false
    const st = await this.deps.remote.phoneStatus(p.invite.sessionId).catch(() => null)
    return !!st?.pcSeenAt
  }

  private dropKeys(): void {
    if (this.pairing) this.pairing = { ...this.pairing, keys: undefined }
  }

  /** Azzera chiavi e stato (all'uscita dalla schermata). Non revoca: per quello c'è revoke(). */
  dispose(): void {
    this.pairing = undefined
    this.confirmed = false
    this.sent = false
    this.inFlight = undefined
    this.previewHash.clear()
    this.listeners.clear()
    this._state = 'pronto'
    this._error = undefined
  }
}
