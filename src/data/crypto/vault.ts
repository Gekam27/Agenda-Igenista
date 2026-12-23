/**
 * Cassaforte delle chiavi.
 *
 * - DEK (data encryption key): AES-256-GCM casuale, cifra tutti i dati.
 *   Vive SOLO in memoria mentre l'app è sbloccata; al blocco si dimentica.
 * - La DEK è salvata due volte, "incartata" (cifrata):
 *   1. con una chiave derivata dalla frase segreta (Argon2id);
 *   2. con una chiave derivata dalla chiave di recupero (da stampare/conservare);
 *   3. (facoltativo) con una chiave derivata da una passkey (Face ID / impronta)
 *      tramite l'estensione WebAuthn PRF: vedi passkey.ts.
 * - Cambiare la frase segreta re-incarta la DEK: i dati non vanno ricifrati.
 */
import {
  DEFAULT_KDF,
  aad,
  decryptBytes,
  deriveFromPassphrase,
  deriveFromPrf,
  deriveFromRecoveryKey,
  encryptBytes,
  exportRawKey,
  fromB64Url,
  generateKey,
  importRawKey,
  newRecoveryKey,
  randomBytes,
  toB64Url,
  type KdfParams,
} from './crypto'

export interface VaultRecord {
  id: 'vault'
  version: 1
  createdAt: string
  kdf: KdfParams
  /** DEK cifrata con la chiave della frase segreta. */
  dekByPassphrase: string
  recoverySalt: string
  /** DEK cifrata con la chiave di recupero. */
  dekByRecovery: string
  /**
   * DEK cifrata con le passkey di questo telefono (Face ID / impronta).
   * Legate al dispositivo e all'indirizzo dell'app: non viaggiano nei backup.
   */
  passkeys?: PasskeyWrap[]
}

export interface PasskeyWrap {
  /** Id della credenziale WebAuthn (base64url). */
  credentialId: string
  /** Sale casuale chiesto alla passkey (input PRF, base64url 32 byte). */
  prfSalt: string
  /** DEK cifrata con la chiave derivata dall'uscita PRF. */
  dekByPasskey: string
  label: string
  createdAt: string
}

/** Uscita PRF ottenuta dalla passkey dopo Face ID / impronta. */
export interface PrfResult {
  credentialId: string
  prfOutput: Uint8Array<ArrayBuffer>
}

export interface VaultStorage {
  load(): Promise<VaultRecord | undefined>
  save(rec: VaultRecord): Promise<void>
  /** Rilegge e salva in un colpo solo (stessa transazione): un'altra scheda non può scrivere nel mezzo. */
  update?(change: (now: VaultRecord | undefined) => VaultRecord): Promise<void>
  /** Tentativi sbagliati: persistono, così ricaricare la pagina non azzera l'attesa. */
  loadAttempts?(): Promise<AttemptState | undefined>
  saveAttempts?(state: AttemptState): Promise<void>
  /**
   * Preferenza "apri senza frase" di QUESTO dispositivo (non va mai nel cloud
   * né nei backup). Senza questi metodi la cassaforte chiede sempre il segreto.
   */
  loadDevice?(): Promise<DeviceUnlock | undefined>
  /** `vaultId`: la cassaforte a cui appartiene la chiave; se sul disco ora ce n'è un'altra, non si salva niente. */
  saveDevice?(d: DeviceUnlock, vaultId?: string): Promise<void>
}

/**
 * Apertura senza frase: la DEK è salvata sul dispositivo come CryptoKey NON
 * esportabile (IndexedDB la conserva così com'è). I dati restano cifrati sul
 * disco; chi ha in mano il telefono sbloccato può però aprire l'app.
 */
export interface DeviceUnlock {
  /** true = chiedi frase o Face ID a ogni apertura. */
  requireUnlock: boolean
  key?: CryptoKey
}

export interface AttemptState {
  failures: number
  /** Epoch ms: prima di quest'ora non si accettano altri tentativi. */
  waitUntil: number
}

/** Dopo 5 errori: 30 s, poi 1 min, poi 5 min per ogni ulteriore errore. */
export function waitAfterFailures(failures: number): number {
  if (failures < 5) return 0
  if (failures === 5) return 30_000
  if (failures === 6) return 60_000
  return 5 * 60_000
}

