import { mergeVisitAfterChair } from '../domain/approvedNoteMerge'
import Dexie, { type Table, type Transaction } from 'dexie'
import type { AppointmentSlot, DataStore, Draft, VisitDates } from './store'
import {
  DEFAULT_SETTINGS,
  type Appointment,
  type Consent,
  type AiNote,
  type ShareRecord,
  type Patient,
  type Photo,
  type Settings,
  type Studio,
  type TreatmentType,
  type Visit,
  type Payment,
  type EcmCourse,
  type Deadline,
  type WorkDoc,
  type ConflictView,
} from './types'
import { matchesPatient } from '../domain/patients'
import { DamagedBackupError, eachBackupRow, readBackup, type SealedBackup } from './backupFormat'
import { newId, nextStamp, nowIso } from './util'
import { conflictRecord } from './conflictRecord'
import {
  PAYLOAD_PREFIX,
  aad,
  b64UrlChunks,
  decryptBytes,
  decryptJson,
  encryptBytes,
  encryptJson,
  fromB64Url,
  importRawKey,
  randomBytes,
  toB64Url,
} from './crypto/crypto'
import { Vault, validateKdf, type AttemptState, type DeviceUnlock, type VaultRecord } from './crypto/vault'
import {
  CHAIR_STORES,
  createChairLocal,
  deletePatientChairIn,
  deleteVisitChairIn,
  reconcileChairIn,
  type ChairDraftRow,
  type ChairNoteRow,
  type ChairSessionRow,
} from './chairLocal'

/**
 * Database locale su IndexedDB, CIFRATO.
 *
 * Ogni riga salvata ha poche colonne in chiaro (id, chiavi esterne, date,
 * orari, stato: servono agli indici e alle notifiche) e tutto il resto in
 * `payload`, cifrato con AES-256-GCM e AAD "tabella:id:v1".
 * Le foto hanno una chiave per file; i byte dell'immagine sono cifrati con
 * quella chiave e la chiave sta dentro il payload (quindi incartata dalla DEK).
 *
 * Gli indici composti ([studioId+date], [patientId+date]) tengono veloci le
 * letture anche con molti anni di storico.
 *
 * Per cambiare lo schema: aggiungere `this.version(n+1).stores(...)` con
 * eventuale `.upgrade(...)`, senza toccare le versioni precedenti.
 */

interface Row {
  id: string
  createdAt: string
  updatedAt: string
  payload: string
  /** Versione di questa riga (casuale) e versioni da cui discende, dalla più recente: vedi lineage(). */
  ver?: string
  anc?: string[]
  /**
   * updatedAt della riga quando le si è dato `ver`. Se non coincide più con updatedAt,
   * la riga è stata riscritta da una versione vecchia dell'app che ha copiato il `ver`
   * della versione precedente: quel `ver` non è affidabile (vedi trustedLineage).
   */
  verAt?: string
  [plain: string]: unknown
}

/** Discendenza di una versione: serve a riconoscere le modifiche parallele (conflitti). */
export interface Lineage {
  ver?: string
  anc?: string[]
  /**
   * Solo per la versione con cui un paziente "risorge" (P2): la versione di cui ricopia i dati.
   * Chi ha già quella versione tra le antenate non ha perso nulla (niente conflitto finto).
   */
  rez?: string
}

/** La discendenza di una riga, senza il `ver` se non è affidabile (riga riscritta da un'app vecchia). */
export function trustedLineage(row: { ver?: string; anc?: string[]; verAt?: string; updatedAt?: unknown }): Lineage {
  const rez = (row as { rez?: string }).rez
  return row.ver && row.verAt === row.updatedAt ? { ver: row.ver, anc: row.anc, ...(rez ? { rez } : {}) } : { anc: row.anc }
}
/** Come si salva un conflitto (tutto cifrato tranne tbl, recordId, status). */
export interface StoredConflict {
  id: string
  createdAt: string
  updatedAt: string
  tbl: string
  recordId: string
  kind: ConflictView['kind']
  status: ConflictView['status']
  lostAt: string
  lostVer?: string
  winnerVer?: string
  /** La riga persa così com'era (con il suo payload cifrato), senza file. */
  lostRow?: Record<string, unknown>
  /**
   * Foto/documenti: il file della versione persa è conservato col conflitto (campi
   * image e thumb della riga locale, cifrati con la chiave di quella versione; nel cloud
   * in <uid>/conflicts/<id>/). Solo finché il conflitto è aperto.
   */
  file?: boolean
  /** Paziente a cui appartiene il dato (per cancellarlo con lui anche se il dato non c'è più). */
  patientId?: string
  resolution?: ConflictView['resolution']
  /** Vedi ConflictView.unsentEdit. */
  unsentEdit?: boolean
}

/**
 * Quante versioni precedenti si ricordano. Le versioni mai uscite dal telefono non
 * entrano (vedi lineIn), quindi bastano per molti giri di modifiche tra dispositivi;
 * oltre, un conflitto vero resta riconosciuto e al massimo se ne segnala uno in più.
 */
const ANC_MAX = 128
const newVer = () => toB64Url(randomBytes(9))
/** Una nuova versione che discende da `prev`. */
export function lineage(prev?: Lineage, extra: string[] = []): { ver: string; anc: string[] } {
  const anc = [...(prev?.ver ? [prev.ver] : []), ...extra, ...(prev?.anc ?? [])]
  return { ver: newVer(), anc: [...new Set(anc)].slice(0, ANC_MAX) }
}

interface PhotoRow extends Row {
  patientId: string
  date: string
  image: Uint8Array<ArrayBuffer>
  thumb: Uint8Array<ArrayBuffer>
}

type SettingsRow = Settings

/** Modifica locale ancora da inviare al cloud (una per record: l'ultima vince). */
/**
 * Lapide già inviata (o ricevuta): discendenza dell'ultima cancellazione nota di un record.
 * Serve a riconoscere una modifica fatta altrove senza aver visto la cancellazione
 * anche dopo che la lapide ha lasciato la coda. Locale, senza dati clinici.
 */
export interface Grave {
  tbl: string
  id: string
  at: string
  ver: string
  anc: string[]
}

export interface OutboxEntry {
  tbl: string
  id: string
  /** Quando è avvenuta (ISO): per una cancellazione è la data della lapide. */
  at: string
  /** Solo per le cancellazioni: discendenza della lapide (viaggia cifrata con essa). */
  ver?: string
  anc?: string[]
  /** Versione della riga che un invio ha già letto (può essere arrivata al cloud): vedi lineIn. */
  sent?: string
  /**
   * Solo per la lapide di un paziente: i dati suoi che questo telefono conosceva e ha
   * cancellato con lui, come "tabella:id:versione" (viaggia cifrato con la lapide, vedi P2).
   * Anche per la lapide di una visita: la copia dei suoi appunti non approvati (chairNotes), se c'era.
   */
  children?: string[]
  /**
   * Solo per la lapide di un paziente: versione dell'ultima modifica della sua scheda, ancora in
   * coda quando è stato cancellato. Se il paziente torna (P2) su un telefono che non l'ha mai ricevuta,
   * quella modifica non c'è più: va detto. Solo il codice della versione, mai i dati (GDPR).
   */
  unsent?: string
}

/** Le tabelle dei dati di un paziente (con indice [patientId+date]): si cancellano con lui. */
/** Quante versioni precedenti di ogni dato del paziente porta la sua lapide (vedi P2). */
const CHILD_ANC = 16
/** OutboxEntry.sent di una riga che può essere già nel cloud, senza sapere in quale versione. */
export const SENT_UNKNOWN = '*'
/** Nell'elenco dei dati conosciuti: chi ha cancellato il paziente vede anche gli appunti In poltrona (app dalla v10). */
export const KNOWS_NOTES = 'chairNotes:*:'
export const PATIENT_CHILD_TABLES = ['appointments', 'visits', 'photos', 'consents', 'shares', 'aiNotes', 'chairNotes'] as const

/** Stato della sincronizzazione su questo telefono (id fisso 'sync'). */
export interface SyncMetaRow {
  id: 'sync'
  [k: string]: unknown
}

export class AgendaDB extends Dexie {
  studios!: Table<Row, string>
  treatmentTypes!: Table<Row, string>
  patients!: Table<Row, string>
  appointments!: Table<Row, string>
  visits!: Table<Row, string>
  photos!: Table<PhotoRow, string>
  settings!: Table<SettingsRow, string>
  vault!: Table<VaultRecord, string>
  outbox!: Table<OutboxEntry, [string, string]>
  syncMeta!: Table<SyncMetaRow, string>
  shares!: Table<Row, string>
  consents!: Table<Row, string>
  aiNotes!: Table<Row, string>
  payments!: Table<Row, string>
  ecm!: Table<Row, string>
  deadlines!: Table<Row, string>
  docs!: Table<PhotoRow, string>
  conflicts!: Table<Row, string>
  worked!: Table<Row, string>
  graves!: Table<Grave, [string, string]>
  recovery!: Table<SnapshotHeader, string>
  recoveryRows!: Table<{ n?: number; snap: string; tbl: string; row: unknown }, number>
  chairSessions!: Table<ChairSessionRow, string>
  chairDrafts!: Table<ChairDraftRow, string>
  chairNotes!: Table<ChairNoteRow, string>

  constructor(name: string) {
    super(name)
    this.version(1).stores({
      studios: 'id',
      treatmentTypes: 'id',
      patients: 'id, *studioIds',
      appointments: 'id, date, [studioId+date], [patientId+date]',
      visits: 'id, date, [patientId+date], appointmentId',
      photos: 'id, [patientId+date]',
      settings: 'id',
      vault: 'id',
    })
    // v2: coda delle modifiche da sincronizzare e stato della sincronizzazione.
    this.version(2).stores({
      outbox: '[tbl+id]',
      syncMeta: 'id',
    })
    // v3: registro delle condivisioni e consensi firmati (strumenti GDPR).
    this.version(3).stores({
      shares: 'id, date, [patientId+date]',
      consents: 'id, [patientId+date]',
    })
    // v4: note scritte dalla tua AI (collegamento sul PC, cartella mcp/).
    this.version(4).stores({
      aiNotes: 'id, date, [patientId+date]',
    })
    // v5: lavoro — pagamenti degli studi, corsi ECM, scadenze, documenti personali.
    this.version(5).stores({
      payments: 'id, date, [studioId+date]',
      ecm: 'id, date',
      deadlines: 'id, due',
      docs: 'id, date',
    })
    // v6: versioni parallele conservate dalla sincronizzazione (conflitti da rivedere).
    this.version(6).stores({
      conflicts: 'id, [tbl+recordId], status',
      // Solo locale (mai sincronizzata né nei backup): ultima cancellazione nota per record.
      graves: '[tbl+id], at',
    })
    // v7: istantanee locali prima di un ripristino (P4). Mai sincronizzate né nei backup.
    this.version(7).stores({
      recovery: 'id, seq',
      recoveryRows: '++n, snap, [snap+tbl]',
    })
    // v8: In poltrona v2, Fase 2 — sedute e versioni di bozza (vedi chairLocal.ts). SOLO LOCALI e cifrate:
    // mai sincronizzate, mai nei backup, mai nelle istantanee (LOCAL_ONLY_TABLES).
    this.version(8).stores(CHAIR_STORES)
    // v9: sedute pagabili dei pazienti eliminati, senza niente che li identifichi (vedi workedRow).
    this.version(9)
      .stores({ worked: 'id, date' })
      .upgrade((tx) => forgetUnknownDeletions(tx, 'worked'))
    // v10: copia cifrata degli appunti In poltrona non approvati, una per seduta (vedi domain/chair/copy.ts):
    // sincronizzata e nei backup. Le sedute già presenti ricevono la loro al primo riallineamento.
    this.version(10)
      .stores({ chairNotes: 'id, [patientId+date]' })
      .upgrade((tx) => forgetUnknownDeletions(tx, 'chairNotes'))
  }
}

/**
 * Un'app che non conosceva ancora `tbl`, dopo "vince il backup", accodava lapidi per le righe viste nel cloud:
 * inviarle dopo l'aggiornamento le cancellerebbe da tutti i dispositivi. Una tabella appena nata non può averne di
 * vere: si tolgono e la tabella si riscarica.
 */
