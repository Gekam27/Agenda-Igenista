/**
 * Stato del collegamento: dove sta il backup, se è sbloccato, quando richiudersi.
 *
 * - La DEK vive solo in memoria. Dopo `idleMinutes` senza richieste si dimentica
 *   (come il blocco automatico dell'app) e bisogna sbloccare di nuovo.
 * - Ogni richiesta guarda se nella cartella c'è un backup più recente: se sì lo
 *   legge con la stessa DEK (la DEK non cambia se cambi la frase segreta).
 *   Se non si apre, si richiude e chiede di nuovo il segreto.
 */
import type { BackupFile } from '../../src/data/types'
import {
  decryptBackup,
  findLatestBackup,
  readBackupFile,
  unlockDek,
  WrongSecretError,
  type BackupLocation,
  type Dataset,
  type Secret,
} from './backup'
import type { PrivacyMode } from './privacy'
import { Views } from './views'

export interface Config {
  /** File .agenda o cartella che contiene i backup. */
  source: string
  mode: PrivacyMode
  idleMinutes: number
  /** Solo per i test: parametri Argon2id leggeri. */
  allowTestKdf?: boolean
}

export class LockedError extends Error {
  constructor() {
    super('L’agenda è bloccata.')
  }
}

export class Session {
  readonly config: Config
  private dek: CryptoKey | null = null
  private loaded: { loc: BackupLocation; data: Dataset; views: Views } | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  private blockedUntil = 0
  private listeners = new Set<() => void>()

  constructor(config: Config) {
    this.config = config
  }

  get unlocked(): boolean {
    return this.dek !== null
  }

  onLock(fn: () => void): void {
    this.listeners.add(fn)
  }

  async location(): Promise<BackupLocation | null> {
    if (!this.config.source) return null
    return findLatestBackup(this.config.source)
  }

  /** Dopo qualche errore si aspetta sempre di più (come nell'app). */
  waitSeconds(): number {
    return Math.max(0, Math.ceil((this.blockedUntil - Date.now()) / 1000))
  }

  async unlock(secret: Secret): Promise<void> {
    if (this.waitSeconds() > 0) throw new Error(`Troppi tentativi: riprova tra ${this.waitSeconds()} secondi.`)
    const loc = await this.location()
    if (!loc) throw new Error('Nessun backup .agenda trovato nella cartella indicata.')
    const file = await readBackupFile(loc)
    let dek: CryptoKey
    let data: Dataset
    try {
      dek = await unlockDek(file, secret, this.config.allowTestKdf)
      data = await decryptBackup(file, dek)
    } catch (e) {
      if (e instanceof WrongSecretError) {
        this.failures++
        if (this.failures >= 3) this.blockedUntil = Date.now() + Math.min(300, 2 ** (this.failures - 3) * 15) * 1000
      }
      throw e
    }
    this.failures = 0
    this.dek = dek
    this.loaded = { loc, data, views: new Views(data, this.config.mode) }
    this.touch()
  }

  lock(): void {
    this.dek = null
    this.loaded = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.listeners.forEach((l) => l())
  }

  private touch() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.lock(), this.config.idleMinutes * 60_000)
    this.timer.unref?.()
  }

  /** Dati pronti per le viste; se c'è un backup più nuovo lo ricarica. */
  async views(): Promise<Views> {
    if (!this.dek || !this.loaded) throw new LockedError()
    const loc = await this.location()
    if (loc && (loc.path !== this.loaded.loc.path || loc.mtimeMs !== this.loaded.loc.mtimeMs)) {
      let file: BackupFile
      try {
        file = await readBackupFile(loc)
        const data = await decryptBackup(file, this.dek)
        this.loaded = { loc, data, views: new Views(data, this.config.mode) }
      } catch {
        // Backup di un'altra cassaforte (o rovinato): si richiede il segreto.
        this.lock()
        throw new LockedError()
      }
    }
    this.touch()
    return this.loaded.views
  }

  /** Solo per la pagina locale: legenda codice → nome. */
  legend() {
    return this.loaded?.views.legend() ?? []
  }

  backupInfo(): { path: string; exportedAt: string } | null {
    return this.loaded ? { path: this.loaded.loc.path, exportedAt: this.loaded.data.exportedAt } : null
  }
}
