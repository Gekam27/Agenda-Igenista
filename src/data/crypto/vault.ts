/**
 * Cassaforte delle chiavi.
 *
 * - DEK (data encryption key): AES-256-GCM casuale, cifra tutti i dati.
 *   Vive SOLO in memoria mentre l'app è sbloccata; al blocco si dimentica.
 * - La DEK è salvata due volte, "incartata" (cifrata):
 *   1. con una chiave derivata dalla frase segreta (Argon2id);
 *   2. con una chiave derivata dalla chiave di recupero (da stampare/conservare).
 * - Cambiare la frase segreta re-incarta la DEK: i dati non vanno ricifrati.
 */
import {
  DEFAULT_KDF,
  aad,
  decryptBytes,
  deriveFromPassphrase,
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
}

export interface VaultStorage {
  load(): Promise<VaultRecord | undefined>
  save(rec: VaultRecord): Promise<void>
  /** Tentativi sbagliati: persistono, così ricaricare la pagina non azzera l'attesa. */
  loadAttempts?(): Promise<AttemptState | undefined>
  saveAttempts?(state: AttemptState): Promise<void>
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

export const MIN_PASSPHRASE_LENGTH = 14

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

/** La DEK sbloccata non è esportabile: nessun codice può più leggerne i byte. */
async function toDek(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const key = await importRawKey(raw)
  raw.fill(0)
  return key
}

export class Vault {
  private dek: CryptoKey | null = null
  private listeners = new Set<() => void>()
  private storage: VaultStorage
  private kdfOverride?: Omit<KdfParams, 'salt'>

  constructor(storage: VaultStorage, kdfOverride?: Omit<KdfParams, 'salt'>) {
    this.storage = storage
    this.kdfOverride = kdfOverride
  }

  get unlocked(): boolean {
    return this.dek !== null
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
    this.dek = await toDek(raw)
    this.emit()
    return { recoveryKey }
  }

  async unlock(passphrase: string): Promise<void> {
    const rec = await this.mustLoad()
    const raw = await this.rawWithPassphrase(rec, passphrase)
    this.dek = await toDek(raw)
    this.emit()
  }

  /** Millisecondi di attesa prima del prossimo tentativo (0 = si può provare). */
  async waitMs(): Promise<number> {
    const st = await this.storage.loadAttempts?.()
    return st ? Math.max(0, st.waitUntil - Date.now()) : 0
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
    this.dek = await toDek(raw)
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
      await this.storage.save({
        ...rec,
        recoverySalt,
        dekByRecovery: await wrapRaw(raw, await deriveFromRecoveryKey(recoveryKey, recoverySalt)),
      })
    } finally {
      raw.fill(0)
    }
    return recoveryKey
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

  /** Per il backup cifrato: la DEK incartata viaggia con il file. */
  async record(): Promise<VaultRecord> {
    return this.mustLoad()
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
    await this.storage.save({
      ...rec,
      kdf,
      dekByPassphrase: await wrapRaw(raw, await deriveFromPassphrase(passphrase, kdf)),
    })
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