export async function forgetUnknownDeletions(tx: Transaction, tbl: string) {
  if (!(await tx.table('outbox').filter((e) => e.tbl === tbl).delete())) return
  const meta = (await tx.table('syncMeta').get('sync')) as { skipped?: { tables: string[] } } | undefined
  if (meta) await tx.table('syncMeta').put({ ...meta, skipped: { tables: [...new Set([...(meta.skipped?.tables ?? []), tbl])], fromRev: 1 } })
}

/** Intestazione di un'istantanea (le righe sono in recoveryRows, così come erano: già cifrate). */
export interface SnapshotHeader {
  id: string
  /** Ordine di creazione (non dipende dall'orologio del telefono). */
  seq: number
  at: string
  reason: SnapshotReason
  rows: number
  /** Generazione del collegamento scritta dall'operazione distruttiva (vedi undoRestore). */
  linkAfter?: string
  /** L'istantanea conosce le righe contabili (`worked`): senza, è di un'app più vecchia e su quelle non dice niente. */
  worked?: boolean
}
export type SnapshotReason = 'import' | 'cloud' | 'adopt' | 'undo'
/** Istantanee tenute al massimo (la più recente e quella prima). */
export const MAX_SNAPSHOTS = 2
/** Dopo quanti giorni un'istantanea si cancella da sola. */
export const SNAPSHOT_DAYS = 30
/**
 * Tabelle cifrate SOLO LOCALI (In poltrona, Fase 2): mai nella coda della sincronizzazione (non sono in
 * SYNC_TABLES), mai nei backup (non sono in ENCRYPTED_TABLES; un backup che le contiene le ignora), mai nelle
 * istantanee (SNAPSHOT_EXCLUDED). Al loro posto viaggia la copia `chairNotes`, che è una tabella come le altre.
 */
export const LOCAL_ONLY_TABLES = ['chairSessions', 'chairDrafts'] as const
/** Tabelle che non entrano in un'istantanea (le istantanee stesse e le tabelle di lavoro di In poltrona). */
const SNAPSHOT_EXCLUDED: readonly string[] = ['recovery', 'recoveryRows', ...LOCAL_ONLY_TABLES]

/** Errori di spazio pieno durante una transazione (nessun dato è cambiato): InsufficientSpaceError. */
export function spaceError(e: unknown): unknown {
  const all = [e, (e as { inner?: unknown })?.inner, ...((e as { failures?: unknown[] })?.failures ?? [])]
  const quota = all.some((x) => {
    const o = x as { name?: string; message?: string } | undefined
    return o?.name === 'QuotaExceededError' || /quota/i.test(o?.message ?? '')
  })
  return quota ? new InsufficientSpaceError() : e
}

/** I dati di questo dispositivo sono stati sostituiti con quelli di un'altra agenda: niente è stato scritto. */
export class VaultReplacedError extends Error {
  constructor() {
    super("I dati di questo dispositivo sono stati sostituiti in un'altra finestra: l'operazione non è stata eseguita. Riapri l'app.")
    this.name = 'VaultReplacedError'
  }
}

export class InsufficientSpaceError extends Error {
  constructor() {
    super(
      'Spazio insufficiente per conservare una copia di sicurezza prima del ripristino. Esporta un backup su file e libera spazio, poi riprova. Nessun dato è stato modificato.',
    )
  }
}

/** Le tabelle cifrate e i loro campi in chiaro (oltre a id, createdAt, updatedAt). */
const PLAIN: Record<string, readonly string[]> = {
  studios: [],
  treatmentTypes: [],
  patients: ['studioIds'],
  appointments: ['date', 'time', 'durationMin', 'studioId', 'patientId', 'treatmentTypeId', 'status'],
  visits: ['patientId', 'appointmentId', 'date', 'studioId', 'treatmentTypeId'],
  photos: ['patientId', 'visitId', 'date'],
  shares: ['patientId', 'date'],
  consents: ['patientId', 'date'],
  aiNotes: ['date', 'patientId', 'appointmentId'],
  payments: ['studioId', 'date'],
  ecm: ['date'],
  deadlines: ['due'],
  docs: ['date'],
  conflicts: ['tbl', 'recordId', 'status', 'file', 'patientId'],
  chairNotes: ['patientId', 'date'],
  worked: ['date', 'studioId', 'treatmentTypeId', 'durationMin', 'status'],
}

/**
 * Riga contabile di una seduta di un paziente eliminato, o undefined se non può valere un compenso.
 * - Stesso id della seduta: due telefoni che eliminano lo stesso paziente scrivono la stessa riga, e se la seduta
 *   torna (backup vecchio, P2) si conta una volta sola.
 * - L'ora `at` è quella della seduta (vedi workedAt), mai quella dell'eliminazione, e createdAt è uguale per tutte:
 *   altrimenti gli orari direbbero quali righe erano dello stesso paziente.
 * - Solo campi che la seduta ha già in chiaro su questo dispositivo, quindi payload vuoto: si può scrivere dentro
 *   una transazione (cifrare no) e anche nelle istantanee di un'altra cassaforte. Nel cloud va tutta cifrata.
 */
function workedRow(a: Row, at: string, prev?: Row): Row | undefined {
  if (a.status !== 'fatto' && a.status !== 'non_presentato') return undefined
  const data = Object.fromEntries(PLAIN.worked.map((k) => [k, a[k]]))
  return { id: a.id, createdAt: WORKED_CREATED, updatedAt: at, ...data, payload: '', ...lineage(prev && trustedLineage(prev)), verAt: at }
}
const WORKED_CREATED = '2000-01-01T00:00:00.000Z'
/**
 * Un attimo dopo la versione della seduta da cui la riga discende. Così fra più dispositivi vale la seduta più
 * recente, non l'ultimo che elimina il paziente (che può non aver visto una modifica o una cancellazione).
 */
const workedAt = (appointmentAt: string) => nextStamp(appointmentAt, appointmentAt)
/** Mai pagabile, per quanto se ne sa qui: non serve nemmeno dire agli altri dispositivi che non lo è. */
const neverWorked = (a: Row, known: string | undefined) => a.status === 'previsto' && !a.anc?.length && !known
/** Tabelle con file cifrati a parte (campi image e thumb, ognuno con la sua chiave per file). */
export const BLOB_TABLES = ['photos', 'docs']
const ALWAYS_PLAIN = ['id', 'createdAt', 'updatedAt']
const ENCRYPTED_TABLES = Object.keys(PLAIN)
/** Tabelle che viaggiano verso il cloud (cifrate una seconda volta, per intero). */
export const SYNC_TABLES = ENCRYPTED_TABLES

const MIN = '0000-00-00'
const MAX = '9999-99-99'

function byDateTime(a: AppointmentSlot, b: AppointmentSlot) {
  return a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date)
}

/** Dalla più recente; nello stesso giorno dall'ultima creata (uguale su ogni dispositivo). */
function latestFirst(a: Row, b: Row) {
  return (b.date as string).localeCompare(a.date as string) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
}

export interface DexieStoreOptions {
  dbName?: string
  /** Parametri Argon2id più leggeri, solo per i test. */
  fastKdfForTests?: boolean
}

export type AgendaStore = DataStore & {
  /**
   * Istantanea dello stato attuale, da chiamare DENTRO una transazione su tutte le tabelle
   * (db.tables) prima di un'operazione distruttiva: o tutto o niente (P4).
   */
  snapshotIn(reason: SnapshotReason, linkAfter?: string): Promise<void>
  /** Controlla prima che ci sia spazio per un'istantanea (InsufficientSpaceError se no). */
  checkSnapshotSpace(): Promise<void>
  /** Toglie un paziente cancellato (e i suoi dati e conflitti) dalle istantanee; dentro una transazione con recovery e recoveryRows. */
  purgePatientFromSnapshots(patientId: string): Promise<void>
  /** Cifra un record come riga della tabella (usato dalla sincronizzazione per i conflitti). */
  encodeRow(table: string, rec: { id: string } & Record<string, unknown>): Promise<Row>
  db: AgendaDB
  vault: Vault
  /** Avvisa schermate e altre schede di dati cambiati dall'esterno (sincronizzazione). */
  notifyChanged(): void
  /** Mette in coda per il cloud tutte le righe esistenti (prima attivazione). */
  enqueueAll(): Promise<void>
}

