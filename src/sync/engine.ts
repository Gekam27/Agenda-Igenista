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
import type { AgendaStore, OutboxEntry, SyncMetaRow } from '../data/dexieStore'
import { BLOB_TABLES, SYNC_TABLES } from '../data/dexieStore'
import { aad, decryptJson, encryptJson } from '../data/crypto/crypto'
import { validateKdf, type VaultRecord } from '../data/crypto/vault'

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
  /**
   * Tabelle che il cloud non accetta ancora (manca una migrazione SQL):
   * le loro modifiche restano in coda sul telefono, il resto si sincronizza.
   */
  waitingTables?: string[]
}

/** Il database del cloud non conosce ancora questa tabella (migrazione SQL da eseguire). */
const isUnknownTable = (e: unknown) => /records_tbl_check/i.test(e instanceof Error ? e.message : String(e))

export class RestorePendingError extends Error {
  constructor() {
    super('Hai ripristinato un backup: scegli se sostituire anche i dati nel cloud o riscaricarli dal cloud.')
    this.name = 'RestorePendingError'
  }
}

/** L'account esiste ma nessun dispositivo ha ancora caricato la sua agenda. */
export class NoCloudDataError extends Error {
  constructor() {
    super("Nel cloud non c'è ancora nessuna agenda: attiva prima la sincronizzazione sul dispositivo che ha i dati.")
    this.name = 'NoCloudDataError'
  }
}

export type LinkResult = 'uploaded' | 'joined' | 'other-vault'

export interface SyncResult {
  pushed: number
  pulled: number
}

const PUSH_BATCH = 100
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

export interface SyncEngineOptions {
  /** Solo test: accetta i parametri Argon2id leggeri. */
  allowTestKdf?: boolean
}

