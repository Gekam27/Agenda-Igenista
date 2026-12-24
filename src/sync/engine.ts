/**
 * Sincronizzazione cifrata tra dispositivi.
 *
 * Il cloud riceve ogni riga di IndexedDB (già con il suo payload cifrato)
 * cifrata UNA SECONDA VOLTA per intero con la DEK, AAD "sync:<tabella>:<id>:v1".
 * Così il server non vede nemmeno date, orari, stato o collegamenti tra record:
 * solo tabella, id, data di modifica e se è cancellato.
 * Le foto e i documenti viaggiano come file separati, già cifrati con la loro chiave.
 *
 * Conflitti: vince la modifica più recente (updatedAt del record; per le
 * cancellazioni l'ora della cancellazione). Il server applica la stessa regola
 * (trigger in supabase/migrations), quindi l'ordine di arrivo non conta.
 *
 * Flusso di una sincronizzazione: cassaforte → invio della coda (outbox) →
 * download di tutto ciò che è cambiato dopo l'ultimo "rev" visto.
 */
import Dexie from 'dexie'
import type { AgendaStore, Lineage, OutboxEntry, StoredConflict, SyncMetaRow } from '../data/dexieStore'
import { BLOB_TABLES, KNOWS_NOTES, PATIENT_CHILD_TABLES, SENT_UNKNOWN, SYNC_TABLES, lineage, spaceError, trustedLineage } from '../data/dexieStore'
import { aad, decryptBytes, decryptJson, encryptJson, fromB64Url, importRawKey } from '../data/crypto/crypto'
import { newId, nextStamp } from '../data/util'
import { conflictRecord, type ConflictDraft } from '../data/conflictRecord'
import { validateKdf, type VaultRecord } from '../data/crypto/vault'
import { deleteVisitChairIn, notesKnown, type ChairNoteRow } from '../data/chairLocal'
import { joinCopies, parseNoteCopy, sameCopy, type NoteCopy } from '../domain/chair/copy'

/**
 * Protocollo di sincronizzazione di questa versione dell'app. Si alza solo per
 * modifiche incompatibili; il server (migrazione 0014, sync_config.min_protocol)
 * rifiuta le scritture delle versioni sotto il minimo. Storia:
 * 1 = versioni fino alla PR 36 (non inviano il numero);
 * 2 = regole PR 37-39 (parità = server, file tolti al ritorno della lapide, generazione del collegamento);
 * 3 = P1-P4 (lignaggio ver/anc e conflitti, figli nella lapide del paziente, file in percorsi
 *     versionati, istantanee). Alzare min_protocol a 3 solo quando tutti i telefoni sono aggiornati:
 *     allora si può spegnere LEGACY_BLOB_WRITE.
 */
export const SYNC_PROTOCOL = 3

export interface RemoteRecord {
  tbl: string
  id: string
  /** ISO datetime. */
  updatedAt: string
  deleted: boolean
  payload: string
  rev: number
}

export interface RemoteVault {
  record: VaultRecord
  dekCheck: string
  updatedAt: string
}