export function createDexieStore(opts: DexieStoreOptions = {}): AgendaStore {
  const dbName = opts.dbName ?? 'agenda-igienista'
  const db = new AgendaDB(dbName)
  /** Dentro una transazione con vault, outbox e syncMeta. */
  async function putVaultIn(r: VaultRecord) {
    await db.vault.put(r)
    // Dopo la versione della cassaforte già vista dal cloud, anche con l'orologio indietro.
    const meta = (await db.syncMeta.get('sync')) as { vaultUpdatedAt?: string } | undefined
    await db.outbox.put({ tbl: 'vault', id: 'vault', at: nextStamp(meta?.vaultUpdatedAt) })
  }
  const vault = new Vault(
    {
      load: () => db.vault.get('vault'),
      save: (r) => db.transaction('rw', db.vault, db.outbox, db.syncMeta, () => putVaultIn(r)),
      update: (change) =>
        db.transaction('rw', db.vault, db.outbox, db.syncMeta, async () => putVaultIn(change(await db.vault.get('vault')))),
      loadAttempts: async () => {
        const r = (await db.table('vault').get('attempts')) as (AttemptState & { id: string }) | undefined
        return r && { failures: r.failures, waitUntil: r.waitUntil }
      },
      saveAttempts: async (st) => void (await db.table('vault').put({ id: 'attempts', ...st })),
      // Riga 'device': solo su questo dispositivo, mai in coda per il cloud né nei backup.
      loadDevice: async () => {
        const r = (await db.table('vault').get('device')) as (DeviceUnlock & { id: string }) | undefined
        return r && { requireUnlock: r.requireUnlock, key: r.key }
      },
      saveDevice: async (d, vaultId) => {
        await db.transaction('rw', db.vault, db.recovery, db.recoveryRows, async () => {
          // Dati sostituiti nel frattempo (un'altra scheda): la chiave vecchia non finisce nella cassaforte nuova.
          if (d.key && (await db.vault.get('vault'))?.createdAt !== vaultId) return
          await db.table('vault').put({ id: 'device', ...d })
          // Le copie di recupero fatte da versioni precedenti dell'app possono contenere la chiave.
          if (d.requireUnlock) await scrubSnapshotKeysIn()
        })
        channel?.postMessage('changed')
      },
    },
    opts.fastKdfForTests ? { algo: 'argon2id', memorySize: 1024, iterations: 1, parallelism: 1 } : undefined,
  )

  // ---- Notifica delle modifiche (anche tra schede e verso il service worker) ----
  const listeners = new Set<() => void>()
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`${dbName}-changes`) : null
  const emitLocal = () => {
    cache.clear()
    listeners.forEach((l) => l())
  }
  const changed = () => {
    emitLocal()
    channel?.postMessage('changed')
  }
  if (channel) {
    channel.onmessage = () => {
      emitLocal()
      // L'altra scheda può aver sostituito i dati (altra agenda) o attivato il blocco.
      void vault.refresh().catch(() => {})
    }
  }

  /**
   * Da chiamare prima di cifrare; la funzione restituita va chiamata come prima riga DENTRO la transazione di
   * scrittura (che deve comprendere db.vault). Se nel frattempo i dati sono stati sostituiti con quelli di
   * un'altra agenda (ripristino o collegamento, anche in un'altra scheda), la riga cifrata con la chiave
   * vecchia sarebbe illeggibile per sempre: non si scrive niente.
   */
  function writeGuard(): () => Promise<void> {
    vault.key()
    const id = vault.openedId
    return async () => {
      if ((await db.vault.get('vault'))?.createdAt === id) return
      // Fuori dalla transazione: chi ascolta il blocco rilegge i dati.
      setTimeout(() => void vault.refresh().catch(() => {}), 0)
      throw new VaultReplacedError()
    }
  }

  // ---- Cache in memoria delle tabelle piccole decifrate; si svuota al blocco ----
  const cache = new Map<string, Promise<unknown[]>>()
  vault.onChange(() => {
    cache.clear()
    listeners.forEach((l) => l())
  })

  // ---- Coda per il cloud: da chiamare dentro la transazione della scrittura ----
  function track(tbl: string, id: string, at = nowIso(), lin?: Lineage & { children?: string[]; unsent?: string }) {
    return db.outbox.put({ tbl, id, at, ...(lin ?? {}) })
  }
  /**
   * Discendenza della nuova versione di un record, da calcolare DENTRO la transazione
   * della scrittura (con outbox). Se la versione precedente non è mai uscita dal
   * telefono (in coda e mai letta da un invio), nessun altro può averla vista: non
   * entra tra le antenate. Così cento salvataggi automatici non riempiono la lista.
   */
  async function lineIn(tbl: string, id: string, prev?: Lineage, extra: string[] = []): Promise<{ ver: string; anc: string[] }> {
    if (!prev?.ver) return lineage(prev, extra)
    const p = await db.outbox.get([tbl, id])
    return lineage(p && p.sent !== prev.ver && p.sent !== SENT_UNKNOWN ? { anc: prev.anc } : prev, extra)
  }
  /** Come lineIn, per la riga nuova (con updatedAt `at`): vedi Row.verAt. */
  async function rowLine(tbl: string, id: string, at: string, prev?: Lineage, extra: string[] = []) {
    return { ...(await lineIn(tbl, id, prev, extra)), verAt: at }
  }
  /** Una versione e le sue precedenti più recenti, come le elenca una lapide (vedi OutboxEntry.children). */
  const childEntry = (t: string, id: string, l: Lineage) => `${t}:${id}:${[l.ver ?? '', ...(l.anc ?? []).slice(0, CHILD_ANC)].join('|')}`
  /**
   * Gli appunti non approvati che si conoscono di una visita che si sta cancellando (anche se già scartati). Chi
   * riceve la lapide e ne ha altri, scritti senza vederla, non li perde. Prima di cancellare la copia.
   */
  async function knownNotes(visitId: string): Promise<string[]> {
    const row = await db.chairNotes.get(visitId)
    const gone = row ? undefined : ((await db.outbox.get(['chairNotes', visitId])) ?? (await db.graves.get(['chairNotes', visitId])))
    const l = row ? trustedLineage(row) : gone
    return l ? [childEntry('chairNotes', visitId, l)] : []
  }
  /** Dentro la transazione che cancella la seduta (con chairNotes, outbox e graves). */
  async function dropCopy(visitId: string) {
    const prev = await db.chairNotes.get(visitId)
    if (!prev) return
    await db.chairNotes.delete(visitId)
    await track('chairNotes', visitId, nextStamp(prev.updatedAt), await lineIn('chairNotes', visitId, trustedLineage(prev)))
  }
  async function removeIn(table: 'appointments' | 'visits' | 'photos' | 'payments' | 'ecm' | 'deadlines' | 'docs', id: string) {
    const guard = writeGuard()
    await db.transaction('rw', db[table], db.outbox, db.worked, db.graves, db.vault, async () => {
      await guard()
      const prev = await db[table].get(id)
      await db[table].delete(id)
      // La lapide è sempre più recente della versione che cancella (vedi nextStamp)
      // e ne discende (vedi lineage): così le modifiche parallele si riconoscono.
      const at = nextStamp(prev?.updatedAt)
      if (table === 'appointments') await unworkIn(prev, id, at)
      await track(table, id, at, prev ? await lineIn(table, id, prev) : undefined)
    })
    changed()
  }

  // ---- Codifica/decodifica righe ----
  async function encode<T extends { id: string }>(table: string, rec: T, key = vault.key()): Promise<Row> {
    const plainKeys = [...ALWAYS_PLAIN, ...PLAIN[table]]
    const row: Row = { id: rec.id, createdAt: '', updatedAt: '', payload: '' }
    const secret: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(rec)) {
      if (plainKeys.includes(k)) row[k] = v
      else secret[k] = v
    }
    row.payload = await encryptJson(key, secret, aad(table, rec.id))
    return row
  }

  async function decode<T>(table: string, row: Row, key = vault.key()): Promise<T> {
    const { payload, ver: _ver, anc: _anc, verAt: _verAt, ...plain } = row
    // Le righe contabili non hanno una parte cifrata (vedi workedRow), ma si leggono solo a cassaforte aperta.
    const secret = table === 'worked' && !payload ? {} : await decryptJson<Record<string, unknown>>(key, payload, aad(table, row.id))
    const out: Record<string, unknown> = { ...secret, ...plain }
    // Righe scritte da versioni vecchie dell'app possono avere ver/anc dentro il payload.
    delete out.ver
    delete out.anc
    delete out.verAt
    if (BLOB_TABLES.includes(table) || table === 'conflicts') {
      delete out.image
      delete out.thumb
      delete out.fileKey
    }
    return out as T
  }

  async function decodeAll<T>(table: string, rows: Row[]): Promise<T[]> {
    return Promise.all(rows.map((r) => decode<T>(table, r)))
  }

  /** Solo le colonne in chiaro di una riga: niente da decifrare. Ad app bloccata però non si legge comunque. */
  function plainRow<T>(table: string, row: Row): T {
    return Object.fromEntries([...ALWAYS_PLAIN, ...PLAIN[table]].map((k) => [k, row[k]])) as T
  }

  // ---- Scritture su una riga che può cambiare sotto (sincronizzazione, altre schede) ----
  /**
   * Versioni passate da questa scheda dell'app, per record e in ordine: quelle scritte qui (`own`)
   * e, prima di una nostra, quella arrivata da fuori che abbiamo sostituito (`foreign`, cifrata).
   * Un modulo che salva da solo più volte può tenere l'updatedAt con cui è stato aperto: le versioni
   * nostre successive non sono modifiche di altri, quelle arrivate da fuori sì. Solo in memoria.
   */
  const history = new Map<string, { at: string; foreign?: Row; kept?: boolean }[]>()
  const ownVers = new Set<string>()
  const isOwn = (row: Row) => {
    const v = trustedLineage(row).ver
    return !!v && ownVers.has(v)
  }
  /** Da chiamare a transazione riuscita. */
  function noteWrite(table: string, id: string, prev: Row | undefined, ver: string, at: string) {
    const k = `${table}:${id}`
    const list = history.get(k) ?? []
    if (prev && !isOwn(prev)) {
      const { image: _i, thumb: _t, ...row } = prev
      list.push({ at: prev.updatedAt, foreign: row as Row })
    }
    list.push({ at })
    history.set(k, list)
    ownVers.add(ver)
  }
  const sameRow = (a: Row | undefined, b: Row | undefined) => a?.updatedAt === b?.updatedAt && a?.ver === b?.ver

  /** L'ora dopo cui deve stare la prossima versione: la riga attuale o, se non c'è, la sua ultima cancellazione nota. */
  async function lastKnownAt(tbl: string, id: string, cur: Row | undefined): Promise<string | undefined> {
    if (cur) return cur.updatedAt
    const at = [(await db.graves.get([tbl, id]))?.at, (await db.outbox.get([tbl, id]))?.at]
    return at.filter((x): x is string => !!x).sort().pop()
  }

  /** Contenuto confrontabile di un record: chiavi in ordine, senza ore. */
  function contentOf(rec: object): string {
    const sort = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(sort)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sort(x)]))
          : v
    const { createdAt: _c, updatedAt: _u, ...rest } = rec as Record<string, unknown>
    return JSON.stringify(sort(rest))
  }

  /**
   * La versione che sta per essere sovrascritta senza che chi salva l'abbia vista: il modulo è
   * partito da `base` (l'updatedAt del record caricato), ma intanto la sincronizzazione o un'altra
   * scheda ne ha scritta un'altra. Si conserva come conflitto, come una modifica parallela (P1).
   */
  async function overwritten(table: string, cur: Row | undefined, base: string | undefined, next: object, key: CryptoKey): Promise<Row[]> {
    if (!cur || !base || base === cur.updatedAt) return []
    const list = history.get(`${table}:${cur.id}`) ?? []
    const unseen = list.slice(list.findIndex((h) => h.at === base) + 1).filter((h) => h.foreign && !h.kept).map((h) => h.foreign!)
    if (!isOwn(cur)) unseen.push(cur)
    const out: Row[] = []
    for (const lost of unseen) {
      if (contentOf(await decode<object>(table, lost, key)) === contentOf(next)) continue
      const rec = await conflictRecord(table, cur.id, { kind: 'edit', lostAt: lost.updatedAt, lostVer: trustedLineage(lost).ver, lostRow: lost })
      out.push(await encode('conflicts', rec, key))
    }
    return out
  }

  /** Dentro la transazione della scrittura (con conflicts e outbox). */
  async function keepOverwritten(conflicts: Row[]) {
    for (const c of conflicts) {
      if (await db.conflicts.get(c.id)) continue
      await db.conflicts.put(c)
      await track('conflicts', c.id, c.updatedAt)
    }
  }
  /** A transazione riuscita: le versioni già conservate non si ripropongono a ogni salvataggio automatico. */
  function markKept(table: string, id: string, conflicts: Row[]) {
    if (conflicts.length) for (const h of history.get(`${table}:${id}`) ?? []) if (h.foreign) h.kept = true
  }

  /**
   * Un dato (nuovo o modificato) di un paziente appena cancellato (qui o su un altro dispositivo, con il modulo
   * ancora aperto) resterebbe salvato ma invisibile: meglio un errore, con il testo ancora sullo schermo.
   * Dentro una transazione con patients, graves e outbox.
   */
  async function checkPatientAlive(table: string, patientId: unknown) {
    if (typeof patientId !== 'string' || !(PATIENT_CHILD_TABLES as readonly string[]).includes(table)) return
    if (await patientGone(patientId)) {
      throw new Error('Questo paziente è stato cancellato, forse da un altro dispositivo: il dato non è stato salvato. Copia ciò che hai scritto prima di uscire.')
    }
  }

  /** La scheda non c'è e si sa che è stata cancellata (non solo mai arrivata). */
  async function patientGone(id: string): Promise<boolean> {
    if (await db.patients.get(id)) return false
    return !!((await db.graves.get(['patients', id])) || (await db.outbox.get(['patients', id])))
  }

  /** Cifrare è asincrono e fuori transazione: se intanto la riga cambia si ricomincia dalla riga nuova. */
  async function retrying<R>(attempt: () => Promise<R | 'retry'>): Promise<R> {
    for (let i = 0; i < 10; i++) {
      const res = await attempt()
      if (res !== 'retry') return res
    }
    throw new Error('I dati stanno cambiando proprio adesso: riprova.')
  }

  async function saveIn<T extends { id: string; createdAt: string; updatedAt: string }>(
    table:
      | 'studios'
      | 'treatmentTypes'
      | 'patients'
      | 'appointments'
      | 'visits'
      | 'shares'
      | 'consents'
      | 'aiNotes'
      | 'payments'
      | 'ecm'
      | 'deadlines'
      | 'conflicts',
    input: Draft<T>,
    extraAnc: string[] = [],
    /** Adatta ciò che si salva alla riga attuale (rifatto se la riga cambia mentre si salva). */
    rebase?: (draft: Draft<T>, stored: T) => Draft<T>,
  ): Promise<T> {
    // La chiave di adesso vale per tutto il salvataggio: se l'app si blocca mentre si cifra (ritorno dal
    // background, blocco automatico) questo salvataggio finisce lo stesso. Uno iniziato dopo il blocco no.
    const key = vault.key()
    const guard = writeGuard()
    const id = input.id ?? newId()
    const record = await retrying<T>(async () => {
      const existing = (await db[table].get(id)) as Row | undefined
      const draft = rebase && existing ? rebase(input, await decode<T>(table, existing, key)) : input
      const floor = await lastKnownAt(table, id, existing)
      const now = nextStamp(floor)
      const rec = { ...draft, id, createdAt: existing?.createdAt ?? now, updatedAt: now } as unknown as T
      // Le proprietà undefined non vanno nel payload.
      const clean = JSON.parse(JSON.stringify(rec)) as T
      const enc = await encode(table, clean, key)
      const conflict = table === 'conflicts' ? [] : await overwritten(table, existing, draft.updatedAt, clean, key)
      let ver = ''
      const res = await db.transaction('rw', [...new Set<Table>([db[table], db.outbox, db.conflicts, db.graves, db.patients, db.vault])], async () => {
        await guard()
        const cur = (await db[table].get(id)) as Row | undefined
        if (!sameRow(cur, existing) || (await lastKnownAt(table, id, cur)) !== floor) return 'retry' as const
        await checkPatientAlive(table, (clean as { patientId?: unknown }).patientId)
        const line = await rowLine(table, id, now, cur, extraAnc)
        await db[table].put({ ...enc, ...line })
        await track(table, id, now)
        await keepOverwritten(conflict)
        ver = line.ver
        return rec
      })
      if (res !== 'retry') {
        noteWrite(table, id, existing, ver, now)
        markKept(table, id, conflict)
      }
      return res
    })
    changed()
    return record
  }

  function cachedAll<T>(table: 'studios' | 'treatmentTypes' | 'patients'): Promise<T[]> {
    vault.key()
    let p = cache.get(table)
    if (!p) {
      p = db[table].toArray().then((rows) => decodeAll<T>(table, rows))
      cache.set(table, p)
      p.catch(() => cache.delete(table))
    }
    return p as Promise<T[]>
  }

  // ---- Foto ----
  async function photoFileKey(row: PhotoRow, table = 'photos'): Promise<{ meta: Photo; key: CryptoKey }> {
    const { payload, ver: _ver, anc: _anc, ...plain } = row
    const secret = await decryptJson<Record<string, unknown>>(vault.key(), payload, aad(table, row.id))
    const key = await importRawKey(fromB64Url(secret.fileKey as string))
    const meta = { ...secret, ...plain } as Record<string, unknown>
    delete meta.image
    delete meta.thumb
    delete meta.fileKey
    return { meta: meta as unknown as Photo, key }
  }

  async function readPhotoBytes(id: string, which: 'image' | 'thumb', table: 'photos' | 'docs' = 'photos'): Promise<Blob | undefined> {
    const row = await db[table].get(id)
    if (!row) return undefined
    const { meta, key } = await photoFileKey(row, table)
    const bytes = await decryptBytes(key, row[which], aad(table, id, which))
    if (which === 'thumb' && !bytes.length) return undefined
    return new Blob([bytes], { type: which === 'thumb' ? 'image/jpeg' : meta.mime })
  }

  // ---- Documenti personali: come le foto, un file cifrato con una chiave sua ----
  async function saveDoc(input: import('./types').WorkDocInput): Promise<WorkDoc> {
    vault.key()
    const newDocId = newId()
    const meta = await retrying(() => saveDocOnce(input, newDocId))
    changed()
    return meta
  }

  async function saveDocOnce(input: import('./types').WorkDocInput, newDocId: string): Promise<WorkDoc | 'retry'> {
    const guard = writeGuard()
    const old = input.id ? await db.docs.get(input.id) : undefined
    const now = nextStamp(old?.updatedAt)
    if (input.id && !old) throw new Error('Documento non trovato')
    if (!old && !input.file) throw new Error('Scegli il file del documento.')
    const id = old?.id ?? newDocId
    // Il payload del documento esistente: metadati del file e chiave del file.
    const prevMeta = old
      ? await decryptJson<WorkDoc & { fileKey: string }>(vault.key(), old.payload, aad('docs', id))
      : undefined
    const meta: WorkDoc = {
      id,
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
      title: input.title,
      category: input.category,
      date: input.date,
      expires: input.expires,
      notes: input.notes,
      mime: input.file ? input.file.type || 'application/octet-stream' : prevMeta!.mime,
      fileName: input.file ? input.fileName || 'documento' : prevMeta!.fileName,
      size: input.file ? input.file.size : prevMeta!.size,
    }
    const clean = JSON.parse(JSON.stringify(meta)) as WorkDoc
    let row: PhotoRow
    if (input.file) {
      // File nuovo: chiave nuova.
      const rawKey = randomBytes(32)
      const fileKey = await importRawKey(rawKey)
      row = (await encode('docs', { ...clean, fileKey: toB64Url(rawKey) })) as PhotoRow
      rawKey.fill(0)
      row.image = await encryptBytes(fileKey, new Uint8Array(await input.file.arrayBuffer()), aad('docs', id, 'image'))
      const thumb = input.thumb ? new Uint8Array(await input.thumb.arrayBuffer()) : new Uint8Array(0)
      row.thumb = await encryptBytes(fileKey, thumb, aad('docs', id, 'thumb'))
    } else {
      row = { ...old!, ...(await encode('docs', { ...clean, fileKey: prevMeta!.fileKey })) } as PhotoRow
    }
    return db.transaction('rw', db.docs, db.outbox, db.vault, async () => {
      await guard()
      if (!sameRow(await db.docs.get(id), old)) return 'retry' as const
      const line = await rowLine('docs', id, now, old)
      await db.docs.put({ ...row, ...line })
      await track('docs', id, now)
      return meta
    })
  }

  /**
   * La versione persa di un conflitto diventa la nuova versione attuale. Discende sia
   * da lei sia dalla versione che l'aveva superata (`extra`): sugli altri telefoni non
   * è una modifica parallela e non crea un nuovo conflitto.
   */
  async function restoreVersion(tbl: string, recordId: string, lostRow: Row, extra: string[], file?: { image: Uint8Array<ArrayBuffer>; thumb: Uint8Array<ArrayBuffer> }, seen?: string) {
    if (tbl === 'photos' || tbl === 'docs') {
      const guard = writeGuard()
      const cur = await db[tbl].get(recordId)
      const lostSecret = await decryptJson<Record<string, unknown>>(vault.key(), lostRow.payload, aad(tbl, recordId))
      let next: Record<string, unknown>
      let bytes: { image: Uint8Array<ArrayBuffer>; thumb: Uint8Array<ArrayBuffer> }
      if (file) {
        // Il file della versione persa è stato conservato: torna tutto, file compreso.
        const { payload: _p, ver: _v, anc: _a, image: _i, thumb: _t, ...plain } = lostRow
        next = { ...lostSecret, ...plain }
        bytes = file
      } else {
        // Solo i dati (didascalia, titolo…): il file resta quello attuale.
        if (!cur) throw new Error('Il file non esiste più su questo dispositivo: non si può ripristinare questa versione.')
        const secret = await decryptJson<Record<string, unknown>>(vault.key(), cur.payload, aad(tbl, recordId))
        const keep = tbl === 'docs' ? { mime: secret.mime, fileName: secret.fileName, size: secret.size } : { mime: secret.mime }
        const { payload: _p, ver: _v, anc: _a, image: _i, thumb: _t, ...plain } = lostRow
        next = { ...lostSecret, ...plain, ...keep, fileKey: secret.fileKey }
        bytes = { image: cur.image, thumb: cur.thumb }
      }
      next = { ...next, id: recordId, createdAt: cur?.createdAt ?? lostRow.createdAt, updatedAt: nextStamp(cur?.updatedAt ?? lostRow.updatedAt) }
      const enc = await encode(tbl, JSON.parse(JSON.stringify(next)) as { id: string })
      await db.transaction('rw', db[tbl], db.outbox, db.vault, async () => {
        await guard()
        const now = await db[tbl].get(recordId)
        await db[tbl].put({ ...enc, ...bytes, ...(await rowLine(tbl, recordId, next.updatedAt as string, now, extra)) } as PhotoRow)
        await track(tbl, recordId, next.updatedAt as string)
      })
      changed()
      return
    }
    const lost = await decode<Record<string, unknown>>(tbl, lostRow)
    const { createdAt: _c, updatedAt: _u, ...draft } = lost
    await saveIn(tbl as 'visits', { ...(draft as object), id: recordId, updatedAt: seen } as Draft<Visit>, extra)
  }

  async function removeAny(tbl: string, id: string) {
    if (tbl === 'patients') return store.patients.remove(id)
    // Con la visita se ne vanno anche i suoi appunti In poltrona.
    if (tbl === 'visits') return store.visits.remove(id)
    const guard = writeGuard()
    const leavingPatients = tbl === 'appointments' ? await leavingConflicts((await db.appointments.get(id))?.patientId) : []
    await db.transaction('rw', [...new Set<Table>([db.table(tbl), db.outbox, db.worked, db.graves, db.conflicts, db.vault])], async () => {
      await guard()
      const prev = (await db.table(tbl).get(id)) as Row | undefined
      if (!prev) return
      await db.table(tbl).delete(id)
      const at = nextStamp(prev.updatedAt)
      if (tbl === 'appointments') {
        // Con l'eliminazione del paziente ancora da confermare, la seduta se ne va perché se ne va lui: il compenso resta.
        const stillOpen = (await db.conflicts.bulkGet(leavingPatients)).some((c) => c?.status === 'open')
        if (stillOpen) await keepWorkedIn([prev])
        else await unworkIn(prev, id, at)
      }
      await track(tbl, id, at, await lineIn(tbl, id, prev))
    })
    changed()
  }

  // ---- Istantanee prima dei ripristini (P4) ----
  const snapshotTables = () => db.tables.filter((t) => !SNAPSHOT_EXCLUDED.includes(t.name))
  /** Righe per volta: poche per le tabelle con file (foto intere), così la memoria del telefono basta. */
  const chunkOf = (table: string) => (BLOB_TABLES.includes(table) || table === 'conflicts' ? 20 : 200)

  /**
   * Della cassaforte, in un'istantanea entra solo il record (chiave protetta dalla frase segreta). La riga
   * 'device' contiene la chiave usabile senza frase: una copia resterebbe sul disco anche dopo aver attivato
   * il blocco. 'attempts' (attesa dopo gli errori) riguarda il telefono, non i dati.
   */
  const inSnapshot = (table: string, row: unknown) => table !== 'vault' || (row as { id?: string }).id === 'vault'

  /** Toglie dalle istantanee le righe che le versioni precedenti dell'app vi copiavano per errore. */
  async function scrubSnapshotKeysIn() {
    // Dentro una transazione su recovery e recoveryRows, oppure da sola.
    for (const id of (await db.recovery.toCollection().primaryKeys()) as string[]) {
      await db.recoveryRows.where('[snap+tbl]').equals([id, 'vault']).filter((r) => !inSnapshot('vault', r.row)).delete()
    }
  }

  /** Scaduta? Un'ora nel futuro (orologio sbagliato allora) conta come adesso. */
  const expired = (h: SnapshotHeader) => {
    const at = Math.min(Date.parse(h.at), Date.now())
    return Date.now() - at > SNAPSHOT_DAYS * 86_400_000
  }

  async function dropSnapshot(id: string) {
    await db.recoveryRows.where('snap').equals(id).delete()
    await db.recovery.delete(id)
  }

  /**
   * Toglie un paziente cancellato da tutte le istantanee: lui, i suoi dati e i conflitti che lo
   * riguardano (anche quelli senza patientId, cercati per tbl+recordId). Va chiamata dentro una
   * transazione che comprende recovery e recoveryRows: sia quando si cancella qui, sia quando la
   * cancellazione arriva da un altro telefono (GDPR: un annullamento non lo riporta indietro).
   */
  async function purgePatientFromSnapshots(id: string) {
    for (const h of await db.recovery.toArray()) {
      const known = new Set<string>([`patients:${id}`])
      await db.recoveryRows.where('[snap+tbl]').equals([h.id, 'patients']).filter((r) => (r.row as Row).id === id).delete()
      for (const t of PATIENT_CHILD_TABLES) {
        const rows = db.recoveryRows.where('[snap+tbl]').equals([h.id, t]).filter((r) => (r.row as Row).patientId === id)
        const found = (await rows.toArray()).map((r) => r.row as Row)
        for (const r of found) known.add(`${t}:${r.id}`)
        if (t === 'appointments') await keepWorkedInSnapshot(h.id, found)
        await rows.delete()
      }
      await db.recoveryRows
        .where('[snap+tbl]')
        .equals([h.id, 'conflicts'])
        .filter((r) => {
          const c = r.row as Row & { tbl?: string; recordId?: string }
          return c.patientId === id || known.has(`${c.tbl}:${c.recordId}`)
        })
        .delete()
      const left = await db.recoveryRows.where('snap').equals(h.id).count()
      await db.recovery.update(h.id, { rows: left })
    }
  }

  /**
   * Come keepWorkedIn, per le sedute di un'istantanea: un annullamento di ripristino non riporta il paziente, ma
   * non deve nemmeno abbassare i compensi. Anche in coda, così dopo l'annullamento gli altri dispositivi la ricevono.
   */
  async function keepWorkedInSnapshot(snap: string, appts: Row[]) {
    if (!appts.length) return
    const inTable = (tbl: string) => db.recoveryRows.where('[snap+tbl]').equals([snap, tbl])
    const ids = new Set(appts.map((a) => a.id))
    const old = new Map((await inTable('worked').filter((r) => ids.has((r.row as Row).id)).toArray()).map((r) => [(r.row as Row).id, r]))
    for (const a of appts) {
      const prev = old.get(a.id)
      const queued = inTable('outbox').filter((r) => (r.row as OutboxEntry).tbl === 'worked' && (r.row as OutboxEntry).id === a.id)
      const known = [(prev?.row as Row | undefined)?.updatedAt, ...(await queued.toArray()).map((r) => (r.row as OutboxEntry).at)].filter((x): x is string => !!x).sort().pop()
      const at = workedAt(a.updatedAt)
      if (neverWorked(a, known) || (known && known >= at)) continue
      const row = workedRow(a, at, prev?.row as Row | undefined)
      if (prev) await db.recoveryRows.delete(prev.n!)
      if (row) await db.recoveryRows.add({ snap, tbl: 'worked', row })
      await queued.delete()
      await db.recoveryRows.add({ snap, tbl: 'outbox', row: { tbl: 'worked', id: a.id, at, ...(row ? {} : lineage(prev && trustedLineage(prev.row as Row))) } })
    }
  }

  /**
   * Le sedute pagabili di un paziente che si sta eliminando restano come righe contabili anonime. Dentro la
   * transazione dell'eliminazione, con worked, graves e outbox. Della stessa seduta si possono passare più versioni
   * (quella attuale e quelle perse nei conflitti aperti): vale la più recente.
   */
  async function keepWorkedIn(versions: Row[]) {
    for (const a of versions) {
      const prev = await db.worked.get(a.id)
      const known = await lastKnownAt('worked', a.id, prev)
      const at = workedAt(a.updatedAt)
      if (neverWorked(a, known) || (known && known >= at)) continue
      const row = workedRow(a, at, prev)
      if (row) {
        await db.worked.put(row)
        await track('worked', a.id, at)
      } else {
        await dropWorkedIn(a.id, at)
      }
    }
  }

  /** Via la riga contabile di una seduta, qui e (lapide con ora `at`) sugli altri dispositivi. */
  async function dropWorkedIn(id: string, at: string) {
    const prev = await db.worked.get(id)
    await db.worked.delete(id)
    await track('worked', id, at, await lineIn('worked', id, prev))
  }

  /**
   * Una seduta tolta apposta non si paga, nemmeno se un altro dispositivo ha eliminato il paziente senza saperlo:
   * la lapide parte anche se qui la riga contabile non c'è.
   */
  async function unworkIn(prev: Row | undefined, id: string, removedAt: string) {
    const kept = await db.worked.get(id)
    const known = await lastKnownAt('worked', id, kept)
    // Anche se qui risulta annullata: prima può essere stata "fatto", e un altro dispositivo può essere fermo lì.
    if (!prev ? !kept : neverWorked(prev, known)) return
    await dropWorkedIn(id, nextStamp(known, workedAt(removedAt)))
  }

  /** Conflitti aperti che aspettano la conferma dell'eliminazione del paziente (eliminato qui o altrove, non modifiche). */
  async function leavingConflicts(patientId: unknown): Promise<string[]> {
    if (typeof patientId !== 'string') return []
    const open = await db.conflicts.where('[tbl+recordId]').equals(['patients', patientId]).filter((c) => c.status === 'open').toArray()
    const kinds = await Promise.all(open.map((c) => decode<StoredConflict>('conflicts', c)))
    return kinds.filter((c) => c.kind !== 'edit').map((c) => c.id)
  }

  /**
   * Righe contabili da tenere quando i dati di questa agenda vengono sostituiti da altri che non le conoscono (backup
   * o istantanea di un'app più vecchia). Non quelle delle sedute che tornano: vale la seduta.
   */
  async function workedToKeep(vaultCreatedAt: unknown, comingBack: Iterable<string>): Promise<Row[]> {
    if ((await db.vault.get('vault'))?.createdAt !== vaultCreatedAt) return []
    const back = new Set(comingBack)
    return db.worked.filter((w) => !back.has(w.id)).toArray()
  }

  /**
   * Link della scheda ancora apribili. Un ripristino li toglierebbe dal registro, e con quello la possibilità di
   * revocarli: a cassaforte chiusa (telefono nuovo) non ce ne sono da tenere.
   */
  async function openLinkRows(): Promise<Row[]> {
    if (!vault.unlocked) return []
    const rows = (await db.shares.toArray()) as Row[]
    const all = await decodeAll<ShareRecord>('shares', rows)
    const open = new Set(all.filter((s) => s.linkId && !s.linkRevokedAt && !(s.linkExpiresAt && Date.parse(s.linkExpiresAt) < Date.now())).map((s) => s.id))
    return rows.filter((r) => open.has(r.id))
  }
  /** Dentro la transazione del ripristino, stessa agenda: rimette i link che mancano dei pazienti che ci sono. */
  async function keepOpenLinksIn(rows: Row[]) {
    for (const r of rows) {
      if ((await db.shares.get(r.id)) || !(await db.patients.get(r.patientId as string))) continue
      await db.shares.put(r as never)
      await track('shares', r.id, r.updatedAt)
    }
  }

  /** Versioni perse di sedute del paziente, ancora da scegliere: possono dire che la seduta è stata fatta. */
  const lostAppointments = (patientId: string) =>
    db.conflicts.where('status').equals('open').filter((c) => c.tbl === 'appointments' && c.patientId === patientId)

  /** Toglie le istantanee scadute e le più vecchie oltre `keep` (per ordine di creazione). */
  async function pruneSnapshotsIn(keep: number) {
    const all = await db.recovery.orderBy('seq').reverse().toArray()
    for (const [i, h] of all.entries()) if (i >= keep || expired(h)) await dropSnapshot(h.id)
  }

  /** Copia le righe di tutte le tabelle a pezzi (meno memoria con molte foto). */
  async function writeSnapshot(reason: SnapshotReason, linkAfter?: string): Promise<string> {
    const id = newId()
    let rows = 0
    for (const t of snapshotTables()) {
      const keys = await t.toCollection().primaryKeys()
      for (let i = 0; i < keys.length; i += chunkOf(t.name)) {
        const part = (await t.bulkGet(keys.slice(i, i + chunkOf(t.name)))).filter((r) => r !== undefined && inSnapshot(t.name, r))
        rows += part.length
        await db.recoveryRows.bulkAdd(part.map((row) => ({ snap: id, tbl: t.name, row })))
      }
    }
    const last = await db.recovery.orderBy('seq').last()
    await db.recovery.put({ id, seq: (last?.seq ?? 0) + 1, at: nowIso(), reason, rows, worked: true, ...(linkAfter ? { linkAfter } : {}) })
    return id
  }

  async function snapshotIn(reason: SnapshotReason, linkAfter?: string) {
    // Al massimo MAX_SNAPSHOTS compresa questa.
    await pruneSnapshotsIn(MAX_SNAPSHOTS - 1)
    await writeSnapshot(reason, linkAfter)
  }

  async function checkSnapshotSpace() {
    const est = await (globalThis as { navigator?: { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> } } }).navigator?.storage?.estimate?.().catch(() => undefined)
    if (!est?.quota || est.usage === undefined) return // non disponibile: decide la transazione (atomica)
    // L'uso comprende le istantanee già fatte: i dati di adesso sono circa uso / (1 + istantanee).
    const data = est.usage / (1 + (await db.recovery.count()))
    if (est.quota - est.usage < data * 1.2) throw new InsufficientSpaceError()
  }

  /** Ci sono dati da proteggere (oltre a cassaforte, impostazioni e stato della sync)? */
  async function hasData() {
    for (const t of snapshotTables()) {
      if (['vault', 'settings', 'syncMeta'].includes(t.name)) continue
      if ((await t.count()) > 0) return true
    }
    return false
  }

  /**
   * L'iscrizione alla notifica ad app chiusa vive in questo telefono, non nei dati: dopo aver sostituito le
   * impostazioni vale quella di prima (altrimenti l'app direbbe "attiva" su un telefono mai iscritto).
   */
  async function keepDeviceSettingsIn(before: Settings | undefined) {
    const now = await db.settings.get('app')
    if (!!now?.pushMorning === !!before?.pushMorning) return
    await db.settings.put({ ...DEFAULT_SETTINGS, ...now, id: 'app', pushMorning: !!before?.pushMorning })
  }

  /**
   * Contenuto cifrato di un backup: IV + dati. Le tabelle si trasformano in testo riga per riga dentro una
   * sola transazione di lettura: il backup è una fotografia coerente anche se nel frattempo si salva o si
   * cancella qualcosa (es. un paziente con i suoi appuntamenti), e le foto non stanno mai tutte in memoria
   * in più copie (con un anno di foto il telefono chiuderebbe l'app a metà).
   */
  async function sealBackup() {
    // Gli appunti In poltrona di adesso entrano nel backup con la loro copia.
    // Se non ci riescono (spazio pieno) il backup si fa lo stesso, con la loro ultima copia.
    await chairLocal.reconcile().catch(() => 0)
    const key = vault.key()
    const guard = writeGuard()
    const exportedAt = nowIso()
    const enc = new TextEncoder()
    const parts: Uint8Array[] = []
    let size = 0
    const add = (s: string) => {
      const b = enc.encode(s)
      parts.push(b)
      size += b.length
    }
    const vaultRec = await db.transaction('r', [...ENCRYPTED_TABLES.map((t) => db.table(t)), db.settings, db.vault], async () => {
      // La chiave in memoria deve essere quella della cassaforte che va nel file, o nessuno lo aprirebbe più.
      await guard()
      const rec = await vault.record()
      add('{')
      for (const t of ENCRYPTED_TABLES) {
        add(`${JSON.stringify(t)}:[`)
        const keys = await db.table(t).toCollection().primaryKeys()
        let first = true
        for (let i = 0; i < keys.length; i += chunkOf(t)) {
          for (const r of (await db.table(t).bulkGet(keys.slice(i, i + chunkOf(t)))) as PhotoRow[]) {
            const out = (BLOB_TABLES.includes(t) || t === 'conflicts') && r.image ? { ...r, image: toB64Url(r.image), thumb: toB64Url(r.thumb) } : r
            add((first ? '' : ',') + JSON.stringify(out))
            first = false
          }
        }
        add('],')
      }
      add(`"settings":${JSON.stringify(await db.settings.toArray())}}`)
      return rec
    })
    const plain = new Uint8Array(size)
    let at = 0
    for (let i = 0; i < parts.length; i++) {
      plain.set(parts[i], at)
      at += parts[i].length
      parts[i] = new Uint8Array(0)
    }
    const head = { app: 'agenda-igienista', format: 'agenda-backup', version: 1, exportedAt, vault: vaultRec } as const
    return { head, sealed: await encryptBytes(key, plain, aad('backup', exportedAt)) }
  }

  /**
   * Apre il contenuto di un backup, una riga per volta (i file tornano subito byte). Ogni file rovinato o
   * incompleto dà lo stesso messaggio comprensibile.
   */
  async function openBackup(key: CryptoKey, { head, sealed }: SealedBackup): Promise<Record<string, Record<string, unknown>[]>> {
    const tables: Record<string, Record<string, unknown>[]> = Object.create(null)
    try {
      const plain = await decryptBytes(key, sealed, aad('backup', head.exportedAt))
      eachBackupRow(
        plain,
        (t) => void (tables[t] ??= []),
        (t, row) => {
          const r = row as Record<string, unknown>
          if (ENCRYPTED_TABLES.includes(t)) {
            if (typeof r.id !== 'string' || typeof r.payload !== 'string') throw new DamagedBackupError()
            if (typeof r.image === 'string') {
              r.image = fromB64Url(r.image)
              r.thumb = fromB64Url(r.thumb as string)
            }
          }
          tables[t].push(r)
        },
      )
    } catch {
      throw new DamagedBackupError()
    }
    return tables
  }

  // Installazioni già in uso: la chiave copiata nelle istantanee si toglie alla prima apertura del database.
  db.on('ready', () => scrubSnapshotKeysIn().catch(() => {}))

  const chairLocal = createChairLocal({
    db,
    vault,
    dbName,
    track: (id, at) => track('chairNotes', id, at),
    line: (id, at, prev) => rowLine('chairNotes', id, at, prev),
    floor: (id, cur) => lastKnownAt('chairNotes', id, cur),
    dropCopy,
  })

  const store: AgendaStore = {
    db,
    vault,
    chairLocal,

    studios: {
      async list(o) {
        const all = await cachedAll<Studio>('studios')
        return all
          .filter((s) => o?.includeArchived || !s.archived)
          .sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true }))
      },
      async get(id) {
        return (await cachedAll<Studio>('studios')).find((s) => s.id === id)
      },
      save: (d) => saveIn<Studio>('studios', d),
    },

    treatmentTypes: {
      async list(o) {
        const all = await cachedAll<TreatmentType>('treatmentTypes')
        return all.filter((t) => o?.includeArchived || !t.archived).sort((a, b) => a.name.localeCompare(b.name, 'it'))
      },
      async get(id) {
        return (await cachedAll<TreatmentType>('treatmentTypes')).find((t) => t.id === id)
      },
      save: (d) => saveIn<TreatmentType>('treatmentTypes', d),
    },

    patients: {
      async list(o) {
        const all = await cachedAll<Patient>('patients')
        return all
          .filter((p) => (o?.includeArchived || !p.archived) && (!o?.studioId || p.studioIds.includes(o.studioId)))
          .sort((a, b) => a.lastName.localeCompare(b.lastName, 'it') || a.firstName.localeCompare(b.firstName, 'it'))
      },
      async get(id) {
        return (await cachedAll<Patient>('patients')).find((p) => p.id === id)
      },
      async getMany(ids) {
        const set = new Set(ids)
        return (await cachedAll<Patient>('patients')).filter((p) => set.has(p.id))
      },
      async search(query, o) {
        const hits = (await store.patients.list({ studioId: o?.studioId })).filter((p) => matchesPatient(p, query))
        return o?.limit ? hits.slice(0, o.limit) : hits
      },
      save: (d) => saveIn<Patient>('patients', d),
      async remove(id, known) {
        const guard = writeGuard()
        const range = (t: Table<Row, string> | Table<PhotoRow, string> | Table<ChairNoteRow, string>) =>
          t.where('[patientId+date]').between([id, MIN], [id, MAX], true, true)
        const tables = PATIENT_CHILD_TABLES
        let chairGone: string[] = []
        // Decifrare non si può dentro la transazione: se intanto i conflitti cambiano si ricomincia.
        await retrying(async () => {
          const lostRows = await lostAppointments(id).toArray()
          const lostVersions: Row[] = []
          for (const c of lostRows) {
            const { lostRow } = await decode<StoredConflict>('conflicts', c)
            if (lostRow) lostVersions.push({ ...(lostRow as Row), id: c.recordId as string })
          }
          const seen = (rows: Row[]) => rows.map((c) => `${c.id} ${c.updatedAt}`).sort().join()
          return db.transaction('rw', [db.patients, ...tables.map((t) => db[t]), db.outbox, db.conflicts, db.worked, db.graves, db.recovery, db.recoveryRows, db.chairSessions, db.chairDrafts, db.vault], async () => {
            await guard()
            if (known && !(await patientGone(id))) throw new Error('La scheda di questo paziente è appena cambiata, forse da un altro dispositivo: ricontrolla e scegli di nuovo.')
            if (seen(await lostAppointments(id).toArray()) !== seen(lostRows)) return 'retry' as const
            // Sedute In poltrona e bozze del paziente (Fase 2): solo locali, si cancellano con lui.
            chairGone = await deletePatientChairIn(db, id)
            // Cancellare un paziente lo toglie anche dalle istantanee locali (P4): un annullamento
            // di ripristino non lo riporta indietro (GDPR, cancellazione confermata).
            await purgePatientFromSnapshots(id)
            const gone: [string, string][] = [['patients', id]]
            const children: string[] = [KNOWS_NOTES]
            for (const t of tables) {
              // Ogni cancellazione va in coda, così sparisce anche dagli altri telefoni.
              const rows = (await range(db[t]).toArray()) as Row[]
              // Prima di cancellarle: ciò che serve ai compensi resta, senza il paziente.
              if (t === 'appointments') await keepWorkedIn([...rows, ...lostVersions])
              for (const row of rows) {
                const lin = await lineIn(t, row.id, row)
                await track(t, row.id, nextStamp(row.updatedAt), t === 'visits' ? { ...lin, children: await knownNotes(row.id) } : lin)
                gone.push([t, row.id])
                // Versione attuale e le precedenti più recenti: un telefono rimasto indietro
                // su questo dato lo conosce comunque (non è un dato nuovo).
                children.push(childEntry(t, row.id, { ver: trustedLineage(row).ver, anc: row.anc }))
              }
              await range(db[t]).delete()
            }
            // Anche le versioni perse (conflitti) del paziente e dei suoi dati: cancellare
            // un paziente cancella tutto ciò che lo riguarda, su ogni dispositivo e nel cloud.
            const own = (await db.conflicts.where('[tbl+recordId]').anyOf(gone).toArray()) as Row[]
            // Anche le versioni perse di dati suoi che qui non ci sono più.
            const lost = (await db.conflicts.filter((c) => c.patientId === id).toArray()) as Row[]
            for (const c of new Map([...own, ...lost].map((x) => [x.id, x])).values()) {
              await db.conflicts.delete(c.id)
              // Con una versione: distingue questa cancellazione dalle voci in coda lasciate da un
              // ripristino di un'app senza P1 (vedi engine, adoptLegacyPending).
              await track('conflicts', c.id, nextStamp(c.updatedAt), lineage())
              // Anche i conflitti nell'elenco: chi riceve la lapide e li ha ancora aperti (la loro
              // cancellazione arriva dopo, o è stata superata da una risoluzione) non li conta come nuovi.
              children.push(`conflicts:${c.id}:`)
            }
            const prev = await db.patients.get(id)
            const queued = await db.outbox.get(['patients', id])
            // Anche se un invio l'ha già letta (`sent`): può essere caduta la rete. Decide chi fa tornare il paziente.
            const unsent = prev?.anc?.length && queued && queued.sent !== SENT_UNKNOWN ? prev.ver : undefined
            await db.patients.delete(id)
            // La lapide dice quali dati si conoscevano: chi riceve la cancellazione e ha dati
            // nuovi del paziente (scritti senza vederla) non li perde (vedi engine, P2).
            const lin = prev || known ? await lineIn('patients', id, prev, known) : lineage()
            await track('patients', id, nextStamp(await lastKnownAt('patients', id, prev)), { ...lin, children, ...(unsent ? { unsent } : {}) })
          })
        })
        if (chairGone.length) chairLocal.emitDeleted({ visitIds: chairGone })
        changed()
      },
    },

    appointments: {
      async get(id) {
        const row = await db.appointments.get(id)
        return row ? decode<Appointment>('appointments', row) : undefined
      },
      async range(from, to, o) {
        const rows = o?.studioId
          ? await db.appointments.where('[studioId+date]').between([o.studioId, from], [o.studioId, to], true, true).toArray()
          : await db.appointments.where('date').between(from, to, true, true).toArray()
        return (await decodeAll<Appointment>('appointments', rows)).sort(byDateTime)
      },
      async byPatient(patientId) {
        const rows = await db.appointments
          .where('[patientId+date]')
          .between([patientId, MIN], [patientId, MAX], true, true)
          .toArray()
        return (await decodeAll<Appointment>('appointments', rows)).sort(byDateTime)
      },
      async slots(from, to) {
        vault.key()
        const rows = await db.appointments.where('date').between(from, to, true, true).toArray()
        return rows.map((r) => plainRow<AppointmentSlot>('appointments', r)).sort(byDateTime)
      },
      async worked(from, to) {
        vault.key()
        const [appts, kept] = await db.transaction('r', db.appointments, db.worked, async () => {
          const rows = await db.worked.where('date').between(from, to, true, true).toArray()
          // Seduta tornata in vita (backup vecchio, paziente risorto): vale lei, anche se ora ha un'altra data.
          const alive = await db.appointments.bulkGet(rows.map((r) => r.id))
          return [await db.appointments.where('date').between(from, to, true, true).toArray(), rows.filter((_, i) => !alive[i])]
        })
        return [...appts, ...kept].map((r) => ({
          id: r.id,
          date: r.date as string,
          studioId: r.studioId as string,
          treatmentTypeId: r.treatmentTypeId as string,
          durationMin: r.durationMin as number,
          status: r.status as Appointment['status'],
        }))
      },
      save: (d) => saveIn<Appointment>('appointments', d),
      async setStatus(id, status) {
        const a = await store.appointments.get(id)
        if (!a) return
        await saveIn<Appointment>('appointments', { ...a, status })
      },
      remove: (id) => removeIn('appointments', id),
    },

    visits: {
      async get(id) {
        const row = await db.visits.get(id)
        return row ? decode<Visit>('visits', row) : undefined
      },
      async byPatient(patientId) {
        const rows = await db.visits
          .where('[patientId+date]')
          .between([patientId, MIN], [patientId, MAX], true, true)
          .toArray()
        return decodeAll<Visit>('visits', rows.sort(latestFirst))
      },
      async dates(to) {
        vault.key()
        const rows = await db.visits.where('date').between(MIN, to, true, true).toArray()
        return rows.map((r) => plainRow<VisitDates>('visits', r))
      },
      async getMany(ids) {
        const rows = (await db.visits.bulkGet(ids)).filter((r) => r !== undefined)
        return decodeAll<Visit>('visits', rows)
      },
      async lastBefore(patientId, date) {
        const before = db.visits.where('[patientId+date]').between([patientId, MIN], [patientId, date], true, false)
        const day = (await before.last())?.date as string | undefined
        if (!day) return undefined
        const [row] = (await db.visits.where('[patientId+date]').equals([patientId, day]).toArray()).sort(latestFirst)
        return row ? decode<Visit>('visits', row) : undefined
      },
      async byAppointment(appointmentId) {
        const rows = (await db.visits.where('appointmentId').equals(appointmentId).toArray()).sort(latestFirst)
        // Appuntamento passato a un altro paziente (omonimo scelto per errore): la visita già scritta resta
        // nella cartella di prima e non si riapre sotto il nome nuovo.
        const appt = rows.length ? await db.appointments.get(appointmentId) : undefined
        const row = appt ? rows.find((r) => r.patientId === appt.patientId) : rows[0]
        return row ? decode<Visit>('visits', row) : undefined
      },
      async range(from, to) {
        return decodeAll<Visit>('visits', await db.visits.where('date').between(from, to, true, true).toArray())
      },
      async save(d) {
        // Fase 3: una visita caricata prima dell'approvazione In poltrona non cancella né fa tornare indietro la nota
        // approvata (src/domain/approvedNoteMerge.ts). Rifatto se l'approvazione arriva mentre si salva.
        return saveIn<Visit>('visits', d, [], (draft, stored) => (stored.approvedNote ? mergeVisitAfterChair(draft, stored) : draft))
      },
      async remove(id) {
        // Come removeIn, più la seduta In poltrona e le bozze della visita (Fase 2), nella stessa transazione.
        const guard = writeGuard()
        await db.transaction('rw', [db.visits, db.outbox, db.chairSessions, db.chairDrafts, db.chairNotes, db.graves, db.vault], async () => {
          await guard()
          const prev = await db.visits.get(id)
          await db.visits.delete(id)
          await track('visits', id, nextStamp(prev?.updatedAt), prev ? { ...(await lineIn('visits', id, prev)), children: await knownNotes(id) } : undefined)
          await dropCopy(id)
          await deleteVisitChairIn(db, id)
        })
        chairLocal.emitDeleted({ visitIds: [id] })
        changed()
      },
    },

    photos: {
      async get(id) {
        const row = await db.photos.get(id)
        return row ? (await photoFileKey(row)).meta : undefined
      },
      async byPatient(patientId) {
        const rows = await db.photos
          .where('[patientId+date]')
          .between([patientId, MIN], [patientId, MAX], true, true)
          .reverse()
          .toArray()
        return Promise.all(rows.map(async (r) => (await photoFileKey(r)).meta))
      },
      image: (id) => readPhotoBytes(id, 'image'),
      thumb: (id) => readPhotoBytes(id, 'thumb'),
      async add(input) {
        const guard = writeGuard()
        const now = nowIso()
        const id = newId()
        const rawKey = randomBytes(32)
        const fileKey = await importRawKey(rawKey)
        const meta: Photo = {
          id,
          createdAt: now,
          updatedAt: now,
          patientId: input.patientId,
          visitId: input.visitId,
          kind: input.kind,
          date: input.date,
          caption: input.caption,
          mime: input.image.type || 'image/jpeg',
        }
        const clean = JSON.parse(JSON.stringify(meta)) as Photo
        const row = { ...(await encode('photos', { ...clean, fileKey: toB64Url(rawKey) })), ...lineage(), verAt: now } as PhotoRow
        rawKey.fill(0)
        row.image = await encryptBytes(fileKey, new Uint8Array(await input.image.arrayBuffer()), aad('photos', id, 'image'))
        row.thumb = await encryptBytes(fileKey, new Uint8Array(await input.thumb.arrayBuffer()), aad('photos', id, 'thumb'))
        await db.transaction('rw', db.photos, db.outbox, db.patients, db.graves, db.vault, async () => {
          await guard()
          await checkPatientAlive('photos', input.patientId)
          await db.photos.put(row)
          await track('photos', id, now)
        })
        noteWrite('photos', id, undefined, row.ver!, now)
        changed()
        return meta
      },
      async update(photo) {
        const guard = writeGuard()
        const out = await retrying(async () => {
          const row = await db.photos.get(photo.id)
          if (!row) throw new Error('Foto non trovata')
          const secret = await decryptJson<Record<string, unknown>>(vault.key(), row.payload, aad('photos', row.id))
          const clean = JSON.parse(JSON.stringify({ ...photo, updatedAt: nextStamp(row.updatedAt) })) as Photo
          const enc = await encode('photos', { ...clean, fileKey: secret.fileKey })
          const conflict = await overwritten('photos', row, photo.updatedAt, clean, vault.key())
          let ver = ''
          const res = await db.transaction('rw', db.photos, db.outbox, db.conflicts, db.vault, async () => {
            await guard()
            if (!sameRow(await db.photos.get(row.id), row)) return 'retry' as const
            const line = await rowLine('photos', row.id, clean.updatedAt, row)
            await db.photos.put({ ...row, ...enc, ...line })
            await track('photos', row.id, clean.updatedAt)
            await keepOverwritten(conflict)
            ver = line.ver
            return clean
          })
          if (res !== 'retry') {
            noteWrite('photos', row.id, row, ver, clean.updatedAt)
            markKept('photos', row.id, conflict)
          }
          return res
        })
        changed()
        return out
      },
      remove: (id) => removeIn('photos', id),
    },

    shares: {
      async list() {
        const rows = await db.shares.orderBy('date').reverse().toArray()
        return decodeAll<ShareRecord>('shares', rows)
      },
      async byPatient(patientId) {
        const rows = await db.shares.where('[patientId+date]').between([patientId, MIN], [patientId, MAX], true, true).reverse().toArray()
        return decodeAll<ShareRecord>('shares', rows)
      },
      add: (d) => saveIn<ShareRecord>('shares', d),
    },

    consents: {
      async list() {
        return (await decodeAll<Consent>('consents', await db.consents.toArray())).sort((a, b) => b.date.localeCompare(a.date))
      },
      async byPatient(patientId) {
        const rows = await db.consents.where('[patientId+date]').between([patientId, MIN], [patientId, MAX], true, true).reverse().toArray()
        return decodeAll<Consent>('consents', rows)
      },
      save: (d) => saveIn<Consent>('consents', d),
    },

    aiNotes: {
      async byDate(date) {
        return decodeAll<AiNote>('aiNotes', await db.aiNotes.where('date').equals(date).toArray())
      },
      save: (d) => saveIn<AiNote>('aiNotes', d),
    },

    payments: {
      async list(o) {
        const from = o?.from ?? MIN
        const to = o?.to ?? MAX
        const rows = o?.studioId
          ? await db.payments.where('[studioId+date]').between([o.studioId, from], [o.studioId, to], true, true).toArray()
          : await db.payments.where('date').between(from, to, true, true).toArray()
        return (await decodeAll<Payment>('payments', rows)).sort((a, b) => b.date.localeCompare(a.date))
      },
      save: (d) => saveIn<Payment>('payments', d),
      remove: (id) => removeIn('payments', id),
    },

    ecm: {
      async list() {
        return (await decodeAll<EcmCourse>('ecm', await db.ecm.toArray())).sort((a, b) => b.date.localeCompare(a.date))
      },
      save: (d) => saveIn<EcmCourse>('ecm', d),
      remove: (id) => removeIn('ecm', id),
    },

    deadlines: {
      async list() {
        return (await decodeAll<Deadline>('deadlines', await db.deadlines.toArray())).sort((a, b) => a.due.localeCompare(b.due))
      },
      save: (d) => saveIn<Deadline>('deadlines', d),
      remove: (id) => removeIn('deadlines', id),
    },

    docs: {
      async list() {
        const rows = await db.docs.orderBy('date').reverse().toArray()
        return Promise.all(rows.map(async (r) => (await photoFileKey(r, 'docs')).meta as unknown as WorkDoc))
      },
      async get(id) {
        const row = await db.docs.get(id)
        return row ? ((await photoFileKey(row, 'docs')).meta as unknown as WorkDoc) : undefined
      },
      file: (id) => readPhotoBytes(id, 'image', 'docs'),
      thumb: (id) => readPhotoBytes(id, 'thumb', 'docs'),
      save: saveDoc,
      remove: (id) => removeIn('docs', id),
    },

    conflicts: {
      async list(o) {
        vault.key()
        const rows = o?.includeResolved ? await db.conflicts.toArray() : await db.conflicts.where('status').equals('open').toArray()
        const out: ConflictView[] = []
        for (const r of rows) {
          const c = await decode<StoredConflict>('conflicts', r)
          if (c.status !== 'open' && !o?.includeResolved) continue
          const lost = c.lostRow ? await decode<Record<string, unknown>>(c.tbl, c.lostRow as Row).catch(() => undefined) : undefined
          const cur = c.status === 'open' && ENCRYPTED_TABLES.includes(c.tbl) ? ((await db.table(c.tbl).get(c.recordId)) as Row | undefined) : undefined
          const current = cur && (await decode<Record<string, unknown>>(c.tbl, cur))
          out.push({ id: c.id, tbl: c.tbl, recordId: c.recordId, kind: c.kind, status: c.status, lostAt: c.lostAt, lost, ...(current ? { current } : {}), hasFile: !!c.file, resolution: c.resolution, ...(c.unsentEdit ? { unsentEdit: true } : {}) })
        }
        return out.sort((a, b) => b.lostAt.localeCompare(a.lostAt))
      },
      async count() {
        return db.conflicts.where('status').equals('open').count()
      },
      async resolve(id, choice, seen) {
        const guard = writeGuard()
        const row = await db.conflicts.get(id)
        // Già chiuso insieme a un altro (la scheda del suo paziente) o da un altro dispositivo.
        if (!row) return
        const c = await decode<StoredConflict>('conflicts', row)
        if (c.status !== 'open') return
        if (seen !== undefined) {
          const cur = (await db.table(c.tbl).get(c.recordId)) as Row | undefined
          if ((cur?.updatedAt ?? null) !== seen) {
            changed()
            throw new Error('Questa voce è cambiata proprio adesso, forse da un altro dispositivo: ricontrolla e scegli di nuovo.')
          }
        }
        if (choice === 'apply-lost') {
          if (c.kind === 'edit') {
            if (!c.lostRow) throw new Error('Versione non disponibile.')
            if (c.tbl !== 'patients' && c.patientId && (await patientGone(c.patientId))) throw new Error('Il paziente è stato cancellato: ripristina prima la sua scheda, poi questa voce.')
            const f = row as Row & { image?: Uint8Array<ArrayBuffer>; thumb?: Uint8Array<ArrayBuffer> }
            const file = c.file && f.image && f.thumb ? { image: f.image, thumb: f.thumb } : undefined
            if (c.file && !file) throw new Error('Il file di questa versione non è ancora arrivato su questo dispositivo: riprova dopo la sincronizzazione.')
            await restoreVersion(c.tbl, c.recordId, c.lostRow as Row, [c.lostVer, c.winnerVer].filter((v): v is string => !!v), file, seen ?? undefined)
          } else {
            await removeAny(c.tbl, c.recordId)
          }
        }
        // "Lascia cancellato" su una scheda che non c'è più: è una cancellazione confermata. Via anche i dati e i
        // conflitti rimasti del paziente (scritti senza vedere la cancellazione, per esempio di un ripristino):
        // senza la scheda nessuno potrebbe più aprirli né toglierli.
        // Solo con l'ultima versione della scheda ancora da scegliere (un'altra si potrebbe voler ripristinare) e
        // solo se è davvero cancellata: su un dispositivo nuovo può non essere ancora arrivata.
        const otherCards = async () => db.conflicts.where('[tbl+recordId]').equals(['patients', c.recordId]).filter((x) => x.id !== id && x.status === 'open').count()
        if (choice === 'keep-current' && c.kind === 'edit' && c.tbl === 'patients' && (await patientGone(c.recordId)) && !(await otherCards()))
          await store.patients.remove(c.recordId, [c.lostVer, c.winnerVer].filter((v): v is string => !!v))
        // Cancellazione di un paziente confermata: il conflitto è già stato cancellato con lui.
        if (!(await db.conflicts.get(id))) return
        // Versione scartata di un dato di un paziente che non c'è più: niente riga "risolta" con il suo id.
        if (choice === 'keep-current' && c.patientId && (await patientGone(c.patientId))) {
          await db.transaction('rw', db.conflicts, db.outbox, db.vault, async () => {
            await guard()
            const cur = await db.conflicts.get(id)
            if (!cur) return
            await db.conflicts.delete(id)
            await track('conflicts', id, nextStamp(cur.updatedAt), lineage())
          })
          changed()
          return
        }
        // Risolto: la versione scartata (e il suo file) non si conserva più.
        const { id: _i, createdAt: _c, updatedAt: _u, lostRow: _l, ...rest } = c
        await saveIn<StoredConflict>('conflicts', { ...rest, id: c.id, status: 'resolved', resolution: choice })
      },
    },

    settings: {
      async get() {
        const s = await db.settings.get('app')
        return { ...DEFAULT_SETTINGS, ...s, lastShown: { ...(s?.lastShown ?? {}) } }
      },
      async save(settings) {
        await db.settings.put({ ...settings, id: 'app' })
        changed()
      },
    },

    backup: {
      async exportAll() {
        const { head, sealed } = await sealBackup()
        return { ...head, data: PAYLOAD_PREFIX + toB64Url(sealed) }
      },

      async exportFile() {
        const { head, sealed } = await sealBackup()
        // Uguale a JSON.stringify(exportAll()), ma il testo non sta mai tutto in memoria.
        const parts: BlobPart[] = [`${JSON.stringify(head).slice(0, -1)},"data":"${PAYLOAD_PREFIX}`]
        let text = ''
        for (const c of b64UrlChunks(sealed)) {
          text += c
          if (text.length < 4_000_000) continue
          parts.push(new Blob([text]))
          text = ''
        }
        parts.push(`${text}"}`)
        return { blob: new Blob(parts, { type: 'application/octet-stream' }), exportedAt: head.exportedAt }
      },

      async markExported(exportedAt) {
        await db.transaction('rw', db.settings, async () => {
          await db.settings.put({ ...(await store.settings.get()), id: 'app', lastBackupAt: exportedAt })
        })
        changed()
      },

      async importAll(file, secret, o) {
        const backup = await readBackup(file)
        // Si apre il backup con una cassaforte temporanea in memoria.
        let rec = backup.head.vault as VaultRecord
        validateKdf(rec?.kdf, !!opts.fastKdfForTests)
        const temp = new Vault(
          { load: async () => rec, save: async (r) => void (rec = r) },
          opts.fastKdfForTests ? { algo: 'argon2id', memorySize: 1024, iterations: 1, parallelism: 1 } : undefined,
        )
        if ('passphrase' in secret) await temp.unlock(secret.passphrase)
        else await temp.recover(secret.recoveryKey, secret.newPassphrase)
        const tables = await openBackup(temp.key(), backup)
        temp.lock()
        // Le tabelle di lavoro di In poltrona non entrano mai in un backup (c'è la loro copia, chairNotes): se un file
        // le contiene (manomesso o di un'app diversa) si ignorano, senza scriverle.
        for (const t of LOCAL_ONLY_TABLES) delete tables[t]
        // Un backup fatto da una versione più nuova può avere tabelle che questa non
        // conosce: ripristinarlo le perderebbe in silenzio. Meglio fermarsi.
        const unknown = Object.keys(tables).filter((t) => t !== 'settings' && !ENCRYPTED_TABLES.includes(t) && (tables[t]?.length ?? 0) > 0)
        if (unknown.length) {
          throw new Error("Questo backup è stato fatto da una versione più recente dell'app: aggiorna l'app e riprova. I dati di questo telefono non sono stati toccati.")
        }
        if (!o?.withoutSnapshot) await checkSnapshotSpace()
        const links = await openLinkRows()
        let chairGone: string[] = []
        await db.transaction('rw', db.tables, async () => {
          // Prima di sostituire: istantanea dello stato attuale, nella stessa transazione.
          const linkAfter = newId()
          if (!o?.withoutSnapshot) await snapshotIn('import', linkAfter)
          // Lo stato della sincronizzazione resta: se era attiva, la sync si ferma
          // finché l'utente non sceglie se il backup sostituisce il cloud o no.
          const syncMeta = await db.syncMeta.get('sync')
          const settingsBefore = await db.settings.get('app')
          // Si tiene la scelta "chiedi la frase all'apertura", non la vecchia chiave.
          const device = (await db.table('vault').get('device')) as DeviceUnlock | undefined
          // Un backup di un'app che non aveva ancora le righe contabili non dice che non ce ne sono: quelle di
          // questa agenda restano, e se il backup sostituisce il cloud restano anche lì (vedi resolveRestore).
          const keepWorked = !tables.worked
          const sameVault = (await db.vault.get('vault'))?.createdAt === rec.createdAt
          const worked = keepWorked ? await workedToKeep(rec.createdAt, (tables.appointments ?? []).map((a) => a.id as string)) : []
          await Promise.all(snapshotTables().filter((t) => t.name !== 'syncMeta').map((t) => t.clear()))
          // Nuova generazione del collegamento: un giro di sync in corso non scrive sul ripristino.
          if (syncMeta) await db.syncMeta.put({ ...syncMeta, restorePending: true, keepWorked: keepWorked || undefined, linkId: linkAfter })
          for (const t of ENCRYPTED_TABLES) {
            const rows = tables[t] ?? []
            for (let i = 0; i < rows.length; i += chunkOf(t)) {
              const part = rows.slice(i, i + chunkOf(t))
              await db.table(t).bulkPut(part)
            }
          }
          await db.worked.bulkPut(worked)
          if (sameVault) await keepOpenLinksIn(links)
          if (tables.settings?.length) await db.settings.bulkPut(tables.settings as unknown as Settings[])
          // Il file appena letto esiste: è lui l'ultimo backup (dentro c'è scritto quello prima).
          await db.settings.put({ ...DEFAULT_SETTINGS, ...(await db.settings.get('app')), id: 'app', lastBackupAt: backup.head.exportedAt })
          await keepDeviceSettingsIn(settingsBefore)
          // Le passkey sono legate al telefono: dopo un ripristino si riattivano da Impostazioni.
          const { passkeys: _passkeys, ...vaultRec } = rec
          await db.vault.put(vaultRec)
          if (device?.requireUnlock) await db.table('vault').put({ id: 'device', requireUnlock: true })
          // Sedute In poltrona (non toccate dal ripristino): restano solo quelle della stessa agenda il cui
          // paziente esiste nel backup; le altre (altra agenda, pazienti non più presenti) si cancellano.
          chairGone = await reconcileChairIn(db, { orphans: true })
        }).catch((e) => {
          throw spaceError(e)
        })
        if (chairGone.length) chairLocal.emitDeleted({ visitIds: chairGone })
        vault.lock()
        if ('passphrase' in secret) await vault.unlock(secret.passphrase)
        else await vault.unlock(secret.newPassphrase)
        // Gli appunti del backup tornano sedute; quelli rimasti qui e più nuovi entrano nella copia.
        await chairLocal.reconcile().catch(() => 0)
        changed()
      },

      async wipe(o) {
        const auto = !!o?.snapshot || !!o?.keepSnapshots
        // L'istantanea contiene la copia degli appunti In poltrona: prima la si mette pari (ad app bloccata resta com'è).
        if (o?.snapshot) await chairLocal.reconcile().catch(() => 0)
        const protect = !!o?.snapshot && (await hasData())
        if (protect) await checkSnapshotSpace()
        await db
          .transaction('rw', db.tables, async () => {
            if (auto) {
              // Operazione automatica: le istantanee esistenti restano sempre.
              if (protect) await snapshotIn(o!.snapshot!)
              // La scelta "chiedi la frase all'apertura" è di questo telefono e resta (senza la chiave vecchia).
              const device = (await db.table('vault').get('device')) as DeviceUnlock | undefined
              const settingsBefore = await db.settings.get('app')
              await Promise.all(snapshotTables().map((t) => t.clear()))
              await keepDeviceSettingsIn(settingsBefore)
              if (device?.requireUnlock) await db.table('vault').put({ id: 'device', requireUnlock: true })
              // I dati locali vengono sostituiti (altra agenda): anche le sedute In poltrona. Un annullamento
              // le riporta dalla loro copia, che è nell'istantanea.
              await Promise.all(LOCAL_ONLY_TABLES.map((t) => db.table(t).clear()))
            } else {
              // "Cancella tutto" chiesto dall'utente: anche le istantanee.
              await Promise.all(db.tables.map((t) => t.clear()))
            }
          })
          .catch((e) => {
            throw spaceError(e)
          })
        chairLocal.emitDeleted({ all: true })
        vault.lock()
        changed()
      },

      async snapshots() {
        // Solo le scadute: dopo un annullamento possono essercene 3 per un po' (vedi undoRestore).
        await db.transaction('rw', db.recovery, db.recoveryRows, async () => {
          for (const h of await db.recovery.toArray()) if (expired(h)) await dropSnapshot(h.id)
        })
        const all = await db.recovery.orderBy('seq').reverse().toArray()
        return all.map((h) => ({ id: h.id, at: h.at, reason: h.reason, rows: h.rows, expiresAt: new Date(Math.min(Date.parse(h.at), Date.now()) + SNAPSHOT_DAYS * 86_400_000).toISOString() }))
      },

      async undoRestore(id) {
        if (!(await db.recovery.get(id))) throw new Error('Copia di sicurezza non trovata (forse scaduta).')
        await checkSnapshotSpace()
        const links = await openLinkRows()
        let chairGone: string[] = []
        await db
          .transaction('rw', db.tables, async () => {
            const header = await db.recovery.get(id)
            if (!header) throw new Error('Copia di sicurezza non trovata (forse scaduta).')
            type Meta = SyncMetaRow & { restorePending?: boolean; keepWorked?: boolean; linkId?: string; userId?: string; contested?: { tbl: string; id: string }[] }
            const before = (await db.syncMeta.get('sync')) as Meta | undefined
            // Eliminazioni ricevute e non ancora decise (rete caduta a metà): l'annullamento non le annulla.
            for (const r of before?.contested ?? []) if (r.tbl === 'patients') await purgePatientFromSnapshots(r.id)
            const vaultBefore = await db.vault.get('vault')
            // Pazienti eliminati dopo il ripristino: l'istantanea non li ha più, ma la loro cancellazione deve ancora
            // arrivare al cloud e agli altri dispositivi.
            const deletions = await db.outbox.filter((e) => e.tbl === 'patients' && Array.isArray(e.children)).toArray()
            const listed = new Set(deletions.flatMap((e) => e.children!.map((c) => c.split(':').slice(0, 2).join(':'))))
            deletions.push(...(await db.outbox.filter((e) => listed.has(`${e.tbl}:${e.id}`)).toArray()))
            const device = (await db.table('vault').get('device')) as (DeviceUnlock & { id: string }) | undefined
            const attempts = (await db.table('vault').get('attempts')) as (AttemptState & { id: string }) | undefined
            const settingsBefore = await db.settings.get('app')
            // Anche l'annullamento si può annullare: prima l'istantanea di adesso.
            const undoId = await writeSnapshot('undo')
            // Annullamenti ripetuti non accumulano copie: restano al massimo MAX_SNAPSHOTS + 1
            // (sempre quella che si annulla e quella appena fatta).
            const others = (await db.recovery.orderBy('seq').reverse().toArray()).filter((h) => h.id !== id && h.id !== undoId)
            for (const [i, h] of others.entries()) if (i >= MAX_SNAPSHOTS - 1 || expired(h)) await dropSnapshot(h.id)
            // Istantanea di un'app senza righe contabili: come per un backup vecchio (vedi importAll).
            const inSnap = async (tbl: string) => (await db.recoveryRows.where('[snap+tbl]').equals([id, tbl]).toArray()).map((r) => r.row as Row)
            const worked = header.worked ? [] : await workedToKeep((await inSnap('vault')).find((v) => v.id === 'vault')?.createdAt, (await inSnap('appointments')).map((a) => a.id))
            await Promise.all(snapshotTables().map((t) => t.clear()))
            for (const t of snapshotTables()) {
              const keys = await db.recoveryRows.where('[snap+tbl]').equals([id, t.name]).primaryKeys()
              for (let i = 0; i < keys.length; i += chunkOf(t.name)) {
                const rows = await db.recoveryRows.bulkGet(keys.slice(i, i + chunkOf(t.name)))
                await t.bulkPut(rows.filter((r) => r && inSnapshot(t.name, r.row)).map((r) => r!.row))
              }
            }
            // Blocco all'apertura e attesa dopo gli errori sono di questo telefono: restano quelli di adesso.
            // La chiave "apri senza frase" vale solo se la cassaforte rimessa è la stessa.
            if (attempts?.failures) await db.table('vault').put(attempts)
            const sameVault = (await db.vault.get('vault'))?.createdAt === vaultBefore?.createdAt
            if (device) await db.table('vault').put(sameVault || !device.key ? device : { id: 'device', requireUnlock: device.requireUnlock })
            await keepDeviceSettingsIn(settingsBefore)
            if (sameVault) {
              await db.outbox.bulkPut(deletions)
              await keepOpenLinksIn(links)
            }
            for (const w of worked) {
              await db.worked.put(w)
              await track('worked', w.id, w.updatedAt)
            }
            // Sedute In poltrona: non sono nell'istantanea e restano come sono, tranne quelle di un'altra agenda
            // o di pazienti che dopo l'annullamento non esistono più.
            chairGone = await reconcileChairIn(db, { orphans: true })
            const meta = (await db.syncMeta.get('sync')) as Meta | undefined
            if (meta) {
              if (!before || before.userId !== meta.userId) {
                // Scollegato nel frattempo, o collegato a un altro account: non si ricollega da solo.
                await db.syncMeta.delete('sync')
              } else {
                // Mai riattivare il collegamento vecchio così com'era: nuova generazione (un giro in
                // corso si ferma). La sync riparte da sola solo se il ripristino annullato è proprio
                // quello ancora in attesa (niente è uscito da qui); altrimenti aspetta una scelta.
                const unresolved = !!before.restorePending && !!header.linkAfter && before.linkId === header.linkAfter
                await db.syncMeta.put({ ...meta, id: 'sync', linkId: newId(), ...(unresolved ? {} : { restorePending: true }), keepWorked: !header.worked || (meta.restorePending && meta.keepWorked) || undefined } as SyncMetaRow)
              }
            } else if (before) {
              // Collegato dopo l'istantanea: il collegamento resta, ma i dati rimessi non sono
              // quelli del cloud: la sync aspetta che l'utente scelga chi vince.
              await db.syncMeta.put({ ...before, id: 'sync', linkId: newId(), restorePending: true, keepWorked: !header.worked || undefined } as SyncMetaRow)
            }
          })
          .catch((e) => {
            throw spaceError(e)
          })
        if (chairGone.length) chairLocal.emitDeleted({ visitIds: chairGone })
        vault.lock()
        changed()
      },

      async isEmpty() {
        return (await db.studios.count()) === 0 && (await db.patients.count()) === 0
      },
    },

    notifyChanged: changed,

    encodeRow: (table, rec) => encode(table, rec),
    snapshotIn,
    purgePatientFromSnapshots,
    checkSnapshotSpace,

    async enqueueAll() {
      const at = nowIso()
      await db.transaction('rw', [...ENCRYPTED_TABLES.map((t) => db.table(t)), db.outbox], async () => {
        for (const t of ENCRYPTED_TABLES) {
          const keys = (await db.table(t).toCollection().primaryKeys()) as string[]
          // Le voci già in coda restano (sanno se la versione è già partita); per le altre righe non
          // si sa se il cloud le ha già viste (ricollegamento): SENT_UNKNOWN, mai "mai uscita da qui".
          const queued = new Set(((await db.outbox.where('[tbl+id]').between([t, Dexie.minKey], [t, Dexie.maxKey]).primaryKeys()) as [string, string][]).map(([, id]) => id))
          await db.outbox.bulkPut(keys.filter((id) => !queued.has(id)).map((id) => ({ tbl: t, id, at, sent: SENT_UNKNOWN })))
        }
        await db.outbox.put({ tbl: 'vault', id: 'vault', at })
      })
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return store
}
