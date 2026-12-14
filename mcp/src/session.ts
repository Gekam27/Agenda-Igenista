/**
 * Stato del collegamento: da dove arrivano i dati, se è sbloccato, quando richiudersi.
 *
 * Due fonti:
 * - "cloud": la sincronizzazione cifrata (Supabase). Il PC è come un altro
 *   telefono: legge tutto e scrive SOLO le note dell'AI. È la modalità automatica.
 * - "backup": l'ultimo file .agenda in una cartella (solo lettura, a mano).
 *
 * La DEK vive solo in memoria. Dopo `idleMinutes` senza richieste si dimentica.
 * Se è impostata la frase segreta "ricordata" (AGENDA_FRASE, che Claude Desktop
 * tiene nel portachiavi del sistema), la sessione si riapre da sola quando serve:
 * così l'attività pianificata della sera funziona senza nessuno davanti al PC.
 */
import type { AiNote, BackupFile } from '../../src/data/types'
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
import {
  encodeAiNote,
  openToken,
  pullAll,
  readState,
  sameDek,
  sealToken,
  writeState,
  type CloudAuth,
  type CloudRemote,
  type CloudState,
} from './cloud'
import { Views } from './views'

export interface Config {
  /** File .agenda o cartella che contiene i backup (modalità backup). */
  source: string
  idleMinutes: number
  /** Modalità cloud: accesso al cloud (Supabase) e file dove il PC ricorda il collegamento. */
  cloud?: { auth: CloudAuth; stateFile: string }
  /** Frase segreta ricordata (portachiavi): sblocco automatico. */
  rememberedPassphrase?: string
  /** Solo per i test: parametri Argon2id leggeri. */
  allowTestKdf?: boolean
}

export interface CloudLogin {
  email: string
  password: string
  totp: string
}

export class LockedError extends Error {
  constructor() {
    super('L’agenda è bloccata.')
  }
}

const liveViews = (d: Dataset) => Object.assign(new Views(d), { live: true })

/** Ogni quanto riscaricare dal cloud (le domande di una stessa chat usano la copia in memoria). */
const CLOUD_REFRESH_MS = 60_000

export class Session {
  readonly config: Config
  private dek: CryptoKey | null = null
  private loaded: { key: string; data: Dataset; views: Views; at: number } | null = null
  private remote: CloudRemote | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  private blockedUntil = 0
  private autoFailed = false
  private listeners = new Set<() => void>()

  constructor(config: Config) {
    this.config = config
  }

