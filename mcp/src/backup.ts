/**
 * Lettura del backup cifrato ".agenda" esportato dall'app.
 *
 * Il file resta cifrato sul disco. Qui, solo in memoria:
 * 1. dalla frase segreta (Argon2id) o dalla chiave di recupero (HKDF) si ricava
 *    la chiave che apre la DEK;
 * 2. con la DEK si decifrano le tabelle.
 * La DEK è importata come chiave NON esportabile e si dimentica al blocco.
 * Stesse primitive e stessi formati dell'app (src/data/crypto/crypto.ts).
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  aad,
  decryptBytes,
  decryptJson,
  deriveFromPassphrase,
  deriveFromRecoveryKey,
  fromB64Url,
  importRawKey,
  type KdfParams,
} from '../../src/data/crypto/crypto'
import type { AiNote, Appointment, BackupFile, Consent, Patient, Settings, Studio, TreatmentType, Visit } from '../../src/data/types'

/** Dati decifrati, tutti in memoria. Le foto non vengono mai lette. */
export interface Dataset {
  exportedAt: string
  studios: Studio[]
  treatmentTypes: TreatmentType[]
  patients: Patient[]
  appointments: Appointment[]
  visits: Visit[]
  /** Solo per sapere chi non vuole promemoria: testo e firma non si tengono in memoria. */
  consents: Consent[]
  aiNotes: AiNote[]
  settings?: Partial<Settings>
}

interface VaultRecordLike {
  kdf: KdfParams
  dekByPassphrase: string
  recoverySalt: string
  dekByRecovery: string
}

export interface Row {
  id: string
  payload: string
  [plain: string]: unknown
}

export const TABLES = ['studios', 'treatmentTypes', 'patients', 'appointments', 'visits', 'consents', 'aiNotes'] as const
const WRAP_AAD = aad('vault', 'dek')

/** File di backup troppo grandi non si aprono (limite di sicurezza: 200 MB). */
const MAX_FILE_BYTES = 200 * 1024 * 1024

export class WrongSecretError extends Error {
  constructor() {
    super('Frase segreta o chiave di recupero non corretta per questo backup.')
  }
}

/** Stessi limiti dell'app: un file esterno non può chiedere una derivazione debole o enorme. */
export function validateKdf(kdf: KdfParams, allowTestParams = false): void {
  const MiB = 1024
  const minMemory = allowTestParams ? 1 * MiB : 19 * MiB
  let saltLen = -1
  try {
    saltLen = fromB64Url(kdf?.salt ?? '').length
  } catch {
    /* sale non valido */
  }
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
    saltLen === 16
  if (!ok) throw new Error('Parametri di sicurezza del file non validi.')
}

export function parseBackup(text: string): BackupFile {
  let file: BackupFile
  try {
    file = JSON.parse(text) as BackupFile
  } catch {
    throw new Error('Il file non è un backup valido di Agenda Igienista.')
  }
  if (file?.app !== 'agenda-igienista' || file.format !== 'agenda-backup' || file.version !== 1) {
    throw new Error('Il file non è un backup valido di Agenda Igienista.')
  }
  if (typeof file.data !== 'string' || typeof file.exportedAt !== 'string' || !file.vault) {
    throw new Error('Il backup è incompleto.')
  }
  return file
}

export type Secret = { passphrase: string } | { recoveryKey: string }

/** Ricava la DEK (non esportabile) dal backup e dal segreto. */
export async function unlockDek(file: BackupFile, secret: Secret, allowTestKdf = false): Promise<CryptoKey> {
  const rec = file.vault as VaultRecordLike
  let raw: Uint8Array<ArrayBuffer>
  try {
    if ('passphrase' in secret) {
      validateKdf(rec.kdf, allowTestKdf)
      const kek = await deriveFromPassphrase(secret.passphrase, rec.kdf)
      raw = await decryptBytes(kek, fromB64Url(rec.dekByPassphrase), WRAP_AAD)
    } else {
      const kek = await deriveFromRecoveryKey(secret.recoveryKey, rec.recoverySalt)
      raw = await decryptBytes(kek, fromB64Url(rec.dekByRecovery), WRAP_AAD)
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Parametri')) throw e
    throw new WrongSecretError()
  }
  const key = await importRawKey(raw)
  raw.fill(0)
  return key
}

/** Decifra tutte le tabelle del backup con la DEK. Le foto sono ignorate. */
export async function decryptBackup(file: BackupFile, dek: CryptoKey): Promise<Dataset> {
  let tables: Record<string, Row[] | undefined>
  try {
    tables = await decryptJson<Record<string, Row[]>>(dek, file.data, aad('backup', file.exportedAt))
  } catch {
    throw new WrongSecretError()
  }
  return decodeTables(tables, dek, file.exportedAt, (tables.settings as unknown as Partial<Settings>[] | undefined)?.[0])
}

/** Righe come in IndexedDB (colonne in chiaro + `payload` cifrato) → oggetti completi. */
export async function decodeRow(table: string, row: Row, dek: CryptoKey): Promise<Record<string, unknown>> {
  const { payload, ...plain } = row
  const secret = await decryptJson<Record<string, unknown>>(dek, payload, aad(table, row.id))
  return { ...secret, ...plain }
}

export async function decodeTables(
  tables: Record<string, Row[] | undefined>,
  dek: CryptoKey,
  exportedAt: string,
  settings?: Partial<Settings>,
): Promise<Dataset> {
  const out: Record<string, unknown[]> = {}
  for (const t of TABLES) out[t] = await Promise.all((tables[t] ?? []).map((row) => decodeRow(t, row, dek)))
  return {
    exportedAt,
    studios: out.studios as Studio[],
    treatmentTypes: out.treatmentTypes as TreatmentType[],
    patients: out.patients as Patient[],
    appointments: out.appointments as Appointment[],
    visits: out.visits as Visit[],
    consents: (out.consents as Consent[]).map((c) => ({ ...c, text: '', signature: '', signerName: '' })),
    aiNotes: out.aiNotes as AiNote[],
    settings,
  }
}

export interface BackupLocation {
  path: string
  mtimeMs: number
  size: number
}

/**
 * Trova il backup da usare: se `source` è un file, quello; se è una cartella,
 * il file ".agenda" modificato più di recente (non guarda nelle sottocartelle).
 */
export async function findLatestBackup(source: string): Promise<BackupLocation | null> {
  const s = await stat(source).catch(() => null)
  if (!s) return null
  if (s.isFile()) return { path: source, mtimeMs: s.mtimeMs, size: s.size }
  if (!s.isDirectory()) return null
  let best: BackupLocation | null = null
  for (const name of await readdir(source)) {
    if (!name.toLowerCase().endsWith('.agenda')) continue
    const p = join(source, name)
    const fs = await stat(p).catch(() => null)
    if (!fs?.isFile()) continue
    if (!best || fs.mtimeMs > best.mtimeMs) best = { path: p, mtimeMs: fs.mtimeMs, size: fs.size }
  }
  return best
}

export async function readBackupFile(loc: BackupLocation): Promise<BackupFile> {
  if (loc.size > MAX_FILE_BYTES) throw new Error('Il file di backup è troppo grande.')
  return parseBackup(await readFile(loc.path, 'utf8'))
}