export function createSyncEngine(store: AgendaStore, opts: SyncEngineOptions = {}) {
  const { db, vault } = store
  let running: Promise<SyncResult> | null = null

  async function getMeta(): Promise<SyncMeta | undefined> {
    return (await db.syncMeta.get('sync')) as SyncMeta | undefined
  }
  async function setMeta(patch: Partial<SyncMeta>) {
    const cur = await getMeta()
    await db.syncMeta.put({ ...(cur ?? {}), ...patch, id: 'sync' } as SyncMetaRow)
  }

  async function dekCheck(): Promise<string> {
    return encryptJson(vault.key(), CHECK_VALUE, CHECK_AAD)
  }
  async function sameDek(check: string): Promise<boolean> {
    try {
      return (await decryptJson<string>(vault.key(), check, CHECK_AAD)) === CHECK_VALUE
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
    const rv = await remote.getVault()
    if (rv && !(await sameDek(rv.dekCheck))) return 'other-vault'
    if (!rv) {
      const updatedAt = new Date().toISOString()
      await remote.putVault({ record: shareable(await vault.record()), dekCheck: await dekCheck(), updatedAt })
      await setMeta({ userId: remote.userId(), email, cursor: 0, vaultUpdatedAt: updatedAt })
    } else {
      await setMeta({ userId: remote.userId(), email, cursor: 0, vaultUpdatedAt: rv.updatedAt })
    }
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
    const rv = await remote.getVault()
    if (!rv) throw new NoCloudDataError()
    validateKdf(rv.record?.kdf, !!opts.allowTestKdf)
    if (rv.record.id !== 'vault' || typeof rv.record.dekByPassphrase !== 'string') {
      throw new Error('Dati del cloud non validi.')
    }
    await store.backup.wipe()
    await db.transaction('rw', db.vault, db.syncMeta, async () => {
      await db.vault.put(shareable(rv.record))
      await db.syncMeta.put({ id: 'sync', userId: remote.userId(), email, cursor: 0, vaultUpdatedAt: rv.updatedAt })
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
    const meta = await getMeta()
    if (!meta?.restorePending) throw new Error('Nessun ripristino in attesa.')
    if (meta.userId !== remote.userId()) throw new Error('Account diverso da quello collegato.')
    const rv = await remote.getVault()
    const same = !rv || (await sameDek(rv.dekCheck))

    if (choice === 'cloud') {
      if (!same) {
        // Il backup è di un'altra agenda: si riparte dalla cassaforte del cloud.
        await adoptRemoteVault(remote, meta.email)
        return 'locked'
      }
      await db.transaction('rw', [...SYNC_TABLES.map((tb) => db.table(tb)), db.outbox, db.syncMeta], async () => {
        await Promise.all([...SYNC_TABLES.map((tb) => db.table(tb).clear()), db.outbox.clear()])
        // vaultUpdatedAt vuoto: la cassaforte del cloud (frase segreta attuale) torna qui.
        await db.syncMeta.put({ ...meta, cursor: 0, vaultUpdatedAt: '', restorePending: false } as SyncMetaRow)
      })
      store.notifyChanged()
      return sync(remote)
    }

    if (!same) {
      throw new Error(
        "Questo backup è di un'altra agenda rispetto a quella nel cloud. Scollega la sincronizzazione e ricollegala per caricarlo.",
      )
    }
    // Ciò che è vivo nel cloud adesso.
    const alive = new Map<string, RemoteRecord>()
    let cursor = 0
    for (;;) {
      const recs = await remote.pull(cursor, PULL_BATCH)
      for (const r of recs) {
        const key = `${r.tbl}:${r.id}`
        if (r.deleted) alive.delete(key)
        else alive.set(key, r)
        cursor = Math.max(cursor, r.rev)
      }
      if (recs.length < PULL_BATCH) break
    }
    const now = new Date().toISOString()
    await db.transaction('rw', [...SYNC_TABLES.map((tb) => db.table(tb)), db.outbox, db.syncMeta], async () => {
      for (const tb of SYNC_TABLES) {
        await db.table(tb).toCollection().modify({ updatedAt: now })
        const keys = (await db.table(tb).toCollection().primaryKeys()) as string[]
        await db.outbox.bulkPut(keys.map((id) => ({ tbl: tb, id, at: now })))
        for (const k of keys) alive.delete(`${tb}:${k}`)
      }
      // Lapidi per ciò che il backup non contiene.
      await db.outbox.bulkPut([...alive.values()].map((r) => ({ tbl: r.tbl, id: r.id, at: now })))
      await db.outbox.put({ tbl: 'vault', id: 'vault', at: now })
      await db.syncMeta.put({ ...meta, cursor, restorePending: false } as SyncMetaRow)
    })
    store.notifyChanged()
    return sync(remote)
  }

  async function unlink(): Promise<void> {
    await db.syncMeta.clear()
    store.notifyChanged()
  }

  // ---------------- Cassaforte ----------------
  async function syncVault(remote: SyncRemote, meta: SyncMeta) {
    const pending = await db.outbox.get(['vault', 'vault'])
    const rv = await remote.getVault()
    if (rv && !(await sameDek(rv.dekCheck))) {
      throw new Error("L'account contiene un'altra agenda: ricollega la sincronizzazione.")
    }
    const remoteNewer = rv && t(rv.updatedAt) > t(meta.vaultUpdatedAt) && (!pending || t(rv.updatedAt) > t(pending.at))
    if (remoteNewer && rv) {
      // Frase segreta o chiave di recupero cambiate su un altro telefono.
      validateKdf(rv.record?.kdf, !!opts.allowTestKdf)
      const local = await db.vault.get('vault')
      const next = shareable(rv.record)
      await db.vault.put(local?.passkeys ? { ...next, passkeys: local.passkeys } : next)
      await db.outbox.delete(['vault', 'vault'])
      await setMeta({ vaultUpdatedAt: rv.updatedAt })
    } else if (pending) {
      await remote.putVault({ record: shareable(await vault.record()), dekCheck: await dekCheck(), updatedAt: pending.at })
      await removeIfUnchanged(pending)
      await setMeta({ vaultUpdatedAt: pending.at })
    }
  }

  // ---------------- Invio ----------------
  async function removeIfUnchanged(e: OutboxEntry) {
    await db.transaction('rw', db.outbox, async () => {
      const cur = await db.outbox.get([e.tbl, e.id])
      if (cur && cur.at === e.at) await db.outbox.delete([e.tbl, e.id])
    })
  }

  async function push(remote: SyncRemote): Promise<number> {
    const uid = remote.userId()
    const all = (await db.outbox.toArray()).filter((e) => SYNC_TABLES.includes(e.tbl))
    // Un gruppo per tabella: se il cloud rifiuta una tabella nuova, le altre passano lo stesso.
    const groups = new Map<string, OutboxEntry[]>()
    for (const e of all) groups.set(e.tbl, [...(groups.get(e.tbl) ?? []), e])
    const waiting: string[] = []
    let n = 0
    for (const [tbl, entries] of groups) {
      try {
        n += await pushEntries(remote, uid, entries)
      } catch (err) {
        if (!isUnknownTable(err)) throw err
        waiting.push(tbl)
      }
    }
    const before = (await getMeta())?.waitingTables ?? []
    if (waiting.join() !== before.join()) await setMeta({ waitingTables: waiting })
    return n
  }

  async function pushEntries(remote: SyncRemote, uid: string, entries: OutboxEntry[]): Promise<number> {
    let n = 0
    for (let i = 0; i < entries.length; i += PUSH_BATCH) {
      const batch = entries.slice(i, i + PUSH_BATCH)
      const out: Omit<RemoteRecord, 'rev'>[] = []
      for (const e of batch) {
        const row = (await db.table(e.tbl).get(e.id)) as Record<string, unknown> | undefined
        if (!row) {
          if (BLOB_TABLES.includes(e.tbl)) await remote.removeBlobs([blobPath(uid, e.id, 'image'), blobPath(uid, e.id, 'thumb')])
          out.push({ tbl: e.tbl, id: e.id, updatedAt: e.at, deleted: true, payload: '' })
          continue
        }
        const { image, thumb, ...rest } = row
        if (BLOB_TABLES.includes(e.tbl)) {
          await remote.putBlob(blobPath(uid, e.id, 'image'), image as Uint8Array<ArrayBuffer>)
          await remote.putBlob(blobPath(uid, e.id, 'thumb'), thumb as Uint8Array<ArrayBuffer>)
        }
        out.push({
          tbl: e.tbl,
          id: e.id,
          updatedAt: (row.updatedAt as string) || e.at,
          deleted: false,
          payload: await encryptJson(vault.key(), BLOB_TABLES.includes(e.tbl) ? rest : row, aad(`sync:${e.tbl}`, e.id)),
        })
      }
      await remote.push(out)
      for (const e of batch) await removeIfUnchanged(e)
      n += out.length
    }
    return n
  }

  // ---------------- Download ----------------
  async function apply(remote: SyncRemote, r: RemoteRecord): Promise<boolean> {
    if (!SYNC_TABLES.includes(r.tbl)) return false
    const table = db.table(r.tbl)
    const local = (await table.get(r.id)) as { updatedAt?: string } | undefined
    const pending = await db.outbox.get([r.tbl, r.id])
    const rt = t(r.updatedAt)
    if (local && t(local.updatedAt) >= rt) return false
    if (pending && t(pending.at) >= rt) return false

    if (r.deleted) {
      if (!local) {
        if (pending) await db.outbox.delete([r.tbl, r.id])
        return false
      }
      await db.transaction('rw', table, db.outbox, async () => {
        await table.delete(r.id)
        await db.outbox.delete([r.tbl, r.id])
      })
      return true
    }

    const row = await decryptJson<Record<string, unknown>>(vault.key(), r.payload, aad(`sync:${r.tbl}`, r.id))
    if (row.id !== r.id) throw new Error('Record del cloud non coerente.')
    if (BLOB_TABLES.includes(r.tbl)) {
      const lp = local as { image?: Uint8Array; thumb?: Uint8Array } | undefined
      const uid = remote.userId()
      const image = lp?.image ?? (await remote.getBlob(blobPath(uid, r.id, 'image')))
      const thumb = lp?.thumb ?? (await remote.getBlob(blobPath(uid, r.id, 'thumb')))
      if (!image || !thumb) throw new Error('File non ancora disponibile nel cloud, riprovo più tardi.')
      row.image = image
      row.thumb = thumb
    }
    await db.transaction('rw', table, db.outbox, async () => {
      await table.put(row)
      await db.outbox.delete([r.tbl, r.id])
    })
    return true
  }

  async function pull(remote: SyncRemote, meta: SyncMeta): Promise<number> {
    let cursor = meta.cursor ?? 0
    let changed = 0
    for (;;) {
      const recs = await remote.pull(cursor, PULL_BATCH)
      for (const r of recs) {
        if (await apply(remote, r)) changed++
        cursor = Math.max(cursor, r.rev)
      }
      await setMeta({ cursor })
      if (recs.length < PULL_BATCH) break
    }
    return changed
  }

  /** Una sincronizzazione completa. Chiamate sovrapposte condividono la stessa. */
  function sync(remote: SyncRemote): Promise<SyncResult> {
    if (!running) {
      running = (async () => {
        vault.key()
        const meta = await getMeta()
        if (!meta) throw new Error('Sincronizzazione non attiva.')
        if (meta.userId !== remote.userId()) throw new Error('Account diverso da quello collegato.')
        if (meta.restorePending) throw new RestorePendingError()
        await syncVault(remote, meta)
        const pushed = await push(remote)
        const pulled = await pull(remote, (await getMeta())!)
        await setMeta({ lastSyncAt: new Date().toISOString() })
        if (pulled) store.notifyChanged()
        return { pushed, pulled }
      })().finally(() => {
        running = null
      })
    }
    return running
  }

  async function pendingCount(): Promise<number> {
    return db.outbox.count()
  }

  return { link, adoptRemoteVault, resolveRestore, unlink, sync, getMeta, pendingCount }
}

export type SyncEngine = ReturnType<typeof createSyncEngine>