  get mode(): 'cloud' | 'backup' {
    return this.config.cloud ? 'cloud' : 'backup'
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

  /** In modalità cloud: il PC è già stato collegato (email + codice fatti una volta)? */
  async cloudLinked(): Promise<boolean> {
    return !!this.config.cloud && !!(await readState(this.config.cloud.stateFile))
  }

  /** Dopo qualche errore si aspetta sempre di più (come nell'app). */
  waitSeconds(): number {
    return Math.max(0, Math.ceil((this.blockedUntil - Date.now()) / 1000))
  }

  private noteFailure(e: unknown) {
    if (e instanceof WrongSecretError) {
      this.failures++
      if (this.failures >= 3) this.blockedUntil = Date.now() + Math.min(300, 2 ** (this.failures - 3) * 15) * 1000
    }
  }

  async unlock(secret: Secret, login?: CloudLogin): Promise<void> {
    if (this.waitSeconds() > 0) throw new Error(`Troppi tentativi: riprova tra ${this.waitSeconds()} secondi.`)
    try {
      if (this.config.cloud) await this.unlockCloud(secret, login)
      else await this.unlockBackup(secret)
    } catch (e) {
      this.noteFailure(e)
      throw e
    }
    this.failures = 0
    this.autoFailed = false
    this.touch()
  }

  private async unlockBackup(secret: Secret) {
    const loc = await this.location()
    if (!loc) throw new Error('Nessun backup .agenda trovato nella cartella indicata.')
    const file = await readBackupFile(loc)
    const dek = await unlockDek(file, secret, this.config.allowTestKdf)
    const data = await decryptBackup(file, dek)
    this.dek = dek
    this.loaded = { key: `${loc.path}:${loc.mtimeMs}`, data, views: new Views(data), at: Date.now() }
  }

  private async unlockCloud(secret: Secret, login?: CloudLogin) {
    const { auth, stateFile } = this.config.cloud!
    const state = await readState(stateFile)
    let remote: CloudRemote
    let refreshToken: string
    let dek: CryptoKey
    let email = state?.email
    if (!state) {
      // Primo collegamento di questo PC: serve l'accesso al cloud con il secondo fattore.
      if (!login) throw new Error('Per collegare questo PC servono email, password e codice a 6 cifre del cloud.')
      ;({ remote, refreshToken } = await auth.signIn(login.email.trim(), login.password, login.totp))
      email = login.email.trim()
      const rv = await remote.getVault()
      if (!rv) throw new Error('Nel cloud non c’è ancora un’agenda: attiva prima la sincronizzazione dal telefono.')
      dek = await unlockDek({ vault: rv.record } as unknown as BackupFile, secret, this.config.allowTestKdf)
      if (!(await sameDek(dek, rv.dekCheck))) throw new WrongSecretError()
      await this.saveState({ v: 1, email, vault: rv.record, session: await sealToken(dek, refreshToken) })
    } else {
      dek = await unlockDek({ vault: state.vault } as unknown as BackupFile, secret, this.config.allowTestKdf)
      ;({ remote, refreshToken } = await auth.resume(await openToken(dek, state.session)))
      const rv = await remote.getVault()
      if (rv && !(await sameDek(dek, rv.dekCheck))) {
        throw new Error('Nel cloud ora c’è un’altra agenda: ricollega il PC dalla pagina di sblocco.')
      }
      // Il refresh token cambia a ogni uso: si salva subito il nuovo (e la cassaforte aggiornata).
      await this.saveState({ v: 1, email, vault: rv?.record ?? state.vault, session: await sealToken(dek, refreshToken) })
    }
    const data = await pullAll(remote, dek)
    this.dek = dek
    this.remote = remote
    this.loaded = { key: 'cloud', data, views: liveViews(data), at: Date.now() }
  }

  private async saveState(s: CloudState) {
    await writeState(this.config.cloud!.stateFile, s)
  }

  /** Scollega il PC dal cloud (cancella il file locale). */
  async unlinkCloud(): Promise<void> {
    this.lock()
    if (!this.config.cloud) return
    const { rm } = await import('node:fs/promises')
    await rm(this.config.cloud.stateFile, { force: true })
  }

  lock(): void {
    this.dek = null
    this.loaded = null
    this.remote = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.listeners.forEach((l) => l())
  }

  private touch() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.lock(), this.config.idleMinutes * 60_000)
    this.timer.unref?.()
  }

  /** Prova lo sblocco con la frase ricordata (una volta: se è sbagliata non insiste). */
  private async autoUnlock(): Promise<boolean> {
    const pass = this.config.rememberedPassphrase
    if (!pass || this.autoFailed) return false
    if (this.config.cloud && !(await this.cloudLinked())) return false
    try {
      await this.unlock({ passphrase: pass })
      return true
    } catch {
      this.autoFailed = true
      return false
    }
  }

  /** Dati pronti per le viste; se c'è qualcosa di più nuovo lo ricarica. */
  async views(): Promise<Views> {
    if (!this.dek || !this.loaded) {
      if (!(await this.autoUnlock())) throw new LockedError()
    }
    if (this.config.cloud) await this.refreshCloud()
    else await this.refreshBackup()
    this.touch()
    return this.loaded!.views
  }

  private async refreshCloud(force = false) {
    if (!force && Date.now() - this.loaded!.at < CLOUD_REFRESH_MS) return
    try {
      const data = await pullAll(this.remote!, this.dek!)
      this.loaded = { key: 'cloud', data, views: liveViews(data), at: Date.now() }
    } catch {
      // Sessione del cloud scaduta (dura un'ora): si riprende col token salvato.
      const { auth, stateFile } = this.config.cloud!
      const state = await readState(stateFile)
      if (!state) {
        this.lock()
        throw new LockedError()
      }
      const { remote, refreshToken } = await auth.resume(await openToken(this.dek!, state.session))
      await this.saveState({ ...state, session: await sealToken(this.dek!, refreshToken) })
      this.remote = remote
      const data = await pullAll(remote, this.dek!)
      this.loaded = { key: 'cloud', data, views: liveViews(data), at: Date.now() }
    }
  }

  private async refreshBackup() {
    const loc = await this.location()
    if (!loc || `${loc.path}:${loc.mtimeMs}` === this.loaded!.key) return
    try {
      const data = await decryptBackup(await readBackupFile(loc), this.dek!)
      this.loaded = { key: `${loc.path}:${loc.mtimeMs}`, data, views: new Views(data), at: Date.now() }
    } catch {
      // Backup di un'altra cassaforte (o rovinato): si richiede il segreto.
      this.lock()
      throw new LockedError()
    }
  }

  /** Dati decifrati correnti (per lo strumento di scrittura). */
  async dataset(): Promise<Dataset> {
    await this.views()
    return this.loaded!.data
  }

  /**
   * Scrive (o riscrive) note dell'AI nel cloud. Solo tabella aiNotes.
   * Una nota già scartata dall'igienista non viene riproposta.
   */
  async writeAiNotes(notes: (Omit<AiNote, 'createdAt' | 'updatedAt'>)[]): Promise<number> {
    if (!this.config.cloud) throw new Error('Scrivere note serve la sincronizzazione col cloud.')
    await this.views()
    const existing = new Map(this.loaded!.data.aiNotes.map((n) => [n.id, n]))
    const now = new Date().toISOString()
    const out = []
    for (const n of notes) {
      const old = existing.get(n.id)
      if (old?.dismissed) continue
      out.push(await encodeAiNote(this.dek!, { ...n, createdAt: old?.createdAt ?? now, updatedAt: now }))
    }
    if (out.length) await this.remote!.push(out)
    await this.refreshCloud(true)
    return out.length
  }

  /** Solo per la pagina locale: legenda codice → nome. */
  legend() {
    return this.loaded?.views.legend() ?? []
  }

  backupInfo(): { path: string; exportedAt: string } | null {
    return this.loaded ? { path: this.loaded.key, exportedAt: this.loaded.data.exportedAt } : null
  }
}