export class TooManyAttemptsError extends Error {
  readonly waitMs: number
  constructor(waitMs: number) {
    const s = Math.ceil(waitMs / 1000)
    super(`Troppi tentativi. Riprova tra ${s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`}.`)
    this.name = 'TooManyAttemptsError'
    this.waitMs = waitMs
  }
}

/**
 * I parametri KDF arrivano anche da file esterni (backup): limiti stretti
 * per non farsi bloccare il telefono o accettare una derivazione debole.
 */
export function validateKdf(kdf: KdfParams, allowTestParams = false): void {
  const MiB = 1024
  const minMemory = allowTestParams ? 1 * MiB : 19 * MiB
  const ok =
    kdf?.algo === 'argon2id' &&
    Number.isInteger(kdf.memorySize) &&
    kdf.memorySize >= minMemory &&
    kdf.memorySize <= 256 * MiB &&
    Number.isInteger(kdf.iterations) &&
    kdf.iterations >= 1 &&
    kdf.iterations <= 10 &&
    Number.isInteger(kdf.parallelism) &&
    kdf.parallelism >= 1 &&
    kdf.parallelism <= 4 &&
    typeof kdf.salt === 'string' &&
    safeLen(kdf.salt) === 16
  if (!ok) throw new Error('Parametri di sicurezza del file non validi.')
}

function safeLen(b64: string): number {
  try {
    return fromB64Url(b64).length
  } catch {
    return -1
  }
}

export class LockedError extends Error {
  constructor() {
    super("L'app è bloccata: inserisci la frase segreta.")
    this.name = 'LockedError'
  }
}

export class WrongSecretError extends Error {
  constructor(what = 'Frase segreta') {
    super(`${what} non corretta.`)
    this.name = 'WrongSecretError'
  }
}

export const MIN_PASSPHRASE_LENGTH = 8

function checkPrf(out: Uint8Array) {
  if (!(out instanceof Uint8Array) || out.length < 32) throw new Error('Risposta della passkey non valida.')
}

function checkPassphrase(passphrase: string) {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH)
    throw new Error(`La frase segreta deve avere almeno ${MIN_PASSPHRASE_LENGTH} caratteri.`)
}

const WRAP_AAD = aad('vault', 'dek')

async function wrapRaw(rawDek: Uint8Array<ArrayBuffer>, kek: CryptoKey): Promise<string> {
  return toB64Url(await encryptBytes(kek, rawDek, WRAP_AAD))
}

async function unwrapRaw(wrapped: string, kek: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  return decryptBytes(kek, fromB64Url(wrapped), WRAP_AAD)
}

/** AAD legata alla credenziale: un incarto non si può spostare su un'altra passkey. */
const passkeyAad = (credentialId: string) => aad('vault', 'dek', `passkey:${credentialId}`)

/** La DEK sbloccata non è esportabile: nessun codice può più leggerne i byte. */
async function toDek(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const key = await importRawKey(raw)
  raw.fill(0)
  return key
}

export class Vault {
  private dek: CryptoKey | null = null
  /** Cassaforte (createdAt) a cui appartiene la chiave in memoria; resta anche dopo il blocco. */
  private openId: string | undefined
  /** Cassaforte vista sul disco all'ultimo refresh ('' = nessuna). */
  private seenId: string | undefined
  private listeners = new Set<() => void>()
  /** Un salvataggio alla volta (vedi patch). */
  private patching: Promise<void> = Promise.resolve()
  private storage: VaultStorage
  private kdfOverride?: Omit<KdfParams, 'salt'>

  constructor(storage: VaultStorage, kdfOverride?: Omit<KdfParams, 'salt'>) {
    this.storage = storage
    this.kdfOverride = kdfOverride
  }

  get unlocked(): boolean {
    return this.dek !== null
  }

  /**
   * Identità della cassaforte aperta: cambia solo con un'altra chiave dei dati (un'altra agenda), non
   * cambiando frase segreta. Serve a non scrivere con la chiave vecchia dopo un ripristino in un'altra scheda.
   */
  get openedId(): string | undefined {
    return this.openId
  }

  private open(dek: CryptoKey, rec: VaultRecord) {
    this.dek = dek
    this.openId = rec.createdAt
  }

  /**
   * Da chiamare quando un'altra scheda ha cambiato qualcosa: se la cassaforte sul disco non è più quella
   * aperta qui, la chiave in memoria non serve più e si blocca; rilegge anche "chiedi la frase all'apertura".
   */
  async refresh(): Promise<void> {
    const id = this.openId
    const rec = await this.storage.load()
    if (this.dek && this.openId === id && rec?.createdAt !== id) this.lock()
    const changed = this.seenId !== undefined && this.seenId !== (rec?.createdAt ?? '')
    this.seenId = rec?.createdAt ?? ''
    const before = this.requireUnlock
    // Anche da bloccata: se la cassaforte è nata, sparita o cambiata altrove, la schermata d'ingresso è un'altra.
    if (changed && !this.dek) this.emit()
    if ((await this.lockOnOpen()) !== before) this.emit()
  }

  /** Valore in cache di "chiedi la frase all'apertura" (aggiornato da deviceStatus/openFromDevice). */
  requireUnlock = true

  /** Se l'apertura senza frase è attiva, sblocca subito. Ritorna true se aperta. */
  async openFromDevice(): Promise<boolean> {
    // Prima la cassaforte, poi la chiave: se in mezzo i dati vengono sostituiti, l'identità letta è la vecchia
    // e nessuna scrittura passa (mai la chiave vecchia con l'identità nuova).
    const rec = await this.storage.load()
    const d = await this.storage.loadDevice?.()
    this.requireUnlock = !this.storage.loadDevice || !!d?.requireUnlock
    if (this.dek) return true
    if (!d || d.requireUnlock || !d.key || !rec) return false
    this.open(d.key, rec)
    this.emit()
    return true
  }

  /** true se all'apertura si chiede frase o Face ID. */
  async lockOnOpen(): Promise<boolean> {
    const d = await this.storage.loadDevice?.()
    this.requireUnlock = !this.storage.loadDevice || !!d?.requireUnlock
    return this.requireUnlock
  }

  /** Attiva o spegne la richiesta di frase / Face ID all'apertura (serve l'app aperta). */
  async setLockOnOpen(on: boolean): Promise<void> {
    if (!this.storage.saveDevice) throw new Error('Non disponibile.')
    if (on) await this.storage.saveDevice({ requireUnlock: true })
    else await this.storage.saveDevice({ requireUnlock: false, key: this.key() }, this.openId)
    this.requireUnlock = on
    this.emit()
  }

  /** Dopo uno sblocco: se l'apertura senza frase è attiva (o mai scelta), salva la chiave. */
  private async rememberOnDevice(): Promise<void> {
    if (!this.storage.loadDevice || !this.storage.saveDevice || !this.dek) return
    const d = await this.storage.loadDevice()
    if (d?.requireUnlock) {
      this.requireUnlock = true
      return
    }
    await this.storage.saveDevice({ requireUnlock: false, key: this.dek }, this.openId)
    this.requireUnlock = false
  }

  async isSetUp(): Promise<boolean> {
    return !!(await this.storage.load())
  }

  key(): CryptoKey {
    if (!this.dek) throw new LockedError()
    return this.dek
  }

  /** Primo avvio: crea la DEK e ritorna la chiave di recupero da mostrare UNA volta. */
  async setUp(passphrase: string): Promise<{ recoveryKey: string }> {
    if (await this.storage.load()) throw new Error('La cassaforte esiste già.')
    checkPassphrase(passphrase)
    const raw = await exportRawKey(await generateKey())
    const kdf: KdfParams = { ...(this.kdfOverride ?? DEFAULT_KDF), salt: toB64Url(randomBytes(16)) }
    const recoveryKey = newRecoveryKey()
    const recoverySalt = toB64Url(randomBytes(16))
    const rec: VaultRecord = {
      id: 'vault',
      version: 1,
      createdAt: new Date().toISOString(),
      kdf,
      dekByPassphrase: await wrapRaw(raw, await deriveFromPassphrase(passphrase, kdf)),
      recoverySalt,
      dekByRecovery: await wrapRaw(raw, await deriveFromRecoveryKey(recoveryKey, recoverySalt)),
    }
    await this.storage.save(rec)
    this.open(await toDek(raw), rec)
    await this.rememberOnDevice()
    this.emit()
    return { recoveryKey }
  }

  async unlock(passphrase: string): Promise<void> {
    const rec = await this.mustLoad()
    const raw = await this.rawWithPassphrase(rec, passphrase)
    this.open(await toDek(raw), rec)
    await this.rememberOnDevice()
    this.emit()
  }

  /** Millisecondi di attesa prima del prossimo tentativo (0 = si può provare). */
  async waitMs(): Promise<number> {
    const st = await this.storage.loadAttempts?.()
    if (!st) return 0
    const left = Math.max(0, st.waitUntil - Date.now())
    const allowed = waitAfterFailures(st.failures)
    if (left <= allowed) return left
    // Scritta con l'orologio avanti: si riparte dall'attesa prevista per quegli errori, e si
    // salva, altrimenti resterebbe sempre la stessa e non scorrerebbe mai.
    await this.storage.saveAttempts?.({ failures: st.failures, waitUntil: Date.now() + allowed })
    return allowed
  }

  private async guarded<T>(attempt: () => Promise<T>): Promise<T> {
    const wait = await this.waitMs()
    if (wait > 0) throw new TooManyAttemptsError(wait)
    try {
      const out = await attempt()
      if (this.storage.saveAttempts) await this.storage.saveAttempts({ failures: 0, waitUntil: 0 })
      return out
    } catch (e) {
      if (e instanceof WrongSecretError && this.storage.saveAttempts) {
        const prev = (await this.storage.loadAttempts?.())?.failures ?? 0
        const failures = prev + 1
        await this.storage.saveAttempts({ failures, waitUntil: Date.now() + waitAfterFailures(failures) })
      }
      throw e
    }
  }

  /** Frase dimenticata: si entra con la chiave di recupero e si sceglie una nuova frase. */
  async recover(recoveryKey: string, newPassphrase: string): Promise<void> {
    checkPassphrase(newPassphrase)
    const rec = await this.mustLoad()
    const raw = await this.guarded(async () => {
      try {
        return await unwrapRaw(rec.dekByRecovery, await deriveFromRecoveryKey(recoveryKey, rec.recoverySalt))
      } catch {
        throw new WrongSecretError('Chiave di recupero')
      }
    })
    try {
      await this.rewrapPassphrase(rec, raw, newPassphrase)
    } catch (e) {
      raw.fill(0)
      throw e
    }
    this.open(await toDek(raw), rec)
    await this.rememberOnDevice()
    this.emit()
  }

  async changePassphrase(current: string, next: string): Promise<void> {
    const rec = await this.mustLoad()
    checkPassphrase(next)
    const raw = await this.rawWithPassphrase(rec, current)
    try {
      await this.rewrapPassphrase(rec, raw, next)
    } finally {
      raw.fill(0)
    }
  }

  /** Nuova chiave di recupero (la vecchia smette di funzionare). */
  async newRecoveryKey(passphrase: string): Promise<string> {
    const rec = await this.mustLoad()
    const raw = await this.rawWithPassphrase(rec, passphrase)
    const recoveryKey = newRecoveryKey()
    const recoverySalt = toB64Url(randomBytes(16))
    try {
      const dekByRecovery = await wrapRaw(raw, await deriveFromRecoveryKey(recoveryKey, recoverySalt))
      await this.patch(rec, () => ({ recoverySalt, dekByRecovery }))
    } finally {
      raw.fill(0)
    }
    return recoveryKey
  }

  /** Passkey registrate su questo telefono. */
  async passkeys(): Promise<PasskeyWrap[]> {
    return (await this.storage.load())?.passkeys ?? []
  }

  /**
   * Attiva lo sblocco con Face ID / impronta: serve la frase segreta (la DEK
   * sbloccata non è esportabile) e l'uscita PRF della passkey appena creata.
   */
  async addPasskey(passphrase: string, p: PrfResult & { prfSalt: string; label: string }): Promise<void> {
    const rec = await this.mustLoad()
    checkPrf(p.prfOutput)
    const raw = await this.rawWithPassphrase(rec, passphrase)
    try {
      const kek = await deriveFromPrf(p.prfOutput, p.prfSalt)
      const wrap: PasskeyWrap = {
        credentialId: p.credentialId,
        prfSalt: p.prfSalt,
        dekByPasskey: toB64Url(await encryptBytes(kek, raw, passkeyAad(p.credentialId))),
        label: p.label,
        createdAt: new Date().toISOString(),
      }
      await this.patch(rec, (now) => ({
        passkeys: [...(now.passkeys ?? []).filter((k) => k.credentialId !== p.credentialId), wrap],
      }))
    } finally {
      raw.fill(0)
    }
    this.emit()
  }

  async removePasskey(credentialId: string): Promise<void> {
    const rec = await this.mustLoad()
    await this.patch(rec, (now) => ({ passkeys: (now.passkeys ?? []).filter((k) => k.credentialId !== credentialId) }))
    this.emit()
  }

  async removeAllPasskeys(): Promise<void> {
    const rec = await this.mustLoad()
    if (!rec.passkeys?.length) return
    await this.patch(rec, () => ({ passkeys: [] }))
    this.emit()
  }

  /** Sblocco con l'uscita PRF della passkey (dopo Face ID / impronta). */
  async unlockWithPasskey(p: PrfResult): Promise<void> {
    const rec = await this.mustLoad()
    const wrap = rec.passkeys?.find((k) => k.credentialId === p.credentialId)
    if (!wrap) throw new Error('Questa passkey non è più attiva: entra con la frase segreta.')
    checkPrf(p.prfOutput)
    const raw = await this.guarded(async () => {
      try {
        const kek = await deriveFromPrf(p.prfOutput, wrap.prfSalt)
        return await decryptBytes(kek, fromB64Url(wrap.dekByPasskey), passkeyAad(wrap.credentialId))
      } catch {
        throw new WrongSecretError('Passkey')
      }
    })
    this.open(await toDek(raw), rec)
    await this.rememberOnDevice()
    this.emit()
  }

  lock(): void {
    if (!this.dek) return
    this.dek = null
    this.emit()
  }

  onChange(l: () => void): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  /**
   * Per il backup cifrato: la DEK incartata viaggia con il file, ma senza le
   * passkey (il backup si apre solo con frase segreta o chiave di recupero).
   */
  async record(): Promise<VaultRecord> {
    const { passkeys: _drop, ...rec } = await this.mustLoad()
    return rec
  }

  private async rawWithPassphrase(rec: VaultRecord, passphrase: string) {
    validateKdf(rec.kdf, !!this.kdfOverride)
    return this.guarded(async () => {
      try {
        return await unwrapRaw(rec.dekByPassphrase, await deriveFromPassphrase(passphrase, rec.kdf))
      } catch {
        throw new WrongSecretError()
      }
    })
  }

  private async rewrapPassphrase(rec: VaultRecord, raw: Uint8Array<ArrayBuffer>, passphrase: string) {
    checkPassphrase(passphrase)
    const kdf: KdfParams = { ...(this.kdfOverride ?? DEFAULT_KDF), salt: toB64Url(randomBytes(16)) }
    const dekByPassphrase = await wrapRaw(raw, await deriveFromPassphrase(passphrase, kdf))
    await this.patch(rec, () => ({ kdf, dekByPassphrase }))
  }

  /**
   * Salva solo i campi cambiati, sopra la cassaforte com'è ADESSO: derivare una chiave dura
   * anche un secondo e intanto un'altra scheda o la sincronizzazione possono averla aggiornata.
   * Se è diventata la cassaforte di un'altra agenda non si scrive (la chiave dei dati è un'altra).
   */
  private patch(read: VaultRecord, change: (now: VaultRecord) => Partial<VaultRecord>): Promise<void> {
    const run = this.patching.then(async () => {
      const next = (now: VaultRecord | undefined): VaultRecord => {
        if (!now) throw new Error('Cassaforte non inizializzata.')
        if (now.createdAt !== read.createdAt) {
          throw new Error("L'agenda di questo dispositivo è stata sostituita nel frattempo: riapri l'app e riprova.")
        }
        return { ...now, ...change(now) }
      }
      if (this.storage.update) await this.storage.update(next)
      else await this.storage.save(next(await this.storage.load()))
    })
    this.patching = run.catch(() => undefined)
    return run
  }

  private async mustLoad(): Promise<VaultRecord> {
    const rec = await this.storage.load()
    if (!rec) throw new Error('Cassaforte non inizializzata.')
    return rec
  }

  private emit() {
    this.listeners.forEach((l) => l())
  }
}