/** Quello che serve dal cloud. Implementazione reale: supabaseRemote.ts. */
export interface SyncRemote {
  userId(): string
  getVault(): Promise<RemoteVault | null>
  putVault(v: RemoteVault): Promise<void>
  push(records: Omit<RemoteRecord, 'rev'>[]): Promise<void>
  /** Record con rev > afterRev, in ordine di rev. */
  pull(afterRev: number, limit: number): Promise<RemoteRecord[]>
  putBlob(path: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>
  getBlob(path: string): Promise<Uint8Array<ArrayBuffer> | undefined>
  removeBlobs(paths: string[]): Promise<void>
  /** Contenuto diretto di una cartella: file (con ora dell'ultimo caricamento, del server) e sottocartelle. */
  listBlobs(prefix: string): Promise<BlobEntry[]>
  /** Il record com'è adesso nel cloud (per la pulizia dei file: vedi pruneBlobs). */
  getRecord(tbl: string, id: string): Promise<RemoteRecord | undefined>
  /** Protocollo minimo richiesto dal cloud (assente o 1 se il server non lo impone ancora). */
  minProtocol?(): Promise<number>
}

export interface BlobEntry {
  name: string
  folder: boolean
  /** Solo per i file: quando è stato caricato l'ultima volta (ISO). */
  updatedAt?: string
}

export interface SyncMeta {
  id: 'sync'
  userId: string
  email?: string
  /** Ultimo rev scaricato. */
  cursor: number
  /** updatedAt della cassaforte cloud già applicata qui. */
  vaultUpdatedAt?: string
  lastSyncAt?: string
  /**
   * Un backup è stato ripristinato con la sync attiva: niente sincronizzazione
   * finché non si sceglie resolveRestore('backup' | 'cloud').
   */
  restorePending?: boolean
  /** Il backup ripristinato è di un'app senza righe contabili (worked): su quelle il cloud non perde niente. */
  keepWorked?: boolean
  /**
   * Tabelle che il cloud non accetta ancora (manca una migrazione SQL):
   * le loro modifiche restano in coda sul telefono, il resto si sincronizza.
   */
  waitingTables?: string[]
  /**
   * Record scaricati che per ora non si possono applicare (file non ancora nel
   * cloud, contenuto illeggibile): restano qui, cifrati come arrivano, e si
   * riprovano a ogni sincronizzazione. Mai scartati in silenzio.
   */
  deferred?: DeferredRecord[]
  /**
   * Record di tabelle che questa versione dell'app non conosce ancora (scritti
   * da una versione più nuova). Quando l'app si aggiorna e la tabella diventa
   * nota, si riscarica da `fromRev` (applicare due volte non cambia niente).
   */
  skipped?: { tables: string[]; fromRev: number }
  /** File da togliere dal cloud (file dei conflitti risolti; riprovati se la rete cade). */
  orphanBlobs?: string[]
  /**
   * Foto/documenti cambiati o cancellati: dopo BLOB_GRACE si tolgono dal cloud le
   * versioni dei loro file che non servono più (vedi pruneBlobs).
   */
  blobPrune?: { tbl: string; id: string; at: string }[]
  /**
   * Versioni di file inviate da qui: per un po' si controlla che siano ancora nel cloud
   * e, se mancano, si ricaricano dai byte locali (vedi healBlobs).
   */
  blobCheck?: { tbl: string; id: string; v: string; until: string; checkedAt: string; failed?: number }[]
  /**
   * File che questo telefono doveva rimettere nel cloud (healBlobs) e che non è riuscito a
   * verificare né a reinviare prima della scadenza: da mostrare ("file non reinviati"), mai
   * da nascondere. Si svuota quando una verifica dello stesso file riesce (dopo un nuovo invio).
   */
  healFailed?: { tbl: string; id: string }[]
  /**
   * Record che il cloud rifiuta così come sono (file o contenuto troppo grande): restano in coda
   * qui e si riprovano quando cambiano, o una volta al giorno. Il resto si sincronizza.
   */
  rejected?: { tbl: string; id: string; ver?: string; at: string }[]
  /** Cancellazioni (conflitti e schede paziente) arrivate dal cloud da decidere a fine ricezione (vedi decideContested). */
  contested?: RemoteRecord[]
  /**
   * Cambia a ogni collegamento, ripartenza dal cloud o ripristino: un giro partito
   * prima non può più scrivere stato, cursore o record sul database "nuovo".
   */
  linkId?: string
}

/**
 * Un giro di sync: collegamento e chiave con cui è partito. Tutto ciò che legge dal
 * database locale per inviarlo al cloud si legge solo se sono ancora quelli: un
 * ripristino, "riscarica dal cloud" o un nuovo collegamento fermano il giro.
 */
interface Run {
  link: string
  key: CryptoKey
}

/** Identità di un collegamento: account + generazione. */
const linkOf = (m: SyncMeta) => `${m.userId}#${m.linkId ?? ''}`

export interface DeferredRecord extends RemoteRecord {
  reason: string
}

/** Il database del cloud non conosce ancora questa tabella (migrazione SQL da eseguire). */
const isUnknownTable = (e: unknown) => /records_tbl_check/i.test(e instanceof Error ? e.message : String(e))

/** Il cloud non accetterà mai questo record così com'è (limiti di dimensione del bucket o della riga). */
const isTooLarge = (e: unknown) =>
  /maximum allowed size|payload too large|entity too large|records_payload_check/i.test(e instanceof Error ? e.message : String(e))
/** Ogni quanto si riprova un record rifiutato e non cambiato (il limite del server può essere alzato). */
const REJECTED_RETRY_MS = 86_400_000

export class RestorePendingError extends Error {
  constructor() {
    super('Hai ripristinato un backup: scegli se sostituire anche i dati nel cloud o riscaricarli dal cloud.')
    this.name = 'RestorePendingError'
  }
}

/** Il cloud richiede una versione più nuova dell'app: niente scritture, i dati locali restano. */
export class ProtocolTooOldError extends Error {
  readonly required: number
  constructor(required: number) {
    super("Aggiorna l'app per continuare a sincronizzare: il cloud richiede una versione più recente. Le modifiche restano su questo telefono.")
    this.name = 'ProtocolTooOldError'
    this.required = required
  }
}

/** Ferma tutto PRIMA di scrivere se il cloud richiede un protocollo più nuovo. */
async function checkProtocol(remote: SyncRemote) {
  const min = remote.minProtocol ? await remote.minProtocol() : 1
  if (min > SYNC_PROTOCOL) throw new ProtocolTooOldError(min)
}

/** L'account esiste ma nessun dispositivo ha ancora caricato la sua agenda. */
export class NoCloudDataError extends Error {
  constructor() {
    super("Nel cloud non c'è ancora nessuna agenda: attiva prima la sincronizzazione sul dispositivo che ha i dati.")
    this.name = 'NoCloudDataError'
  }
}

/** La sincronizzazione è stata scollegata (o collegata a un altro account) mentre girava. */
export class SyncAbortedError extends Error {
  constructor() {
    super('La sincronizzazione è stata scollegata o cambiata mentre era in corso.')
    this.name = 'SyncAbortedError'
  }
}

/** Questo record per ora non si può applicare: si tiene da parte e si riprova. */
class DeferError extends Error {}

export type LinkResult = 'uploaded' | 'joined' | 'other-vault'

export interface SyncResult {
  pushed: number
  pulled: number
  /** Record scaricati ma ancora in attesa (vedi SyncMeta.deferred). */
  deferred: number
  /** File che non si è riusciti a reinviare nel cloud (vedi SyncMeta.healFailed); 0 se nessuno. */
  filesNotResent?: number
  /** Record che il cloud rifiuta perché troppo grandi (vedi SyncMeta.rejected); assente se nessuno. */
  rejected?: number
}

const PUSH_BATCH = 100
/** Per quanti giorni si ricorda una cancellazione già inviata (vedi pruneGraves). */
export const GRAVE_DAYS = 365
const PULL_BATCH = 500
const CHECK_VALUE = 'agenda-igienista'
const CHECK_AAD = aad('vault', 'check')

/** Le passkey (Face ID / impronta) valgono solo sul telefono che le ha create: non viaggiano. */
function shareable(rec: VaultRecord): VaultRecord {
  const out = { ...rec }
  delete out.passkeys
  return out
}

const t = (iso: string | undefined) => (iso ? Date.parse(iso) : 0)
const blobPath = (uid: string, id: string, which: 'image' | 'thumb') => `${uid}/${id}/${which}`
/** File della versione persa di una foto/documento, conservato col suo conflitto. */
/** Percorso immutabile di una versione del file: `v` deriva dalla chiave del file (vedi blobVersion). */
const versionPath = (uid: string, id: string, v: string, which: 'image' | 'thumb') => `${uid}/${id}/${v}/${which}`
/** Primi 16 caratteri esadecimali di SHA-256 della chiave del file: il server non può ricavare la chiave. */
async function blobVersion(fileKey: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`blob:${fileKey}`)))
  return [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
const conflictBlobPath = (uid: string, id: string, which: 'image' | 'thumb') => `${uid}/conflicts/${id}/${which}`

export interface SyncEngineOptions {
  /** Solo test: accetta i parametri Argon2id leggeri. */
  allowTestKdf?: boolean
  /** Solo test: attesa prima di togliere dal cloud le versioni vecchie dei file (default 7 giorni). */
  blobGraceMs?: number
}

/** Attesa prima di togliere dal cloud una versione di file non più usata (vedi pruneBlobs). */
export const BLOB_GRACE_MS = 7 * 86_400_000
/**
 * Transizione P3: si scrive anche il percorso vecchio unico per record, che leggono le
 * app senza P3. Si spegne (e si alza min_protocol) quando tutti i telefoni sono aggiornati.
 */
export const LEGACY_BLOB_WRITE = true

export function createSyncEngine(store: AgendaStore, opts: SyncEngineOptions = {}) {
  const { db, vault } = store
  let running: Promise<SyncResult> | null = null
  /** Qualcosa è stato applicato in questo giro (anche se poi il giro si è interrotto). */
  let touched = false
  /** Un conflitto è stato messo in coda durante questo giro. */
  let conflictsQueued = false
  /** Visite cancellate da un altro telefono in questo giro: le loro sedute In poltrona locali (Fase 2) da cancellare. */
  const chairVisitGone = new Set<string>()

  /**
   * In poltrona, Fase 2 — sedute e bozze di lavoro sono SOLO LOCALI (viaggia la loro copia, vedi applyNotes): qui si
   * cancellano soltanto. Per ogni visita cancellata altrove in questo giro (e non tornata) si cancellano seduta,
   * bozze e copia, TRANNE se la cancellazione
   * del suo paziente è contestata (conflitto aperto sul paziente: P2, risurrezione perché qui c'erano dati nuovi).
   * Allora la seduta è un dato nuovo che chi ha cancellato non conosceva: resta finché l'utente conferma la
   * cancellazione (conflicts.resolve 'apply-lost' → patients.remove, che la cancella).
   */
  async function purgeChairOfDeletedVisits() {
    if (!chairVisitGone.size) return
    const ids = [...chairVisitGone]
    chairVisitGone.clear()
    await db.transaction('rw', [db.visits, db.conflicts, db.chairSessions, db.chairDrafts, db.chairNotes, db.outbox], async () => {
      for (const id of ids) {
        if (await db.visits.get(id)) continue
        const copy = (await db.chairNotes.get(id)) as LocalRow | undefined
        const session = (await db.chairSessions.get(id)) ?? (copy as { patientId: string } | undefined)
        if (session) {
          const contested = await db.conflicts
            .where('[tbl+recordId]')
            .equals(['patients', session.patientId])
            .filter((c) => c.status === 'open')
            .count()
          if (contested) continue
        }
        await deleteVisitChairIn(db, id)
        if (copy) {
          await db.chairNotes.delete(id)
          await db.outbox.put({ tbl: 'chairNotes', id, at: nextStamp(copy.updatedAt), ...lineage(trustedLineage(copy)) })
        }
      }
    })
  }

  /** Sedute In poltrona e loro copie di nuovo pari. Una che non si riesce a unire non ferma la sincronizzazione. */
  async function reconcileNotes() {
    vault.key()
    try {
      if (await store.chairLocal.reconcile()) touched = true
    } catch {
      vault.key() // bloccata a metà giro: errore vero
    }
  }
  const notesQueued = () => db.outbox.where('[tbl+id]').between(['chairNotes', Dexie.minKey], ['chairNotes', Dexie.maxKey]).count()

  async function getMeta(): Promise<SyncMeta | undefined> {
    return (await db.syncMeta.get('sync')) as SyncMeta | undefined
  }
  /** Stato nuovo per un collegamento: niente cursore, attese o file di un collegamento precedente. */
  async function freshMeta(userId: string, email: string | undefined, vaultUpdatedAt: string) {
    await db.syncMeta.put({ id: 'sync', userId, email, cursor: 0, vaultUpdatedAt, linkId: newId() } as SyncMetaRow)
  }
  /**
   * Aggiorna lo stato solo se la sincronizzazione è ancora collegata allo stesso
   * account: un giro partito prima di "Scollega" (o di un collegamento a un altro
   * account) non deve ricreare lo stato né scrivere il suo cursore sul nuovo account.
   */
  async function patchMeta(link: string, patch: Partial<SyncMeta>) {
    await db.transaction('rw', db.syncMeta, async () => {
      const cur = (await db.syncMeta.get('sync')) as SyncMeta | undefined
      if (!cur || linkOf(cur) !== link) throw new SyncAbortedError()
      await db.syncMeta.put({ ...cur, ...patch, id: 'sync' } as SyncMetaRow)
    })
  }

  async function dekCheck(key = vault.key()): Promise<string> {
    return encryptJson(key, CHECK_VALUE, CHECK_AAD)
  }
  async function sameDek(check: string, key = vault.key()): Promise<boolean> {
    try {
      return (await decryptJson<string>(key, check, CHECK_AAD)) === CHECK_VALUE
    } catch {
      return false
    }
  }

  /**
   * Collega questo telefono all'account (app già sbloccata).
   * - account vuoto: carica la cassaforte e tutti i dati;
   * - stessa cassaforte: unisce i dati locali con quelli del cloud;
   * - cassaforte diversa: non tocca niente, decide l'utente (vedi adoptRemoteVault).
   */
  async function link(remote: SyncRemote, email?: string): Promise<LinkResult> {
    vault.key()
    await checkProtocol(remote)
    const rv = await remote.getVault()
    if (rv && !(await sameDek(rv.dekCheck))) return 'other-vault'
    if (!rv) {
      const updatedAt = new Date().toISOString()
      await remote.putVault({ record: shareable(await vault.record()), dekCheck: await dekCheck(), updatedAt })
      await freshMeta(remote.userId(), email, updatedAt)
    } else {
      await freshMeta(remote.userId(), email, rv.updatedAt)
    }
    // Un giro ancora in corso del collegamento precedente finisce (o fallisce) prima.
    await running?.catch(() => undefined)
    await store.enqueueAll()
    // La cassaforte del cloud è già quella giusta: non va riscritta con la copia locale.
    await db.outbox.delete(['vault', 'vault'])
    await sync(remote)
    return rv ? 'joined' : 'uploaded'
  }

  /**
   * Nuovo telefono (o telefono vuoto): sostituisce i dati locali con la
   * cassaforte del cloud. Poi si sblocca con la frase segreta dell'account
   * e la prossima sincronizzazione scarica tutto.
   */
  async function adoptRemoteVault(remote: SyncRemote, email?: string): Promise<void> {
    await checkProtocol(remote)
    const rv = await remote.getVault()
    if (!rv) throw new NoCloudDataError()
    validateKdf(rv.record?.kdf, !!opts.allowTestKdf)
    if (rv.record.id !== 'vault' || typeof rv.record.dekByPassphrase !== 'string') {
      throw new Error('Dati del cloud non validi.')
    }
    // I dati di questo telefono (se ce ne sono) restano in un'istantanea locale (P4).
    await db.transaction('rw', db.syncMeta, db.recovery, db.recoveryRows, async () => purgeContested(await getMeta()))
    await store.backup.wipe({ snapshot: 'adopt', keepSnapshots: true })
    await db.transaction('rw', db.vault, db.syncMeta, async () => {
      await db.vault.put(shareable(rv.record))
      await db.syncMeta.put({ id: 'sync', userId: remote.userId(), email, cursor: 0, vaultUpdatedAt: rv.updatedAt, linkId: newId() })
    })
    vault.lock()
    store.notifyChanged()
  }

  /**
   * Dopo un ripristino con la sync attiva:
   * - 'backup': il backup diventa la verità ovunque. Tutto ciò che è nel cloud e
   *   non c'è nel backup viene cancellato, il resto viene riscritto con l'ora di adesso
   *   (così vince sulle versioni più recenti degli altri dispositivi);
   * - 'cloud': si scarta il ripristino e si riscarica tutto dal cloud.
   */
  async function resolveRestore(remote: SyncRemote, choice: 'backup' | 'cloud'): Promise<SyncResult | 'locked'> {
    vault.key()
    // Prima di guardare il cloud: un invio di un giro vecchio ancora in volo deve essere
    // arrivato, altrimenti la scansione non lo vede e "il backup vince" lo lascerebbe vivo.
    await running?.catch(() => undefined)
    await checkProtocol(remote)
    const meta = await getMeta()
    if (!meta?.restorePending) throw new Error('Nessun ripristino in attesa.')
    if (meta.userId !== remote.userId()) throw new Error('Account diverso da quello collegato.')
    /** Il ripristino è ancora quello da risolvere (stesso collegamento, ancora in attesa)? */
    const stillPending = (cur: unknown) => {
      const c = cur as SyncMeta | undefined
      if (!c || !c.restorePending || linkOf(c) !== linkOf(meta)) throw new SyncAbortedError()
    }
    const rv = await remote.getVault()
    const same = !rv || (await sameDek(rv.dekCheck))

    if (choice === 'cloud') {
      if (!same) {
        // Il backup è di un'altra agenda: si riparte dalla cassaforte del cloud.
        await adoptRemoteVault(remote, meta.email)
        return 'locked'
      }
      await store.checkSnapshotSpace()
      await db.transaction('rw', db.tables, async () => {
        stillPending(await db.syncMeta.get('sync'))
        // Ciò che si scarta (il backup ripristinato e le modifiche fatte dopo) resta in un'istantanea (P4).
        const linkAfter = newId()
        await store.snapshotIn('cloud', linkAfter)
        await Promise.all([...SYNC_TABLES.map((tb) => db.table(tb).clear()), db.outbox.clear(), db.graves.clear()])
        // vaultUpdatedAt vuoto: la cassaforte del cloud (frase segreta attuale) torna qui.
        await db.syncMeta.put({ ...meta, cursor: 0, vaultUpdatedAt: '', restorePending: false, keepWorked: undefined, deferred: [], contested: [], skipped: undefined, orphanBlobs: [], blobPrune: [], blobCheck: [], healFailed: [], linkId: linkAfter } as SyncMetaRow)
      }).catch((e) => {
        // Spazio pieno durante l'istantanea: niente è cambiato, l'app mostra "libera spazio".
        throw spaceError(e)
      })
      store.notifyChanged()
      await running?.catch(() => undefined)
      return sync(remote)
    }

    if (!same) {
      throw new Error(
        "Questo backup è di un'altra agenda rispetto a quella nel cloud. Scollega la sincronizzazione e ricollegala per caricarlo.",
      )
    }
    // Ciò che è vivo nel cloud adesso.
    const alive = new Map<string, RemoteRecord>()
    /** Cancellati nel cloud (ultima versione = lapide). */
    const gone = new Set<string>()
    const seen: RemoteRecord[] = []
    /** Righe contabili come sono nel cloud, lapidi comprese (solo con keepWorked). */
    const ledger = new Map<string, RemoteRecord>()
    let cursor = 0
    for (;;) {
      const recs = await remote.pull(cursor, PULL_BATCH)
      for (const r of recs) {
        seen.push({ ...r, payload: '' })
        const key = `${r.tbl}:${r.id}`
        if (meta.keepWorked && r.tbl === 'worked') {
          ledger.set(r.id, r)
        } else if (r.deleted) {
          alive.delete(key)
          gone.add(key)
        } else {
          alive.set(key, r)
          gone.delete(key)
        }
        cursor = Math.max(cursor, r.rev)
      }
      if (recs.length < PULL_BATCH) break
    }
    // "Adesso", ma comunque dopo ogni versione già nel cloud: anche se un altro
    // telefono ha l'orologio avanti, il backup deve vincere.
    let latest = new Date().toISOString()
    for (const r of seen) latest = nextStamp(r.updatedAt, latest)
    const now = latest
    await db.transaction('rw', [...SYNC_TABLES.map((tb) => db.table(tb)), db.outbox, db.syncMeta, db.recovery, db.recoveryRows], async () => {
      // Nel frattempo (scansione del cloud) si può aver scelto "cloud", scollegato o ricollegato.
      stillPending(await db.syncMeta.get('sync'))
      await purgeContested((await db.syncMeta.get('sync')) as SyncMeta | undefined)
      for (const tb of SYNC_TABLES) {
        if (tb === 'conflicts') {
          // I conflitti non si sostituiscono: si uniscono (risolto vince su aperto, vedi
          // applyConflictRow). Quelli del cloud si riapplicano tutti qui sotto; si inviano
          // solo quelli che il cloud non ha, con la loro ora (non quella del ripristino).
          // Un conflitto che il cloud ha cancellato (es. paziente cancellato altrove) ma che il
          // backup riporta: come ogni altro dato del backup vince con l'ora del ripristino,
          // altrimenti il server terrebbe la sua lapide più recente e questo telefono resterebbe
          // l'unico ad averlo, senza che nessuno lo sappia.
          const rows = (await db.conflicts.toArray()) as LocalRow[]
          const send = rows.filter((r) => !alive.has(`${tb}:${r.id}`))
          const revive = send.filter((r) => gone.has(`${tb}:${r.id}`)).map((r) => r.id as string)
          if (revive.length) await db.conflicts.where('id').anyOf(revive).modify({ updatedAt: now })
          await db.outbox.bulkPut(send.map((r) => ({ tbl: tb, id: r.id as string, at: revive.includes(r.id as string) ? now : r.updatedAt! })))
          continue
        }
        if (tb === 'chairNotes') {
          // Appunti non approvati: come i conflitti si uniscono, perché altrove possono essercene di più nuovi e
          // nessuno li ha ancora riletti. Quelli del cloud si riapplicano sotto, se il backup ha la loro visita.
          const rows = (await db.chairNotes.toArray()) as LocalRow[]
          for (const row of rows.filter((x) => !alive.has(`${tb}:${x.id}`))) {
            const back = gone.has(`${tb}:${row.id}`)
            if (back) await db.chairNotes.update(row.id as string, { updatedAt: now, verAt: now, ...lineage(trustedLineage(row)) }) // versione nuova: quella di prima altrove è cancellata
            await db.outbox.put({ tbl: tb, id: row.id as string, at: back ? now : row.updatedAt!, sent: SENT_UNKNOWN })
          }
          continue
        }
        if (tb === 'worked' && meta.keepWorked) {
          // Il backup non sa niente di queste righe: ognuna con la sua ora, e quelle del cloud si riapplicano sotto.
          await db.outbox.bulkPut((await db.worked.toArray()).map((r) => ({ tbl: tb, id: r.id, at: r.updatedAt, sent: SENT_UNKNOWN })))
          continue
        }
        // verAt insieme a updatedAt: la discendenza delle righe del backup resta valida.
        await db.table(tb).toCollection().modify({ updatedAt: now, verAt: now })
        const keys = (await db.table(tb).toCollection().primaryKeys()) as string[]
        await db.outbox.bulkPut(keys.map((id) => ({ tbl: tb, id, at: now, sent: SENT_UNKNOWN })))
        for (const k of keys) alive.delete(`${tb}:${k}`)
      }
      // Conflitti del cloud: si riapplicano (sono già oltre il cursore) e si uniscono a quelli del backup.
      const notes = [...alive.values()].filter((r) => r.tbl === 'chairNotes')
      const withVisit = notes.length ? await db.visits.bulkGet(notes.map((r) => r.id)) : []
      const keep = [...[...alive.values()].filter((r) => r.tbl === 'conflicts'), ...notes.filter((_, i) => withVisit[i]), ...ledger.values()]
      const kept = new Set(keep)
      // Lapidi per ciò che il backup non contiene (mai per i conflitti: sono le versioni perse).
      // Né per le tabelle di un'app più nuova: qui non si sa che cosa contengono, si riscaricano dopo l'aggiornamento.
      const unknown = [...alive.values()].filter((r) => !SYNC_TABLES.includes(r.tbl))
      const skipped = unknown.length ? { tables: [...new Set(unknown.map((r) => r.tbl))], fromRev: Math.min(...unknown.map((r) => r.rev)) } : undefined
      await db.outbox.bulkPut([...alive.values()].filter((r) => !kept.has(r) && SYNC_TABLES.includes(r.tbl)).map((r) => ({ tbl: r.tbl, id: r.id, at: now })))
      await db.outbox.put({ tbl: 'vault', id: 'vault', at: now })
      const deferred = keep.map(({ tbl, id, updatedAt, deleted, payload, rev }) => ({ tbl, id, updatedAt, deleted, payload, rev, reason: 'da unire dopo il ripristino' }))
      await db.syncMeta.put({ ...meta, cursor, restorePending: false, keepWorked: undefined, deferred, contested: [], skipped } as SyncMetaRow)
    })
    store.notifyChanged()
    await running?.catch(() => undefined)
    return sync(remote)
  }

  async function unlink(): Promise<void> {
    await db.transaction('rw', db.syncMeta, db.recovery, db.recoveryRows, async () => {
      await purgeContested(await getMeta())
      await db.syncMeta.clear()
    })
    store.notifyChanged()
  }

  // ---------------- Cassaforte ----------------
  /** Controllo da fare dentro una transazione che include syncMeta. */
  async function checkRun(run: Run) {
    const cur = (await db.syncMeta.get('sync')) as SyncMeta | undefined
    if (!cur || linkOf(cur) !== run.link) throw new SyncAbortedError()
    if (vault.key() !== run.key) throw new SyncAbortedError()
    return cur
  }

  async function syncVault(remote: SyncRemote, meta: SyncMeta, run: Run) {
    const pending = await db.outbox.get(['vault', 'vault'])
    const rv = await remote.getVault()
    if (rv && !(await sameDek(rv.dekCheck, run.key))) {
      throw new Error("L'account contiene un'altra agenda: ricollega la sincronizzazione.")
    }
    const remoteNewer = rv && t(rv.updatedAt) > t(meta.vaultUpdatedAt) && (!pending || t(rv.updatedAt) > t(pending.at))
    if (remoteNewer && rv) {
      // Frase segreta o chiave di recupero cambiate su un altro telefono.
      validateKdf(rv.record?.kdf, !!opts.allowTestKdf)
      // Nella stessa transazione del controllo del collegamento: un giro vecchio non
      // sostituisce la cassaforte di un collegamento nuovo.
      await db.transaction('rw', db.vault, db.outbox, db.syncMeta, async () => {
        const cur = await checkRun(run)
        const local = await db.vault.get('vault')
        const next = shareable(rv.record)
        await db.vault.put(local?.passkeys ? { ...next, passkeys: local.passkeys } : next)
        await db.outbox.delete(['vault', 'vault'])
        await db.syncMeta.put({ ...cur, vaultUpdatedAt: rv.updatedAt, id: 'sync' } as SyncMetaRow)
      })
    } else if (pending) {
      // Cassaforte letta solo se il giro è ancora valido: un ripristino (anche di un'altra
      // agenda) a metà giro non deve finire nel cloud con la chiave sbagliata.
      const rec = await db.transaction('r', db.vault, db.syncMeta, async () => {
        await checkRun(run)
        return db.vault.get('vault')
      })
      if (!rec) throw new Error('Cassaforte non inizializzata.')
      await remote.putVault({ record: shareable(rec), dekCheck: await dekCheck(run.key), updatedAt: pending.at })
      await removeIfUnchanged(pending)
      await patchMeta(run.link, { vaultUpdatedAt: pending.at })
    }
  }

  // ---------------- Invio ----------------
  async function removeIfUnchanged(e: OutboxEntry, run?: Run) {
    await db.transaction('rw', db.outbox, db.graves, db.syncMeta, async () => {
      const cur = await db.outbox.get([e.tbl, e.id])
      if (!cur || cur.at !== e.at) return
      await db.outbox.delete([e.tbl, e.id])
      // Una lapide inviata lascia la coda ma la sua discendenza resta qui (vedi Grave).
      const meta = run && e.ver ? ((await db.syncMeta.get('sync')) as SyncMeta | undefined) : undefined
      if (run && e.ver && meta && linkOf(meta) === run.link) {
        await db.graves.put({ tbl: e.tbl, id: e.id, at: e.at, ver: e.ver, anc: e.anc ?? [] })
      }
    })
  }

  /**
   * Modifiche in coda scritte prima dell'aggiornamento (senza discendenza): ricevono
   * una versione propria prima di partire. Nessun altro può averle viste, quindi se
   * perdono contro una modifica parallela vengono conservate come conflitto. Le righe
   * non in coda restano senza versione (non sono mai parallele: niente conflitti finti).
   */
  async function adoptLegacyPending(run: Run) {
    // Voci "conflicts" senza versione e senza riga: solo un ripristino "vince il backup" di
    // un'app senza P1 le crea (metteva in coda come lapidi le righe del cloud che non
    // conosceva). Inviarle cancellerebbe nel cloud versioni perse ancora aperte. Si tolgono,
    // e i conflitti si riscaricano tutti una volta (quel ripristino aveva saltato il cursore).
    const legacy = (await db.outbox.toArray()).filter((e) => e.tbl === 'conflicts' && !e.ver)
    if (legacy.length) {
      await db.transaction('rw', db.conflicts, db.outbox, db.syncMeta, async () => {
        await checkRun(run)
        let dropped = 0
        for (const e of legacy) {
          const cur = await db.outbox.get(['conflicts', e.id])
          if (!cur || cur.ver || (await db.conflicts.get(e.id))) continue
          await db.outbox.delete(['conflicts', e.id])
          dropped++
        }
        if (dropped) {
          const m = (await db.syncMeta.get('sync')) as unknown as SyncMeta
          const tables = [...new Set([...(m.skipped?.tables ?? []), 'conflicts'])]
          await db.syncMeta.put({ ...m, skipped: { tables, fromRev: 1 } } as SyncMetaRow)
        }
      })
    }
    const byTable = new Map<string, OutboxEntry[]>()
    for (const e of await db.outbox.toArray()) {
      if (!SYNC_TABLES.includes(e.tbl) || e.tbl === 'conflicts') continue
      byTable.set(e.tbl, [...(byTable.get(e.tbl) ?? []), e])
    }
    // Una transazione per tabella (non per riga): dopo un ripristino la coda può essere lunga.
    for (const [tbl, entries] of byTable) {
      await db.transaction('rw', db.table(tbl), db.outbox, db.syncMeta, async () => {
        await checkRun(run)
        const rows = (await db.table(tbl).bulkGet(entries.map((e) => e.id))) as (LocalRow | undefined)[]
        for (let i = 0; i < entries.length; i++) {
          const row = rows[i]
          const cur = await db.outbox.get([tbl, entries[i].id])
          if (!cur) continue
          if (row && !trustedLineage(row).ver) await db.table(tbl).put({ ...row, ...lineage({ anc: row.anc }), verAt: row.updatedAt })
          else if (!row && !cur.ver) await db.outbox.put({ ...cur, ...lineage() })
        }
      })
    }
  }

  async function push(remote: SyncRemote, run: Run): Promise<number> {
    const link = run.link
    const uid = remote.userId()
    await adoptLegacyPending(run)
    const all = (await db.outbox.toArray()).filter((e) => SYNC_TABLES.includes(e.tbl))
    // Un gruppo per tabella: se il cloud rifiuta una tabella nuova, le altre passano lo stesso.
    const groups = new Map<string, OutboxEntry[]>()
    for (const e of all) groups.set(e.tbl, [...(groups.get(e.tbl) ?? []), e])
    // Pazienti nuovi o modificati per primi: se la rete cade a metà, gli altri non ricevono
    // sedute di un paziente che non hanno mai visto. Le cancellazioni di pazienti per ultime:
    // chi le riceve ha già ricevuto quelle dei loro dati e conflitti (vedi resurrectIfNewData).
    const order: [string, OutboxEntry[]][] = [...groups].filter(([tbl]) => tbl !== 'patients' && tbl !== 'worked')
    const patients = groups.get('patients') ?? []
    // Le righe contabili prima delle lapidi delle sedute: se la rete cade a metà, gli altri dispositivi non
    // vedono i compensi scendere (finché ci sono entrambe la seduta si conta una volta sola).
    order.unshift(['patients', patients.filter((e) => !e.ver)], ['worked', groups.get('worked') ?? []])
    order.push(['patients', patients.filter((e) => e.ver)])
    const waiting: string[] = []
    const rejected: NonNullable<SyncMeta['rejected']> = []
    const known = new Map(((await getMeta())?.rejected ?? []).map((x) => [`${x.tbl}:${x.id}`, x]))
    let n = 0
    for (const [tbl, entries] of order) {
      try {
        n += await pushEntries(remote, uid, entries, run, known, rejected)
      } catch (err) {
        if (!isUnknownTable(err)) {
          // Rete caduta: si ricorda comunque ciò che è stato rifiutato, per non ricaricarlo a ogni giro.
          if (rejected.length) {
            const all = new Map([...known.values(), ...rejected].map((x) => [`${x.tbl}:${x.id}`, x]))
            await patchMeta(link, { rejected: [...all.values()] })
          }
          throw err
        }
        if (!waiting.includes(tbl)) waiting.push(tbl)
      }
    }
    const before = (await getMeta())?.waitingTables ?? []
    if (waiting.join() !== before.join()) await patchMeta(link, { waitingTables: waiting })
    if (!sameJson(rejected, [...known.values()])) await patchMeta(link, { rejected })
    return n
  }

  type Rejected = NonNullable<SyncMeta['rejected']>[number]
  async function pushEntries(remote: SyncRemote, uid: string, entries: OutboxEntry[], run: Run, known: Map<string, Rejected>, rejected: Rejected[]): Promise<number> {
    let n = 0
    for (let i = 0; i < entries.length; i += PUSH_BATCH) {
      const batch = entries.slice(i, i + PUSH_BATCH)
      const out: Omit<RemoteRecord, 'rev'>[] = []
      const resolvedFiles: string[] = []
      const skipped = new Set<OutboxEntry>()
      const reject = (e: OutboxEntry, ver?: string) => {
        skipped.add(e)
        rejected.push({ tbl: e.tbl, id: e.id, ...(ver ? { ver } : {}), at: new Date().toISOString() })
      }
      for (const e of batch) {
        // Riga letta solo se il giro è ancora valido: dopo un ripristino una riga "mancante"
        // diventerebbe una lapide e cancellerebbe il record nel cloud.
        const row = await db.transaction('rw', db.table(e.tbl), db.syncMeta, db.outbox, async () => {
          await checkRun(run)
          const r = (await db.table(e.tbl).get(e.id)) as LocalRow | undefined
          // Da qui questa versione può arrivare al cloud: le versioni successive la terranno tra le antenate.
          const cur = await db.outbox.get([e.tbl, e.id])
          if (r?.ver && cur && cur.sent !== r.ver) await db.outbox.put({ ...cur, sent: r.ver })
          // Cancellato dopo aver letto la coda: `e` non ha la discendenza (né l'elenco dei dati del
          // paziente) della lapide. Quella giusta è in coda e parte al prossimo giro.
          if (!r && cur?.at !== e.at) return 'later' as const
          return r as Record<string, unknown> | undefined
        })
        if (row === 'later') {
          skipped.add(e)
          continue
        }
        if (!row) {
          // I file nel cloud NON si tolgono qui: se il server rifiuta la lapide perché
          // un altro telefono ha modificato la foto dopo, la foto resta viva e i suoi
          // file servono. Si tolgono quando la lapide torna dal server (vedi pull).
          // La lapide porta (cifrata) la sua discendenza: serve a riconoscere i conflitti.
          // Conflitto cancellato (paziente cancellato): via anche il file della versione persa.
          if (e.tbl === 'conflicts') resolvedFiles.push(conflictBlobPath(uid, e.id, 'image'), conflictBlobPath(uid, e.id, 'thumb'))
          const lin = { ver: e.ver, anc: e.anc ?? [], ...(e.children ? { children: e.children } : {}), ...(e.unsent ? { unsent: e.unsent } : {}) }
          const payload = e.ver ? await encryptJson(run.key, lin, aad(`sync:${e.tbl}`, e.id)) : ''
          out.push({ tbl: e.tbl, id: e.id, updatedAt: e.at, deleted: true, payload })
          continue
        }
        const ver = row.ver as string | undefined
        const before = known.get(`${e.tbl}:${e.id}`)
        if (before && before.ver === ver && Math.abs(Date.now() - t(before.at)) < REJECTED_RETRY_MS) {
          skipped.add(e)
          rejected.push(before)
          continue
        }
        const { image, thumb, ...rest } = row
        const withFile = BLOB_TABLES.includes(e.tbl) || (e.tbl === 'conflicts' && ArrayBuffer.isView(image))
        try {
          if (BLOB_TABLES.includes(e.tbl)) {
            // Prima la versione immutabile (mai sovrascritta da un altro telefono), poi il
            // percorso vecchio per le app senza P3. Il record parte solo dopo i file.
            const v = await blobVersion(await innerFileKey(e.tbl, row as LocalRow))
            await remote.putBlob(versionPath(uid, e.id, v, 'image'), image as Uint8Array<ArrayBuffer>)
            await remote.putBlob(versionPath(uid, e.id, v, 'thumb'), thumb as Uint8Array<ArrayBuffer>)
            // Documento: se il cloud ha già una versione più recente (che vincerà), il percorso
            // vecchio non si tocca: potrebbe essere l'unica copia del file di un'app senza P3.
            const cloudRec = LEGACY_BLOB_WRITE && e.tbl === 'docs' ? await remote.getRecord(e.tbl, e.id) : undefined
            const losing = !!cloudRec && t(cloudRec.updatedAt) > t((row.updatedAt as string) || e.at)
            if (LEGACY_BLOB_WRITE && !losing) {
              await remote.putBlob(blobPath(uid, e.id, 'image'), image as Uint8Array<ArrayBuffer>)
              await remote.putBlob(blobPath(uid, e.id, 'thumb'), thumb as Uint8Array<ArrayBuffer>)
            }
            // Le foto non cambiano mai file; un documento sì: la sua versione vecchia diventa da togliere.
            if (e.tbl === 'docs') pruneLater.add(`${e.tbl}:${e.id}`)
            checkLater.set(`${e.tbl}:${e.id}`, v)
          } else if (withFile) {
            await remote.putBlob(conflictBlobPath(uid, e.id, 'image'), image as Uint8Array<ArrayBuffer>)
            await remote.putBlob(conflictBlobPath(uid, e.id, 'thumb'), thumb as Uint8Array<ArrayBuffer>)
          }
        } catch (err) {
          if (!isTooLarge(err)) throw err
          reject(e, ver) // il record non parte senza il suo file, ma gli altri sì
          continue
        }
        // Conflitto risolto: il file della versione persa non serve più nel cloud.
        if (e.tbl === 'conflicts' && row.file && row.status === 'resolved') {
          resolvedFiles.push(conflictBlobPath(uid, e.id, 'image'), conflictBlobPath(uid, e.id, 'thumb'))
        }
        out.push({
          tbl: e.tbl,
          id: e.id,
          updatedAt: (row.updatedAt as string) || e.at,
          deleted: false,
          payload: await encryptJson(run.key, withFile ? rest : row, aad(`sync:${e.tbl}`, e.id)),
        })
      }
      try {
        await remote.push(out)
      } catch (err) {
        if (!isTooLarge(err)) throw err
        // Il cloud rifiuta tutto il blocco per un solo record: uno alla volta, così passa il resto.
        for (const o of [...out]) {
          try {
            await remote.push([o])
          } catch (one) {
            if (!isTooLarge(one)) throw one
            out.splice(out.indexOf(o), 1)
            const e = batch.find((x) => x.id === o.id)!
            reject(e, ((await db.table(e.tbl).get(e.id)) as LocalRow | undefined)?.ver)
          }
        }
      }
      for (const e of batch) if (!skipped.has(e)) await removeIfUnchanged(e, run)
      // Anche le lapidi di foto/documenti: i loro file si toglieranno dopo l'attesa.
      for (const o of out) if (BLOB_TABLES.includes(o.tbl) && o.deleted) pruneLater.add(`${o.tbl}:${o.id}`)
      await savePruneLater(run.link)
      if (resolvedFiles.length) {
        // Se non si riesce, si riprova con gli altri file orfani al prossimo giro.
        const orphans = (await getMeta())?.orphanBlobs ?? []
        await remote.removeBlobs(resolvedFiles).catch(() => patchMeta(run.link, { orphanBlobs: [...new Set([...orphans, ...resolvedFiles])] }))
      }
      n += out.length
    }
    return n
  }

  /**
   * Le lapidi ricordate durano GRAVE_DAYS: una modifica fatta su un telefono rimasto
   * spento più a lungo farà tornare il record senza conflitto "cancellato qui"
   * (nessun dato clinico perso: si perde solo la cancellazione).
   */
  async function pruneGraves() {
    const limit = Date.now() - GRAVE_DAYS * 86_400_000
    await db.graves.filter((g) => t(g.at) < limit).delete()
  }

  // ---------------- Download ----------------
  type LocalRow = { updatedAt?: string; payload?: string; image?: Uint8Array; thumb?: Uint8Array; ver?: string; anc?: string[]; verAt?: string } & Record<string, unknown>

  /**
   * Il record del cloud vince sullo stato locale? Stessa regola del server:
   * vince l'ora più recente; a parità vince l'ultimo arrivato al server, quindi
   * a parità ci si allinea al cloud, tranne quando c'è una modifica locale in
   * coda (verrà inviata e, a parità, il server terrà quella).
   */
  function remoteWins(r: RemoteRecord, local: LocalRow | undefined, pending: OutboxEntry | undefined): boolean {
    const rt = t(r.updatedAt)
    if (pending && t(pending.at) >= rt) return false
    if (local && t(local.updatedAt) > rt) return false
    return true
  }

  /** La chiave del file (foto/documento) scritta nel payload interno di una riga. */
  async function innerFileKey(tbl: string, row: LocalRow): Promise<string> {
    const secret = await decryptJson<{ fileKey?: unknown }>(vault.key(), row.payload as string, aad(tbl, row.id as string))
    if (typeof secret.fileKey !== 'string') throw new Error('chiave del file mancante')
    return secret.fileKey
  }

  /**
   * I file cifrati di una foto/documento per la versione `row` arrivata dal cloud.
   * Si riusano quelli locali solo se sono dello stesso file (stessa chiave): un
   * documento può avere il file sostituito, e i byte vecchi con la chiave nuova
   * sarebbero un file corrotto. I file scaricati si verificano prima di salvarli.
   */
  async function blobsFor(remote: SyncRemote, tbl: string, row: LocalRow, local: LocalRow | undefined) {
    vault.key() // bloccata a metà giro: errore vero, non "record illeggibile"
    let fileKey: string
    try {
      fileKey = await innerFileKey(tbl, row)
    } catch {
      throw new DeferError('contenuto illeggibile')
    }
    if (local?.image && local.thumb && local.payload) {
      const localKey = await innerFileKey(tbl, local).catch(() => '')
      if (localKey === fileKey) return { image: local.image, thumb: local.thumb, reused: true }
    }
    const got = await fetchVersion(remote, tbl, row.id as string, fileKey)
    if (got === 'missing') throw new DeferError('file non ancora disponibile nel cloud')
    // Di solito (solo percorso vecchio): il file nel cloud è già quello di una versione più nuova.
    if (got === 'mismatch') throw new DeferError('file nel cloud non corrispondente')
    return { ...got, reused: false }
  }

  /**
   * I file di una versione: dal percorso immutabile, altrimenti (file caricati da app
   * senza P3) dal percorso vecchio. Sempre verificati con la chiave del file.
   */
  async function fetchVersion(remote: SyncRemote, tbl: string, id: string, fileKey: string) {
    const uid = remote.userId()
    const v = await blobVersion(fileKey)
    const key = await importRawKey(fromB64Url(fileKey))
    let result: 'missing' | 'mismatch' = 'missing'
    for (const [ip, tp] of [
      [versionPath(uid, id, v, 'image'), versionPath(uid, id, v, 'thumb')],
      [blobPath(uid, id, 'image'), blobPath(uid, id, 'thumb')],
    ]) {
      const image = await remote.getBlob(ip)
      const thumb = await remote.getBlob(tp)
      if (!image || !thumb) continue
      try {
        await decryptBytes(key, image, aad(tbl, id, 'image'))
        await decryptBytes(key, thumb, aad(tbl, id, 'thumb'))
      } catch {
        result = 'mismatch'
        continue
      }
      if (ip !== versionPath(uid, id, v, 'image')) {
        // Trovato solo nel percorso vecchio (caricato da un'app senza P3): lo si mette al
        // sicuro nel percorso immutabile, prima che un altro invio lo sovrascriva.
        await remote.putBlob(versionPath(uid, id, v, 'image'), image).catch(() => undefined)
        await remote.putBlob(versionPath(uid, id, v, 'thumb'), thumb).catch(() => undefined)
      }
      return { image, thumb }
    }
    return result
  }

  // ---------------- Pulizia dei file nel cloud ----------------
  /** Foto/documenti toccati in questo giro (invio o ricezione): candidati alla pulizia. */
  const pruneLater = new Set<string>()
  const blobGrace = opts.blobGraceMs ?? BLOB_GRACE_MS

  async function savePruneLater(link: string) {
    if (!pruneLater.size) return
    const now = new Date().toISOString()
    const list = new Map(((await getMeta())?.blobPrune ?? []).map((c) => [`${c.tbl}:${c.id}`, c]))
    for (const k of pruneLater) {
      const [tbl, id] = k.split(':')
      // L'attesa riparte dall'ultimo cambiamento visto.
      list.set(k, { tbl, id, at: now })
    }
    pruneLater.clear()
    await patchMeta(link, { blobPrune: [...list.values()] })
  }

  /** Ora del server (non del telefono, che può essere avanti): da un piccolo file segnaposto. */
  async function serverNow(remote: SyncRemote): Promise<number | undefined> {
    const uid = remote.userId()
    await remote.putBlob(`${uid}/orologio/ora`, new Uint8Array(1))
    const e = (await remote.listBlobs(`${uid}/orologio`)).find((x) => x.name === 'ora')
    return e?.updatedAt ? t(e.updatedAt) : undefined
  }

  /** Quanti record si puliscono al massimo per giro (il resto al giro dopo). */
  const PRUNE_PER_SYNC = 20

  /**
   * Toglie dal cloud le versioni di file che non servono più. Non c'è una cancellazione
   * condizionata nello storage, quindi si restringe la finestra il più possibile e si
   * ripara il resto (healBlobs):
   * - solo per record fermi da almeno BLOB_GRACE, mai con modifiche in coda o in attesa qui;
   * - la versione da tenere la dice il record com'è ADESSO nel cloud (non la copia locale,
   *   che può essere indietro): record vivo → si tiene la sua versione (e il percorso vecchio);
   *   cancellato → si toglie tutto;
   * - si toglie solo un file caricato l'ultima volta da più di BLOB_GRACE, misurato con
   *   l'ora del server: chi sta per inviare un record con quella versione la ricarica prima;
   * - se tra il controllo e la rimozione passa troppo tempo (telefono sospeso), si rinuncia.
   */
  async function pruneBlobs(remote: SyncRemote, link: string) {
    const meta0 = await getMeta()
    const list = meta0?.blobPrune ?? []
    const local = Date.now()
    const due = list.filter((c) => local - t(c.at) >= blobGrace)
    if (!due.length) return
    const held = new Set((meta0?.deferred ?? []).map((d) => `${d.tbl}:${d.id}`))
    const uid = remote.userId()
    const done = new Set<string>()
    const retry = new Map<string, NonNullable<SyncMeta['blobPrune']>[number]>()
    let now: number | undefined
    try {
      now = await serverNow(remote)
    } catch (e) {
      if (e instanceof SyncAbortedError) throw e
    }
    if (now === undefined) return
    const old = (e: BlobEntry) => !!e.updatedAt && now! - t(e.updatedAt) >= blobGrace
    for (const c of due.slice(0, PRUNE_PER_SYNC)) {
      const k = `${c.tbl}:${c.id}`
      try {
        if (held.has(k) || (await db.outbox.get([c.tbl, c.id]))) {
          retry.set(k, c)
          continue
        }
        const started = Date.now()
        const rec = await remote.getRecord(c.tbl, c.id)
        let current: string | undefined
        if (rec && !rec.deleted) {
          const row = await decryptJson<LocalRow>(vault.key(), rec.payload, aad(`sync:${c.tbl}`, c.id))
          current = await blobVersion(await innerFileKey(c.tbl, row))
        }
        const alive = !!rec && !rec.deleted
        const remove: string[] = []
        let young = false
        for (const e of await remote.listBlobs(`${uid}/${c.id}`)) {
          if (e.folder) {
            if (e.name === current) continue
            const files = await remote.listBlobs(`${uid}/${c.id}/${e.name}`)
            if (files.some((f) => !old(f))) young = true
            else remove.push(...files.map((f) => `${uid}/${c.id}/${e.name}/${f.name}`))
          } else if (!alive) {
            if (old(e)) remove.push(`${uid}/${c.id}/${e.name}`)
            else young = true
          }
        }
        if (Date.now() - started > 30_000) {
          retry.set(k, c) // troppo lento (sospeso?): il quadro può essere cambiato
          continue
        }
        if (remove.length) await remote.removeBlobs(remove)
        if (young) retry.set(k, { ...c, at: new Date(local).toISOString() })
        else done.add(k)
      } catch (e) {
        if (e instanceof SyncAbortedError) throw e
        retry.set(k, c)
      }
    }
    // Rilettura: altri candidati possono essere arrivati nel frattempo (non si perdono).
    const latest = (await getMeta())?.blobPrune ?? []
    const keep = latest.filter((c) => !done.has(`${c.tbl}:${c.id}`)).map((c) => {
      const r = retry.get(`${c.tbl}:${c.id}`)
      return r && r.at > c.at ? r : c
    })
    await patchMeta(link, { blobPrune: keep })
  }

  /** Versioni di file inviate in questo giro, da controllare nei giorni seguenti. */
  const checkLater = new Map<string, string>()
  const HEAL_PER_SYNC = 10

  /**
   * Riparazione: per 2×BLOB_GRACE dopo l'invio, una volta al giorno (al massimo HEAL_PER_SYNC
   * per giro), si controlla che i file della versione inviata siano ancora nel cloud. Se
   * mancano (es. tolti da una pulizia di un telefono rimasto indietro proprio mentre si
   * inviava), si ricaricano dai byte locali: il record resta sempre scaricabile.
   */
  async function healBlobs(remote: SyncRemote, link: string) {
    const nowIso = new Date().toISOString()
    const now = t(nowIso)
    const every = Math.max(1, Math.floor(blobGrace / 7))
    const list = new Map(((await getMeta())?.blobCheck ?? []).map((c) => [`${c.tbl}:${c.id}`, c]))
    for (const [k, v] of checkLater) {
      const [tbl, id] = k.split(':')
      list.set(k, { tbl, id, v, until: new Date(now + 2 * blobGrace).toISOString(), checkedAt: nowIso })
    }
    checkLater.clear()
    const uid = remote.userId()
    const failed = new Map(((await getMeta())?.healFailed ?? []).map((f) => [`${f.tbl}:${f.id}`, f]))
    let n = 0
    for (const [k, c] of list) {
      if (t(c.until) < now) {
        // Scaduto: se l'ultimo tentativo era fallito, l'utente deve saperlo.
        if (c.failed) failed.set(k, { tbl: c.tbl, id: c.id })
        list.delete(k)
        continue
      }
      if (now - t(c.checkedAt) < every || n >= HEAL_PER_SYNC) continue
      n++
      try {
        const row = (await db.table(c.tbl).get(c.id)) as LocalRow | undefined
        if (!row?.image || !row.thumb || (await db.outbox.get([c.tbl, c.id]))) {
          if (!row) list.delete(k)
          continue
        }
        if ((await blobVersion(await innerFileKey(c.tbl, row))) !== c.v) {
          list.delete(k) // il record qui ha un altro file: se ne occupa chi l'ha inviato
          continue
        }
        const files = new Set((await remote.listBlobs(`${uid}/${c.id}/${c.v}`)).map((f) => f.name))
        if (!files.has('image')) await remote.putBlob(versionPath(uid, c.id, c.v, 'image'), row.image as Uint8Array<ArrayBuffer>)
        if (!files.has('thumb')) await remote.putBlob(versionPath(uid, c.id, c.v, 'thumb'), row.thumb as Uint8Array<ArrayBuffer>)
        list.set(k, { ...c, checkedAt: nowIso, failed: 0 })
        failed.delete(k)
      } catch (e) {
        if (e instanceof SyncAbortedError) throw e
        // Non si nasconde: si riprova al prossimo controllo e, se scade così, va in healFailed.
        list.set(k, { ...c, checkedAt: nowIso, failed: (c.failed ?? 0) + 1 })
      }
    }
    await patchMeta(link, { blobCheck: [...list.values()], healFailed: [...failed.values()] })
  }

  const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

  /**
   * La versione che perde (`loser`) va conservata come conflitto?
   * - Entrambe con discendenza: sì se `loser` non è tra le antenate di `winner`
   *   (scritta senza averla vista).
   * - `loser` senza discendenza (modifica fatta prima dell'aggiornamento dell'app):
   *   sì se era ancora in coda, cioè di sicuro mai vista da nessuno.
   * - `winner` senza discendenza (scritta da una versione vecchia dell'app): sì,
   *   per prudenza. Al massimo un conflitto in più finché ci sono app vecchie.
   */
  /** Le righe contabili dei pazienti eliminati non hanno conflitti: nessuno le scrive a mano, vince la più recente. */
  const noConflicts = (tbl: string) => tbl === 'worked'

  function parallel(loser: Lineage | undefined, winner: Lineage | undefined, loserPending = false): boolean {
    if (!loser?.ver) return loserPending
    if (!winner?.ver) return true
    // Versione di resurrezione (P2) che ricopia dati già noti a chi vince: nulla di perso.
    if (loser.rez && (winner.ver === loser.rez || (winner.anc ?? []).includes(loser.rez))) return false
    return loser.ver !== winner.ver && !(winner.anc ?? []).includes(loser.ver)
  }

  interface EngineConflict extends Omit<ConflictDraft, 'file'> {
    /** Foto/documenti: il file della versione persa (cifrato con la sua chiave). */
    file?: { image: Uint8Array; thumb: Uint8Array }
  }

  async function buildConflict(tbl: string, recordId: string, c: EngineConflict) {
    const rec = await conflictRecord(tbl, recordId, { ...c, file: !!c.file })
    const row = (await store.encodeRow('conflicts', rec as StoredConflict & Record<string, unknown>)) as LocalRow
    if (c.file) {
      row.image = c.file.image
      row.thumb = c.file.thumb
    }
    return row
  }

  /** Conserva il conflitto (se non c'è già) e lo mette in coda per gli altri dispositivi. Dentro una transazione con conflicts e outbox. */
  async function putConflict(row: LocalRow & { id?: unknown }) {
    const id = row.id as string
    const cur = (await db.conflicts.get(id)) as LocalRow | undefined
    if (cur) {
      // Già rilevato altrove senza il file (che solo questo telefono ha): si aggiunge.
      if (cur.status !== 'open' || cur.file || !row.file || !row.image) return
      const at = nextStamp(cur.updatedAt)
      await db.conflicts.put({ ...cur, file: true, image: row.image, thumb: row.thumb, updatedAt: at } as never)
      await db.outbox.put({ tbl: 'conflicts', id, at })
    } else {
      await db.conflicts.put(row as never)
      await db.outbox.put({ tbl: 'conflicts', id, at: row.updatedAt! })
    }
    touched = true
    conflictsQueued = true
  }

  /** Chiave del file di una riga di foto/documento (dal suo payload cifrato). */
  async function fileKeyOf(tbl: string, id: string, row: LocalRow | undefined): Promise<string | undefined> {
    if (!row?.payload) return undefined
    const s = await decryptJson<{ fileKey?: string }>(vault.key(), row.payload, aad(tbl, id)).catch(() => undefined)
    return s?.fileKey
  }

  /** Il file della versione locale che perde va conservato? (cancellata o file diverso nella vincente) */
  async function lostFile(tbl: string, id: string, local: LocalRow | undefined, winner: LocalRow | undefined) {
    if (!BLOB_TABLES.includes(tbl) || !local?.image || !local.thumb) return undefined
    if (winner && (await fileKeyOf(tbl, id, local)) === (await fileKeyOf(tbl, id, winner))) return undefined
    return { image: local.image, thumb: local.thumb }
  }

  const same = (a: LocalRow | undefined, b: LocalRow | undefined) => a?.updatedAt === b?.updatedAt && a?.ver === b?.ver && a?.payload === b?.payload && a?.status === b?.status
  const samePending = (a: OutboxEntry | undefined, b: OutboxEntry | undefined) => a?.at === b?.at && a?.ver === b?.ver

  /**
   * Applica un record del cloud. Decifrare e scaricare i file è asincrono e fuori
   * transazione: nel frattempo l'utente (o un'altra scheda) può scrivere. Per
   * questo la decisione si rifà DENTRO la transazione finale, rileggendo riga e
   * coda: se sono cambiate, si ricomincia da capo con lo stato nuovo.
   *
   * Conflitti (P1): se la versione che perde (locale o remota) è stata scritta senza
   * vedere quella che vince, si conserva in `conflicts`, cifrata, per l'utente.
   */
  async function apply(remote: SyncRemote, link: string, r: RemoteRecord, last = false): Promise<boolean> {
    for (let attempt = 0; ; attempt++) {
      const res = r.tbl === 'conflicts' ? await applyConflictRow(remote, link, r, last) : r.tbl === 'chairNotes' ? await applyNotes(link, r) : await applyOnce(remote, link, r)
      if (res !== 'retry') return res
      if (attempt >= 4) throw new Error('Dati cambiati durante la sincronizzazione, riprovo.')
    }
  }

  /** Restano qui dati di questo paziente, o versioni perse ancora da scegliere? Dentro una transazione con le tabelle dei figli. */
  async function hasPatientData(patientId: string): Promise<boolean> {
    for (const tbl of PATIENT_CHILD_TABLES)
      if (await db.table(tbl).where('[patientId+date]').between([patientId, Dexie.minKey], [patientId, Dexie.maxKey], true, true).count()) return true
    return !!(await db.conflicts.filter((c) => c.patientId === patientId && c.status === 'open' && c.tbl !== 'patients').count())
  }
  /**
   * "Lascia cancellato" scelto altrove su una scheda già tolta, mentre qui ci sono dati del paziente. Se chi ha
   * scelto li conosceva, le loro cancellazioni arrivano nello stesso giro: si decide a fine ricezione. Se restano
   * sono nuovi e la scelta si ripropone, altrimenti resterebbero senza scheda e senza che nessuno lo sappia.
   * In SyncMeta, così un giro interrotto dopo aver salvato il cursore non le dimentica.
   */
  async function decideContested(remote: SyncRemote, link: string): Promise<number> {
    let n = 0
    const meta = await getMeta()
    // Prima i conflitti: se la scelta sulla scheda si ripropone, vale quella (vedi settleDeletedPatient).
    const list = [...(meta?.contested ?? [])].sort((a, b) => Number(a.tbl === 'patients') - Number(b.tbl === 'patients'))
    // Una foto in attesa del suo file può essere il dato nuovo: finché non arriva non si decide sulle schede.
    const waiting = (meta?.deferred ?? []).some((d) => !d.deleted && (PATIENT_CHILD_TABLES as readonly string[]).includes(d.tbl))
    for (const r of list) {
      if (r.tbl === 'patients' && waiting) continue
      for (let attempt = 0; ; attempt++) {
        const res = r.tbl === 'patients' ? await settleDeletedPatient(link, r) : await apply(remote, link, r, true)
        if (res === 'retry' && attempt < 4) continue
        if (res === 'retry') throw new Error('Dati cambiati durante la sincronizzazione, riprovo.')
        if (res) n++
        break
      }
    }
    if (list.length) await patchMeta(link, { contested: waiting ? list.filter((r) => r.tbl === 'patients') : [] })
    return n
  }

  /**
   * Un conflitto arrivato dal cloud. "Risolto" vince sempre su "aperto", qualunque sia
   * l'ora: un conflitto risolto non si riapre mai (né per una rilevazione tardiva su un
   * altro telefono, né per un backup vecchio). Se la versione risolta è la meno recente,
   * la si rimanda con un'ora nuova così vince anche nel cloud.
   */
  async function applyConflictRow(remote: SyncRemote, link: string, r: RemoteRecord, last = false): Promise<boolean | 'retry'> {
    const local0 = (await db.conflicts.get(r.id)) as LocalRow | undefined
    const pending0 = await db.outbox.get(['conflicts', r.id])
    const key = vault.key()
    let row: LocalRow | undefined
    if (!r.deleted) {
      try {
        row = await decryptJson<LocalRow>(key, r.payload, aad('sync:conflicts', r.id))
      } catch {
        throw new DeferError('contenuto illeggibile')
      }
      if (!row || row.id !== r.id) throw new DeferError('record del cloud non coerente')
    }
    // Risolto > aperto col file della versione persa > aperto senza file: mai perdere il file.
    const rank = (x: LocalRow | undefined) => (x?.status === 'resolved' ? 2 : x?.file ? 1 : 0)
    const localAt = [local0?.updatedAt, pending0?.at].filter(Boolean).sort().pop()
    let take: boolean
    let requeue = false
    if (!local0) take = r.deleted ? !!pending0 && remoteWins(r, undefined, pending0) : true
    else if (row && rank(row) !== rank(local0)) {
      take = rank(row) > rank(local0)
      requeue = true
    } else take = remoteWins(r, local0, pending0)

    if (!take) {
      // Si tiene il risolto locale; se il cloud ha un'ora uguale o più recente, va rimandato.
      if (!requeue || (localAt && t(localAt) > t(r.updatedAt) && pending0)) return false
      return db.transaction('rw', db.conflicts, db.outbox, db.syncMeta, async () => {
        const meta = (await db.syncMeta.get('sync')) as SyncMeta | undefined
        if (!meta || linkOf(meta) !== link) throw new SyncAbortedError()
        const local = (await db.conflicts.get(r.id)) as LocalRow | undefined
        if (!same(local, local0) || !samePending(await db.outbox.get(['conflicts', r.id]), pending0)) return 'retry' as const
        const at = nextStamp(localAt && t(localAt) > t(r.updatedAt) ? localAt : r.updatedAt)
        await db.conflicts.put({ ...local!, updatedAt: at } as never)
        await db.outbox.put({ tbl: 'conflicts', id: r.id, at })
        touched = true
        return false
      })
    }

    if (row && local0 && !requeue && sameJson(withoutBlobs(local0), row)) return false
    // Conflitto aperto con file: il file si scarica (o si riusa quello già qui).
    if (row?.file && row.status === 'open') {
      if (local0?.image && local0.thumb) {
        row.image = local0.image
        row.thumb = local0.thumb
      } else {
        // tbl e recordId sono tra i campi in chiaro della riga, il resto nel payload.
        const c = { ...(await decryptJson<StoredConflict>(key, row.payload!, aad('conflicts', r.id))), tbl: row.tbl as string, recordId: row.recordId as string }
        const fileKey = await fileKeyOf(c.tbl, c.recordId, c.lostRow as LocalRow)
        try {
          const uid = remote.userId()
          const [image, thumb] = await Promise.all([remote.getBlob(conflictBlobPath(uid, r.id, 'image')), remote.getBlob(conflictBlobPath(uid, r.id, 'thumb'))])
          if (!image || !thumb || !fileKey) throw new Error('mancante')
          const k = await importRawKey(fromB64Url(fileKey))
          await decryptBytes(k, image, aad(c.tbl, c.recordId, 'image'))
          await decryptBytes(k, thumb, aad(c.tbl, c.recordId, 'thumb'))
          row.image = image
          row.thumb = thumb
        } catch {
          throw new DeferError('file del conflitto non ancora disponibile')
        }
      }
    }
    return db.transaction('rw', [db.conflicts, db.outbox, db.syncMeta, db.graves, db.patients, ...PATIENT_CHILD_TABLES.map((x) => db.table(x))], async () => {
      const meta = (await db.syncMeta.get('sync')) as SyncMeta | undefined
      if (!meta || linkOf(meta) !== link) throw new SyncAbortedError()
      const local = (await db.conflicts.get(r.id)) as LocalRow | undefined
      const pending = await db.outbox.get(['conflicts', r.id])
      if (!same(local, local0) || !samePending(pending, pending0)) return 'retry' as const
      touched = true
      // Conflitto RISOLTO (nessuna versione persa dentro) di un paziente cancellato qui: arriva
      // dopo la cancellazione e l'ha superata nel cloud. Non deve restare (con il patientId) su
      // ogni telefono: lo si cancella di nuovo, più recente. Solo i risolti: un aperto può
      // precedere il paziente "risorto" (i pazienti si inviano per ultimi) e va tenuto.
      const pid = row?.patientId as string | undefined
      if (row && row.status === 'resolved' && pid && !(await db.patients.get(pid)) && (await db.graves.get(['patients', pid]))) {
        if (local) await db.conflicts.delete(r.id)
        await db.outbox.put({ tbl: 'conflicts', id: r.id, at: nextStamp(r.updatedAt), ...lineage() })
        return !!local
      }
      if (r.deleted && local?.status === 'open' && local.tbl === 'patients' && !(await db.patients.get(local.recordId as string)) && (await hasPatientData(local.recordId as string))) {
        if (!last) {
          await db.syncMeta.put({ ...meta, contested: [...(meta.contested ?? []).filter((x) => x.tbl !== r.tbl || x.id !== r.id), r], id: 'sync' } as SyncMetaRow)
          return false
        }
        const at = nextStamp(r.updatedAt)
        await db.conflicts.put({ ...local, updatedAt: at } as never)
        await db.outbox.put({ tbl: 'conflicts', id: r.id, at })
        conflictsQueued = true
        return true
      }
      if (r.deleted) {
        if (pending) await db.outbox.delete(['conflicts', r.id])
        if (local) await db.conflicts.delete(r.id)
        return !!local
      }
      let out = row!
      if (requeue && localAt && t(localAt) >= t(r.updatedAt)) {
        // Il risolto arrivato è meno recente dell'aperto che c'era: lo si rimanda più nuovo.
        const at = nextStamp(localAt)
        out = { ...out, updatedAt: at }
        await db.outbox.put({ tbl: 'conflicts', id: r.id, at })
      } else if (pending) await db.outbox.delete(['conflicts', r.id])
      await db.conflicts.put(out as never)
      return true
    })
  }

  /**
   * La copia degli appunti In poltrona di una visita (vedi domain/chair/copy.ts). Non sono ancora la nota clinica e
   * nessuno li ha approvati: due versioni parallele si UNISCONO, senza conflitti da scegliere, e una cancellazione
   * vale solo per gli appunti che chi ha cancellato conosceva. La seduta locale si aggiorna a fine ricezione
   * (chairLocal.reconcile), quando è arrivata anche la visita.
   */
  async function applyNotes(link: string, r: RemoteRecord): Promise<boolean | 'retry'> {
    const local0 = (await db.chairNotes.get(r.id)) as LocalRow | undefined
    const pending0 = await db.outbox.get(['chairNotes', r.id])
    const key = vault.key()
    let row: LocalRow | undefined
    let rLin: Lineage | undefined
    let merged: { row: LocalRow; ours: boolean } | undefined
    const open = async (x: LocalRow): Promise<NoteCopy> =>
      parseNoteCopy((await decryptJson<{ copy?: unknown }>(key, x.payload!, aad('chairNotes', r.id))).copy, r.id, x.patientId as string)
    if (r.deleted) {
      if (r.payload) rLin = await decryptJson<Lineage>(key, r.payload, aad('sync:chairNotes', r.id)).catch(() => undefined)
    } else {
      let theirs: NoteCopy
      try {
        row = await decryptJson<LocalRow>(key, r.payload, aad('sync:chairNotes', r.id))
        if (row.id !== r.id) throw new Error('id')
        theirs = await open(row)
      } catch {
        throw new DeferError('contenuto illeggibile')
      }
      rLin = trustedLineage(row)
      const mine = local0 && (await open(local0).catch(() => undefined))
      const lLin = local0 && trustedLineage(local0)
      const before = (x: Lineage | undefined, y: Lineage | undefined) => !!x?.ver && (x.ver === y?.ver || !!y?.anc?.includes(x.ver))
      if (mine && !before(lLin, rLin)) {
        const next = before(rLin, lLin) ? mine : joinCopies(mine, theirs)
        if (!sameCopy(next, theirs)) {
          const payload = sameCopy(next, mine) ? local0.payload! : await encryptJson(key, { copy: next }, aad('chairNotes', r.id))
          merged = { row: { ...local0, payload }, ours: before(rLin, lLin) }
        }
      }
    }
    return db.transaction('rw', [db.chairNotes, db.chairSessions, db.chairDrafts, db.outbox, db.syncMeta, db.graves], async () => {
      const meta = (await db.syncMeta.get('sync')) as SyncMeta | undefined
      if (!meta || linkOf(meta) !== link) throw new SyncAbortedError()
      const local = (await db.chairNotes.get(r.id)) as LocalRow | undefined
      const pending = await db.outbox.get(['chairNotes', r.id])
      if (!same(local, local0) || !samePending(pending, pending0)) return 'retry' as const
      const put = (x: LocalRow) => db.chairNotes.put(x as unknown as ChairNoteRow)
      /** Riscrive la copia locale più nuova di quella del cloud, che così la riceve. */
      const resend = async (x: LocalRow, lin: Lineage, known = false) => {
        const at = nextStamp([x.updatedAt, pending?.at, r.updatedAt].filter((v): v is string => !!v).sort().pop())
        await put({ ...x, updatedAt: at, verAt: at, ver: lin.ver, anc: lin.anc })
        await db.outbox.put({ tbl: 'chairNotes', id: r.id, at, ...(known ? { sent: SENT_UNKNOWN } : {}) })
        await db.graves.delete(['chairNotes', r.id])
        touched = true
      }
      const grave = local ? undefined : (pending ?? (await db.graves.get(['chairNotes', r.id])))

      if (r.deleted) {
        if (!local) {
          if (pending && t(pending.at) <= t(r.updatedAt)) await db.outbox.delete(['chairNotes', r.id])
          // Seduta rimasta senza copia (dopo "vince il cloud"): se chi ha cancellato la conosceva se ne va anche lei.
          const session = await db.chairSessions.get(r.id)
          if (session && rLin?.ver && notesKnown(session, undefined, (v) => !!rLin.anc?.includes(v))) {
            await deleteVisitChairIn(db, r.id)
            touched = true
          }
          if (rLin?.ver) await db.graves.put({ tbl: 'chairNotes', id: r.id, at: r.updatedAt, ver: rLin.ver, anc: rLin.anc ?? [] })
          return false
        }
        const lLin = trustedLineage(local)
        const session = await db.chairSessions.get(r.id)
        // Chi ha cancellato conosceva questi appunti? (La seduta può averne di non ancora copiati.)
        const known = !!lLin.ver && notesKnown(session, lLin.ver, (v) => !!rLin?.anc?.includes(v))
        if (rLin?.ver && !known) {
          await resend(local, lineage(lLin, [rLin.ver, ...(rLin.anc ?? [])]))
          return false
        }
        await db.chairNotes.delete(r.id)
        if (pending) await db.outbox.delete(['chairNotes', r.id])
        // Senza discendenza è la lapide di un ripristino "vince il backup": la seduta di qui resta (e rifà la copia).
        if (rLin?.ver) {
          await db.graves.put({ tbl: 'chairNotes', id: r.id, at: r.updatedAt, ver: rLin.ver, anc: rLin.anc ?? [] })
          await deleteVisitChairIn(db, r.id)
        }
        touched = true
        return true
      }

      const rVer = rLin?.ver
      if (!local && grave && rVer && (grave.ver === rVer || grave.anc?.includes(rVer))) return false // già cancellata qui, conoscendola
      if (merged) {
        if (merged.ours) {
          // Quella di qui è più nuova. Se il cloud ne ha una con un'ora uguale o più recente non la prenderebbe.
          if (t(local!.updatedAt) > t(r.updatedAt)) return false
          await resend(local!, trustedLineage(local!), true)
          return false
        }
        await resend(merged.row, lineage(trustedLineage(local!), [...(rVer ? [rVer] : []), ...(rLin?.anc ?? [])]))
        return true
      }
      if (local && sameJson(local, row) && !pending) return false
      if (pending && t(pending.at) > t(r.updatedAt)) {
        // La nostra voce in coda (più recente) può aver già sostituito questa nel cloud: la si rimanda.
        await resend(row!, trustedLineage(row!), true)
        return true
      }
      await put(row!)
      if (pending) await db.outbox.delete(['chairNotes', r.id])
      await db.graves.delete(['chairNotes', r.id])
      touched = true
      return true
    })
  }

  async function applyOnce(remote: SyncRemote, link: string, r: RemoteRecord): Promise<boolean | 'retry'> {
    const table = db.table(r.tbl)
    const local0 = (await table.get(r.id)) as LocalRow | undefined
    const pending0 = await db.outbox.get([r.tbl, r.id])
    const wins = remoteWins(r, local0, pending0)
    // Fuori dai try: se l'app si blocca a metà giro è un errore vero, non un record illeggibile.
    const key = vault.key()

    let row: LocalRow | undefined
    let rLin: (Lineage & { children?: string[]; unsent?: string }) | undefined
    if (!r.deleted) {
      try {
        row = await decryptJson<LocalRow>(key, r.payload, aad(`sync:${r.tbl}`, r.id))
      } catch {
        if (!wins) return false // versione vecchia e illeggibile: perde comunque
        throw new DeferError('contenuto illeggibile')
      }
      if (!row || row.id !== r.id) {
        if (!wins) return false
        throw new DeferError('record del cloud non coerente')
      }
      rLin = trustedLineage(row)
    } else if (r.payload) {
      rLin = await decryptJson<Lineage & { children?: string[]; unsent?: string }>(key, r.payload, aad(`sync:${r.tbl}`, r.id)).catch(() => undefined)
    }
    const grave0 = local0 || pending0 ? undefined : await db.graves.get([r.tbl, r.id])
    const lLin: Lineage | undefined = local0
      ? trustedLineage(local0)
      : pending0
        ? { ver: pending0.ver, anc: pending0.anc }
        : grave0

    if (wins && r.deleted && (r.tbl === 'patients' || r.tbl === 'visits') && local0) {
      const res = await resurrectIfNewData(link, r, local0, pending0, rLin)
      if (res !== 'no') return res
    }

    if (!wins) {
      // Vince la versione locale. Quella remota va conservata se era parallela.
      // (Una versione remota senza discendenza che perde non si può riconoscere: vedi docs.)
      if (noConflicts(r.tbl) || !rLin?.ver || !parallel(rLin, lLin) || (r.deleted && !local0)) return false
      // Foto/documento: il file della versione remota è nel suo percorso immutabile (P3).
      let file: { image: Uint8Array; thumb: Uint8Array } | undefined
      if (row && BLOB_TABLES.includes(r.tbl)) {
        const rKey = await innerFileKey(r.tbl, row).catch(() => undefined)
        if (rKey && rKey !== (await fileKeyOf(r.tbl, r.id, local0))) {
          const got = await fetchVersion(remote, r.tbl, r.id, rKey)
          if (typeof got === 'object') file = got
        }
      }
      const conflict = await buildConflict(r.tbl, r.id, {
        kind: r.deleted ? 'deleted-elsewhere' : 'edit',
        lostAt: r.updatedAt,
        lostVer: rLin.ver,
        winnerVer: lLin?.ver,
        lostRow: r.deleted ? undefined : row,
        file,
      })
      return db.transaction('rw', table, db.outbox, db.syncMeta, db.conflicts, async () => {
        const meta = (await db.syncMeta.get('sync')) as SyncMeta | undefined
        if (!meta || linkOf(meta) !== link) throw new SyncAbortedError()
        if (!same((await table.get(r.id)) as LocalRow | undefined, local0) || !samePending(await db.outbox.get([r.tbl, r.id]), pending0)) return 'retry' as const
        await putConflict(conflict)
        return false
      })
    }

    let reusedFrom: LocalRow | undefined
    if (row) {
      if (local0 && sameJson(withoutBlobs(local0), row)) {
        // Stesso contenuto (di solito l'eco di un nostro invio): niente da fare.
        return false
      }
      if (BLOB_TABLES.includes(r.tbl)) {
        const b = await blobsFor(remote, r.tbl, row, local0)
        row.image = b.image
        row.thumb = b.thumb
        // File cambiato: la versione che c'era qui diventa da togliere dal cloud.
        if (local0 && !b.reused) pruneLater.add(`${r.tbl}:${r.id}`)
        if (b.reused) reusedFrom = local0
      }
    }

    // Vince la versione remota. Quella locale va conservata se era parallela.
    let conflict: LocalRow | undefined
    if (!noConflicts(r.tbl) && parallel(lLin, rLin, !!pending0) && (local0 || !r.deleted)) {
      conflict = await buildConflict(r.tbl, r.id, {
        kind: local0 ? 'edit' : 'deleted-here',
        lostAt: local0?.updatedAt ?? pending0?.at ?? grave0!.at,
        lostVer: lLin?.ver,
        winnerVer: rLin?.ver,
        lostRow: local0,
        file: await lostFile(r.tbl, r.id, local0, row),
      })
    }

    return db.transaction('rw', [table, db.outbox, db.syncMeta, db.conflicts, db.graves, db.recovery, db.recoveryRows], async () => {
      const meta = (await db.syncMeta.get('sync')) as SyncMeta | undefined
      if (!meta || linkOf(meta) !== link) throw new SyncAbortedError()
      const local = (await table.get(r.id)) as LocalRow | undefined
      const pending = await db.outbox.get([r.tbl, r.id])
      // Confronto per valore: ogni lettura da IndexedDB è una copia nuova (mai lo stesso oggetto).
      if (!same(local, local0) || !samePending(pending, pending0)) return 'retry' as const
      if (reusedFrom && !same(local, reusedFrom)) return 'retry' as const
      if (conflict) await putConflict(conflict)
      // Lo stato locale ora è quello del cloud: si ricorda la sua cancellazione, o nessuna.
      if (r.deleted && rLin?.ver) await db.graves.put({ tbl: r.tbl, id: r.id, at: r.updatedAt, ver: rLin.ver, anc: rLin.anc ?? [] })
      else await db.graves.delete([r.tbl, r.id])
      if (r.deleted) {
        if (pending) await db.outbox.delete([r.tbl, r.id])
        // Paziente cancellato dall'utente altrove (e non risorto qui): sparisce anche dalle istantanee
        // locali, così un annullamento di ripristino non lo riporta su tutti i telefoni (GDPR).
        // Solo le cancellazioni fatte con "Elimina paziente" portano l'elenco dei figli (P2): le
        // lapidi di un ripristino "vince il backup" no, e quelle si devono poter annullare.
        // Senza la scheda qui (appena riscaricato tutto dal cloud) si aspetta la fine della ricezione: se arriva un
        // dato che chi ha cancellato non conosceva, l'istantanea può avere l'unica copia della scheda.
        if (r.tbl === 'patients' && Array.isArray(rLin?.children)) {
          if (local || !(await inSnapshots(r.id))) await store.purgePatientFromSnapshots(r.id)
          else await db.syncMeta.put({ ...meta, contested: [...(meta.contested ?? []).filter((x) => x.tbl !== r.tbl || x.id !== r.id), r], id: 'sync' } as SyncMetaRow)
        }
        // Visita cancellata su un altro telefono: la seduta In poltrona locale si cancella a fine giro (vedi
        // purgeChairOfDeletedVisits), quando si sa se la cancellazione è contestata (P2).
        if (r.tbl === 'visits') chairVisitGone.add(r.id)
        if (!local) return false
        await table.delete(r.id)
        touched = true
        return true
      }
      await table.put(row!)
      if (pending) await db.outbox.delete([r.tbl, r.id])
      touched = true
      return true
    })
  }

  /**
   * P2. Arriva la cancellazione di un paziente, ma su questo telefono ci sono dati suoi
   * che chi l'ha cancellato non conosceva (nuovi, o modificati dopo): il paziente NON si
   * cancella. Torna con una versione che discende dalla cancellazione (niente cicli) e un
   * conflitto "cancellato altrove" chiede all'utente di confermare la cancellazione.
   * La versione è deterministica: più telefoni che fanno la stessa cosa producono la
   * stessa versione, senza conflitti doppi. Lapidi senza elenco (app vecchie, ripristino
   * da backup): nessuna resurrezione, si cancella come prima.
   *
   * Lo stesso vale per una visita con appunti In poltrona non approvati che chi l'ha cancellata non conosceva.
   */
  async function resurrectIfNewData(
    link: string,
    r: RemoteRecord,
    local0: LocalRow,
    pending0: OutboxEntry | undefined,
    rLin: (Lineage & { children?: string[]; unsent?: string }) | undefined,
    /** La scheda viene da un'istantanea: tra i dati di adesso non c'è. */
    fromSnapshot = false,
  ): Promise<boolean | 'retry' | 'no'> {
    if (!rLin?.ver || !Array.isArray(rLin.children)) return 'no'
    // Per ogni dato conosciuto: la versione cancellata e le sue precedenti più recenti.
    const known = new Map<string, string[]>()
    for (const c of rLin.children) {
      const [tbl, id, vers] = c.split(':')
      known.set(`${tbl}:${id}`, (vers ?? '').split('|'))
    }
    const unseen: string[] = []
    // Appunti In poltrona, anche scritti proprio adesso e non ancora nella loro copia. L'app di prima non li conosceva
    // e non li elenca: la sua cancellazione vale anche per loro.
    if (r.tbl === 'visits' || rLin.children.includes(KNOWS_NOTES)) {
      const sessions = new Map((await db.chairSessions.where(r.tbl === 'visits' ? 'id' : 'patientId').equals(r.id).toArray()).map((s) => [s.id, s]))
      const copies = r.tbl === 'visits' ? [await db.chairNotes.get(r.id)] : await db.chairNotes.where('[patientId+date]').between([r.id, Dexie.minKey], [r.id, Dexie.maxKey], true, true).toArray()
      const vers = new Map(copies.filter((c) => !!c).map((c) => [c.id, trustedLineage(c).ver]))
      for (const id of new Set([...sessions.keys(), ...vers.keys()]))
        if (!notesKnown(sessions.get(id), vers.get(id), (v) => !!known.get(`chairNotes:${id}`)?.includes(v))) unseen.push(`chairNotes:${id}`)
    }
    for (const tbl of r.tbl === 'patients' ? PATIENT_CHILD_TABLES.filter((x) => x !== 'chairNotes') : []) {
      const rows = (await db.table(tbl).where('[patientId+date]').between([r.id, Dexie.minKey], [r.id, Dexie.maxKey], true, true).toArray()) as LocalRow[]
      for (const row of rows) {
        const k = `${tbl}:${row.id}`
        if (!known.get(k)?.includes(trustedLineage(row).ver ?? '')) unseen.push(k)
      }
    }
    // Modifiche parallele di dati conosciuti, perse contro la loro cancellazione (arrivata
    // prima): sono conflitti aperti qui, anche loro dati nuovi.
    // Quelli che chi ha cancellato conosceva (e ha cancellato) non sono dati nuovi.
    if (r.tbl === 'patients') for (const c of (await db.conflicts.filter((x) => x.patientId === r.id && x.status === 'open' && x.tbl !== 'patients').toArray()) as LocalRow[]) {
      if (!known.has(`conflicts:${c.id}`)) unseen.push(`conflicts:${c.id}`)
    }
    if (!unseen.length) return 'no'
    const base = trustedLineage(local0)
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`resurrect:${r.id}:${rLin.ver}:${base.ver ?? local0.updatedAt}`)))
    const ver = btoa(String.fromCharCode(...h.slice(0, 9))).replace(/\+/g, '-').replace(/\//g, '_')
    const anc = [...new Set([rLin.ver, ...(base.ver ? [base.ver] : []), ...(base.anc ?? []), ...(rLin.anc ?? [])])].slice(0, 128)
    // Subito dopo la cancellazione, uguale su ogni telefono (niente "adesso").
    const at = new Date(t(r.updatedAt) + 1).toISOString()
    const conflict = await buildConflict(r.tbl, r.id, { kind: 'deleted-elsewhere', lostAt: r.updatedAt, lostVer: rLin.ver, winnerVer: ver, ...(rLin.unsent && rLin.unsent !== base.ver && !base.anc?.includes(rLin.unsent) ? { unsentEdit: true } : {}) })
    return db.transaction('rw', [db.patients, db.outbox, db.syncMeta, db.conflicts, db.graves, ...PATIENT_CHILD_TABLES.map((x) => db.table(x))], async () => {
      const meta = (await db.syncMeta.get('sync')) as SyncMeta | undefined
      if (!meta || linkOf(meta) !== link) throw new SyncAbortedError()
      if (!same((await db.table(r.tbl).get(r.id)) as LocalRow | undefined, fromSnapshot ? undefined : local0) || !samePending(await db.outbox.get([r.tbl, r.id]), pending0)) return 'retry' as const
      await db.table(r.tbl).put({ ...local0, updatedAt: at, ver, anc, verAt: at, ...(base.ver ? { rez: base.ver } : {}) } as never)
      // `sent`: questa versione può esistere anche altrove (stessa su ogni telefono).
      await db.outbox.put({ tbl: r.tbl, id: r.id, at, sent: ver })
      await db.graves.delete([r.tbl, r.id])
      await putConflict(conflict)
      touched = true
      return true
    })
  }

  /** C'è la scheda di questo paziente in un'istantanea? Dentro una transazione con recovery e recoveryRows. */
  async function inSnapshots(id: string): Promise<boolean> {
    for (const h of await db.recovery.toArray())
      if (await db.recoveryRows.where('[snap+tbl]').equals([h.id, 'patients']).filter((x) => (x.row as LocalRow).id === id).count()) return true
    return false
  }

  /**
   * Prima di dimenticare le eliminazioni ancora da decidere (scollegamento, altro ripristino): quei pazienti
   * spariscono dalle istantanee, altrimenti un annullamento li riporterebbe ovunque (GDPR). Dentro una
   * transazione con recovery e recoveryRows.
   */
  async function purgeContested(meta: SyncMeta | undefined) {
    for (const r of meta?.contested ?? []) if (r.tbl === 'patients') await store.purgePatientFromSnapshots(r.id)
  }

  /** La copia più recente della scheda nelle istantanee di questa agenda (non quelle di un'altra, con un'altra chiave). */
  async function cardFromSnapshots(id: string): Promise<LocalRow | undefined> {
    const rows: LocalRow[] = []
    for (const h of await db.recovery.toArray())
      for (const x of await db.recoveryRows.where('[snap+tbl]').equals([h.id, 'patients']).filter((y) => (y.row as LocalRow).id === id).toArray()) rows.push(x.row as LocalRow)
    for (const row of rows.sort((a, b) => t(b.updatedAt!) - t(a.updatedAt!))) {
      const readable = await decryptJson(vault.key(), row.payload!, aad('patients', id)).then(() => true, () => false)
      if (readable) return row
    }
    return undefined
  }

  /**
   * Eliminazione di un paziente arrivata quando qui la scheda non c'era: di solito dopo "vince il cloud", che
   * riscarica tutto. Se c'è un dato che chi ha eliminato non conosceva, vale la regola P2 come se il ripristino
   * non ci fosse stato: la scheda torna, dall'istantanea, e si chiede di confermare. Altrimenti sparisce anche
   * dalle istantanee (GDPR).
   */
  async function settleDeletedPatient(link: string, r: RemoteRecord): Promise<boolean | 'retry'> {
    // Intanto è tornata viva (o si sta già modificando qui): decide chi l'ha fatta tornare.
    if ((await db.patients.get(r.id)) || (await db.outbox.get(['patients', r.id]))) return false
    const rLin = await decryptJson<Lineage & { children?: string[]; unsent?: string }>(vault.key(), r.payload, aad('sync:patients', r.id)).catch(() => undefined)
    // Già aperta la domanda sulla scheda tolta, con la sua versione più recente: resta quella, non se ne fa un'altra.
    const asked = await db.conflicts.where('[tbl+recordId]').equals(['patients', r.id]).filter((x) => x.status === 'open').count()
    const card = asked ? undefined : await cardFromSnapshots(r.id)
    const res = card ? await resurrectIfNewData(link, r, card, undefined, rLin, true) : 'no'
    if (res !== 'no') return res
    return db.transaction('rw', [db.patients, db.syncMeta, db.recovery, db.recoveryRows], async () => {
      const meta = (await db.syncMeta.get('sync')) as SyncMeta | undefined
      if (!meta || linkOf(meta) !== link) throw new SyncAbortedError()
      if (await db.patients.get(r.id)) return 'retry' as const
      await store.purgePatientFromSnapshots(r.id)
      return false
    })
  }

  function withoutBlobs(row: LocalRow): LocalRow {
    const { image: _i, thumb: _t, ...rest } = row
    return rest
  }

  /** Prova ad applicare un record; se per ora non si può, lo mette da parte. */
  async function tryApply(remote: SyncRemote, link: string, r: RemoteRecord, deferred: Map<string, DeferredRecord>): Promise<boolean> {
    const key = `${r.tbl}:${r.id}`
    const held = deferred.get(key)
    if (held && held.rev > r.rev) return false
    try {
      const changed = await apply(remote, link, r)
      deferred.delete(key)
      return changed
    } catch (e) {
      if (!(e instanceof DeferError)) throw e
      const { tbl, id, updatedAt, deleted, payload, rev } = r
      deferred.set(key, { tbl, id, updatedAt, deleted, payload, rev, reason: e.message })
      return false
    }
  }

  async function removeOrphanBlobs(remote: SyncRemote, link: string, paths: string[]) {
    if (!paths.length) return
    try {
      await remote.removeBlobs(paths)
      await patchMeta(link, { orphanBlobs: [] })
    } catch (e) {
      if (e instanceof SyncAbortedError) throw e
      // Restano file cifrati in più nel cloud: si riprova al prossimo giro.
      await patchMeta(link, { orphanBlobs: paths })
    }
  }

  async function pull(remote: SyncRemote, meta: SyncMeta): Promise<{ changed: number; deferred: number }> {
    const uid = meta.userId
    const link = linkOf(meta)
    let cursor = meta.cursor ?? 0
    let skipped = meta.skipped
    // L'app si è aggiornata e ora conosce tabelle saltate prima: si riscarica da lì.
    if (skipped && skipped.tables.some((tb) => SYNC_TABLES.includes(tb))) {
      cursor = Math.min(cursor, skipped.fromRev - 1)
      skipped = undefined
      await patchMeta(link, { cursor, skipped })
    }
    const deferred = new Map<string, DeferredRecord>((meta.deferred ?? []).map((d) => [`${d.tbl}:${d.id}`, d]))
    let changed = 0
    // Prima i record rimasti in attesa dal giro precedente.
    for (const d of [...deferred.values()]) {
      if (await tryApply(remote, link, d, deferred)) changed++
    }
    const orphans = new Set(meta.orphanBlobs ?? [])
    for (;;) {
      const recs = await remote.pull(cursor, PULL_BATCH)
      for (const r of recs) {
        cursor = Math.max(cursor, r.rev)
        if (!SYNC_TABLES.includes(r.tbl)) {
          const tables = new Set(skipped?.tables ?? [])
          tables.add(r.tbl)
          skipped = { tables: [...tables], fromRev: Math.min(skipped?.fromRev ?? r.rev, r.rev) }
          continue
        }
        if (await tryApply(remote, link, r, deferred)) changed++
        if (BLOB_TABLES.includes(r.tbl)) {
          // File vecchi o di un record cancellato: si tolgono più avanti, con attesa (pruneBlobs).
          // Solo se il file è cambiato rispetto a quello che c'era qui (vedi applyOnce) o cancellato.
          if (r.deleted) pruneLater.add(`${r.tbl}:${r.id}`)
          // Rimozioni immediate rimaste da una versione precedente dell'app: un record vivo
          // (es. foto "risorta") ha di nuovo bisogno dei suoi file.
          if (!r.deleted) for (const pth of [blobPath(uid, r.id, 'image'), blobPath(uid, r.id, 'thumb')]) orphans.delete(pth)
        }
      }
      await patchMeta(link, { cursor, skipped, deferred: [...deferred.values()], orphanBlobs: [...orphans] })
      await savePruneLater(link)
      if (recs.length < PULL_BATCH) break
    }
    changed += await decideContested(remote, link)
    await removeOrphanBlobs(remote, link, [...orphans])
    await pruneBlobs(remote, link)
    await healBlobs(remote, link)
    return { changed, deferred: deferred.size }
  }

  /** Un solo giro alla volta anche tra più schede dello stesso telefono (dove il browser lo permette). */
  function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    type Locks = { request(name: string, cb: () => Promise<T>): Promise<T> }
    const nav = (globalThis as { navigator?: { locks?: Locks } }).navigator
    return nav?.locks?.request ? nav.locks.request(`${db.name}-sync`, fn) : fn()
  }

  /** Una sincronizzazione completa. Chiamate sovrapposte condividono la stessa. */
  function sync(remote: SyncRemote): Promise<SyncResult> {
    if (!running) {
      running = exclusive(async () => {
        vault.key()
        let meta = await getMeta()
        if (!meta) throw new Error('Sincronizzazione non attiva.')
        if (!meta.linkId) {
          // Installazioni di prima: si assegna la generazione del collegamento una volta.
          await db.transaction('rw', db.syncMeta, async () => {
            const cur = (await db.syncMeta.get('sync')) as SyncMeta | undefined
            if (cur && !cur.linkId) await db.syncMeta.put({ ...cur, linkId: newId(), id: 'sync' } as SyncMetaRow)
          })
          meta = (await getMeta())!
        }
        if (meta.userId !== remote.userId()) throw new Error('Account diverso da quello collegato.')
        if (meta.restorePending) throw new RestorePendingError()
        touched = false
        conflictsQueued = false
        try {
          await checkProtocol(remote)
          const run: Run = { link: linkOf(meta), key: vault.key() }
          // Appunti In poltrona scritti prima di avere una copia, o la cui copia non era riuscita.
          await reconcileNotes()
          await syncVault(remote, meta, run)
          let pushed = await push(remote, run)
          const fresh = await getMeta()
          if (!fresh || linkOf(fresh) !== linkOf(meta)) throw new SyncAbortedError()
          const { changed, deferred } = await pull(remote, fresh)
          await purgeChairOfDeletedVisits()
          await reconcileNotes()
          // Conflitti rilevati durante la ricezione (e appunti uniti): inviati subito, così gli altri
          // dispositivi li vedono al loro prossimo giro (non a quello dopo).
          if (conflictsQueued || (await notesQueued())) pushed += await push(remote, run)
          await pruneGraves()
          await patchMeta(linkOf(meta), { lastSyncAt: new Date().toISOString() })
          const done = await getMeta()
          const filesNotResent = done?.healFailed?.length ?? 0
          const rejected = done?.rejected?.length ?? 0
          return { pushed, pulled: changed, deferred, ...(filesNotResent ? { filesNotResent } : {}), ...(rejected ? { rejected } : {}) }
        } finally {
          await purgeChairOfDeletedVisits().catch(() => undefined)
          // Anche un giro interrotto può aver già applicato qualcosa.
          if (touched) store.notifyChanged()
        }
      }).finally(() => {
        running = null
      })
    }
    return running
  }

  async function pendingCount(): Promise<number> {
    return db.outbox.count()
  }

  /**
   * Quante modifiche in coda possono partire adesso: senza quelle che il cloud rifiuta così
   * come sono (tabella non ancora nota, record troppo grande). Per decidere se fare subito un altro giro.
   */
  async function sendableCount(): Promise<number> {
    const meta = await getMeta()
    const waiting = meta?.waitingTables ?? []
    const queued = new Set(((await db.outbox.toArray()).filter((e) => !waiting.includes(e.tbl))).map((e) => `${e.tbl}:${e.id}`))
    // Rifiutato solo finché è ancora la stessa versione: sostituito con uno più piccolo può partire.
    for (const r of meta?.rejected ?? []) {
      const row = (await db.table(r.tbl).get(r.id)) as LocalRow | undefined
      if (row && row.ver === r.ver) queued.delete(`${r.tbl}:${r.id}`)
    }
    return queued.size
  }

  return { link, adoptRemoteVault, resolveRestore, unlink, sync, getMeta, pendingCount, sendableCount }
}

export type SyncEngine = ReturnType<typeof createSyncEngine>
