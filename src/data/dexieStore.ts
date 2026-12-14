import Dexie, { type Table } from 'dexie'
import type { DataStore, Draft } from './store'
import {
  DEFAULT_SETTINGS,
  type Appointment,
  type BackupFile,
  type Consent,
  type AiNote,
  type ShareRecord,
  type Patient,
  type Photo,
  type Settings,
  type Studio,
  type TreatmentType,
  type Visit,
} from './types'
import { newId, normalize, nowIso } from './util'
import {
  aad,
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
  [plain: string]: unknown
}

interface PhotoRow extends Row {
  patientId: string
  date: string
  image: Uint8Array<ArrayBuffer>
  thumb: Uint8Array<ArrayBuffer>
}

type SettingsRow = Settings

/** Modifica locale ancora da inviare al cloud (una per record: l'ultima vince). */
export interface OutboxEntry {
  tbl: string
  id: string
  /** Quando è avvenuta (ISO): per una cancellazione è la data della lapide. */
  at: string
}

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
}
const ALWAYS_PLAIN = ['id', 'createdAt', 'updatedAt']
const ENCRYPTED_TABLES = Object.keys(PLAIN)
/** Tabelle che viaggiano verso il cloud (cifrate una seconda volta, per intero). */
export const SYNC_TABLES = ENCRYPTED_TABLES

const MIN = '0000-00-00'
const MAX = '9999-99-99'

function byDateTime(a: Appointment, b: Appointment) {
  return a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date)
}

export interface DexieStoreOptions {
  dbName?: string
  /** Parametri Argon2id più leggeri, solo per i test. */
  fastKdfForTests?: boolean
}

export type AgendaStore = DataStore & {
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
  const vault = new Vault(
    {
      load: () => db.vault.get('vault'),
      save: async (r) => {
        await db.transaction('rw', db.vault, db.outbox, async () => {
          await db.vault.put(r)
          await db.outbox.put({ tbl: 'vault', id: 'vault', at: nowIso() })
        })
      },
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
      saveDevice: async (d) => void (await db.table('vault').put({ id: 'device', ...d })),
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
  if (channel) channel.onmessage = emitLocal

  // ---- Cache in memoria delle tabelle piccole decifrate; si svuota al blocco ----
  const cache = new Map<string, Promise<unknown[]>>()
  vault.onChange(() => {
    cache.clear()
    listeners.forEach((l) => l())
  })

  // ---- Coda per il cloud: da chiamare dentro la transazione della scrittura ----
  function track(tbl: string, id: string, at = nowIso()) {
    return db.outbox.put({ tbl, id, at })
  }
  async function removeIn(table: 'appointments' | 'visits' | 'photos', id: string) {
    await db.transaction('rw', db[table], db.outbox, async () => {
      await db[table].delete(id)
      await track(table, id)
    })
    changed()
  }

  // ---- Codifica/decodifica righe ----
  async function encode<T extends { id: string }>(table: string, rec: T): Promise<Row> {
    const plainKeys = [...ALWAYS_PLAIN, ...PLAIN[table]]
    const row: Row = { id: rec.id, createdAt: '', updatedAt: '', payload: '' }
    const secret: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(rec)) {
      if (plainKeys.includes(k)) row[k] = v
      else secret[k] = v
    }
    row.payload = await encryptJson(vault.key(), secret, aad(table, rec.id))
    return row
  }

  async function decode<T>(table: string, row: Row): Promise<T> {
    const { payload, ...plain } = row
    const secret = await decryptJson<Record<string, unknown>>(vault.key(), payload, aad(table, row.id))
    const out: Record<string, unknown> = { ...secret, ...plain }
    if (table === 'photos') {
      delete out.image
      delete out.thumb
      delete out.fileKey
    }
    return out as T
  }

  async function decodeAll<T>(table: string, rows: Row[]): Promise<T[]> {
    return Promise.all(rows.map((r) => decode<T>(table, r)))
  }

  function stamp<T extends { id: string; createdAt: string; updatedAt: string }>(
    draft: Draft<T>,
    existing?: { createdAt: string },
  ): T {
    const now = nowIso()
    return { ...draft, id: draft.id ?? newId(), createdAt: existing?.createdAt ?? now, updatedAt: now } as T
  }

  async function saveIn<T extends { id: string; createdAt: string; updatedAt: string }>(
    table: 'studios' | 'treatmentTypes' | 'patients' | 'appointments' | 'visits' | 'shares' | 'consents' | 'aiNotes',
    draft: Draft<T>,
  ): Promise<T> {
    vault.key()
    const existing = draft.id ? await db[table].get(draft.id) : undefined
    const record = stamp<T>(draft, existing)
    // Le proprietà undefined non vanno nel payload.
    const clean = JSON.parse(JSON.stringify(record)) as T
    const row = await encode(table, clean)
    await db.transaction('rw', db[table], db.outbox, async () => {
      await db[table].put(row)
      await track(table, record.id, record.updatedAt)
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
  async function photoFileKey(row: PhotoRow): Promise<{ meta: Photo; key: CryptoKey }> {
    const { payload, ...plain } = row
    const secret = await decryptJson<Record<string, unknown>>(vault.key(), payload, aad('photos', row.id))
    const key = await importRawKey(fromB64Url(secret.fileKey as string))
    const meta = { ...secret, ...plain } as Record<string, unknown>
    delete meta.image
    delete meta.thumb
    delete meta.fileKey
    return { meta: meta as unknown as Photo, key }
  }

  async function readPhotoBytes(id: string, which: 'image' | 'thumb'): Promise<Blob | undefined> {
    const row = await db.photos.get(id)
    if (!row) return undefined
    const { meta, key } = await photoFileKey(row)
    const bytes = await decryptBytes(key, row[which], aad('photos', id, which))
    return new Blob([bytes], { type: which === 'thumb' ? 'image/jpeg' : meta.mime })
  }

  const store: AgendaStore = {
    db,
    vault,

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
        const tokens = normalize(query).split(' ').filter(Boolean)
        const list = await store.patients.list({ studioId: o?.studioId })
        const hits = list.filter((p) => {
          const hay = normalize(`${p.firstName} ${p.lastName} ${p.taxCode ?? ''} ${p.phone ?? ''} ${p.birthDate ?? ''}`)
          return tokens.every((t) => hay.includes(t))
        })
        return o?.limit ? hits.slice(0, o.limit) : hits
      },
      save: (d) => saveIn<Patient>('patients', d),
      async remove(id) {
        vault.key()
        const range = (t: Table<Row, string> | Table<PhotoRow, string>) =>
          t.where('[patientId+date]').between([id, MIN], [id, MAX], true, true)
        const tables = ['appointments', 'visits', 'photos', 'consents', 'shares', 'aiNotes'] as const
        await db.transaction('rw', [db.patients, ...tables.map((t) => db[t]), db.outbox], async () => {
          for (const t of tables) {
            // Ogni cancellazione va in coda, così sparisce anche dagli altri telefoni.
            for (const key of await range(db[t]).primaryKeys()) await track(t, key)
            await range(db[t]).delete()
          }
          await db.patients.delete(id)
          await track('patients', id)
        })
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
          .reverse()
          .toArray()
        return decodeAll<Visit>('visits', rows)
      },
      async lastBefore(patientId, date) {
        const row = await db.visits.where('[patientId+date]').between([patientId, MIN], [patientId, date], true, false).last()
        return row ? decode<Visit>('visits', row) : undefined
      },
      async byAppointment(appointmentId) {
        const row = await db.visits.where('appointmentId').equals(appointmentId).first()
        return row ? decode<Visit>('visits', row) : undefined
      },
      async range(from, to) {
        return decodeAll<Visit>('visits', await db.visits.where('date').between(from, to, true, true).toArray())
      },
      save: (d) => saveIn<Visit>('visits', d),
      remove: (id) => removeIn('visits', id),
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
        vault.key()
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
        const row = (await encode('photos', { ...clean, fileKey: toB64Url(rawKey) })) as PhotoRow
        rawKey.fill(0)
        row.image = await encryptBytes(fileKey, new Uint8Array(await input.image.arrayBuffer()), aad('photos', id, 'image'))
        row.thumb = await encryptBytes(fileKey, new Uint8Array(await input.thumb.arrayBuffer()), aad('photos', id, 'thumb'))
        await db.transaction('rw', db.photos, db.outbox, async () => {
          await db.photos.put(row)
          await track('photos', id, now)
        })
        changed()
        return meta
      },
      async update(photo) {
        const row = await db.photos.get(photo.id)
        if (!row) throw new Error('Foto non trovata')
        const secret = await decryptJson<Record<string, unknown>>(vault.key(), row.payload, aad('photos', row.id))
        const next = { ...photo, updatedAt: nowIso(), fileKey: secret.fileKey }
        const enc = await encode('photos', JSON.parse(JSON.stringify(next)) as typeof next)
        await db.transaction('rw', db.photos, db.outbox, async () => {
          await db.photos.put({ ...row, ...enc })
          await track('photos', row.id, next.updatedAt)
        })
        changed()
        const out: Record<string, unknown> = { ...next }
        delete out.fileKey
        return out as unknown as typeof photo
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
        const key = vault.key()
        const exportedAt = nowIso()
        const tables: Record<string, unknown[]> = {}
        for (const t of ENCRYPTED_TABLES) {
          const rows = (await db.table(t).toArray()) as Row[]
          tables[t] =
            t === 'photos'
              ? (rows as PhotoRow[]).map((r) => ({ ...r, image: toB64Url(r.image), thumb: toB64Url(r.thumb) }))
              : rows
        }
        tables.settings = await db.settings.toArray()
        const data = await encryptJson(key, tables, aad('backup', exportedAt))
        const file: BackupFile = {
          app: 'agenda-igienista',
          format: 'agenda-backup',
          version: 1,
          exportedAt,
          vault: await vault.record(),
          data,
        }
        const settings = await store.settings.get()
        await store.settings.save({ ...settings, lastBackupAt: exportedAt })
        return file
      },

      async importAll(file, secret) {
        if (file?.app !== 'agenda-igienista' || file.format !== 'agenda-backup' || file.version !== 1) {
          throw new Error('Il file non è un backup valido di Agenda Igienista.')
        }
        // Si apre il backup con una cassaforte temporanea in memoria.
        let rec = file.vault as VaultRecord
        validateKdf(rec?.kdf, !!opts.fastKdfForTests)
        const temp = new Vault(
          { load: async () => rec, save: async (r) => void (rec = r) },
          opts.fastKdfForTests ? { algo: 'argon2id', memorySize: 1024, iterations: 1, parallelism: 1 } : undefined,
        )
        if ('passphrase' in secret) await temp.unlock(secret.passphrase)
        else await temp.recover(secret.recoveryKey, secret.newPassphrase)
        const tables = await decryptJson<Record<string, Record<string, unknown>[]>>(
          temp.key(),
          file.data,
          aad('backup', file.exportedAt),
        )
        temp.lock()
        await db.transaction('rw', db.tables, async () => {
          // Lo stato della sincronizzazione resta: se era attiva, la sync si ferma
          // finché l'utente non sceglie se il backup sostituisce il cloud o no.
          const syncMeta = await db.syncMeta.get('sync')
          // Si tiene la scelta "chiedi la frase all'apertura", non la vecchia chiave.
          const device = (await db.table('vault').get('device')) as DeviceUnlock | undefined
          await Promise.all(db.tables.filter((t) => t.name !== 'syncMeta').map((t) => t.clear()))
          if (syncMeta) await db.syncMeta.put({ ...syncMeta, restorePending: true })
          for (const t of ENCRYPTED_TABLES) {
            const rows = tables[t] ?? []
            await db.table(t).bulkPut(
              t === 'photos'
                ? rows.map((r) => ({ ...r, image: fromB64Url(r.image as string), thumb: fromB64Url(r.thumb as string) }))
                : rows,
            )
          }
          if (tables.settings?.length) await db.settings.bulkPut(tables.settings as unknown as Settings[])
          // Le passkey sono legate al telefono: dopo un ripristino si riattivano da Impostazioni.
          const { passkeys: _passkeys, ...vaultRec } = rec
          await db.vault.put(vaultRec)
          if (device?.requireUnlock) await db.table('vault').put({ id: 'device', requireUnlock: true })
        })
        vault.lock()
        if ('passphrase' in secret) await vault.unlock(secret.passphrase)
        else await vault.unlock(secret.newPassphrase)
        changed()
      },

      async wipe() {
        await db.transaction('rw', db.tables, async () => {
          await Promise.all(db.tables.map((t) => t.clear()))
        })
        vault.lock()
        changed()
      },

      async isEmpty() {
        return (await db.studios.count()) === 0 && (await db.patients.count()) === 0
      },
    },

    notifyChanged: changed,

    async enqueueAll() {
      const at = nowIso()
      await db.transaction('rw', [...ENCRYPTED_TABLES.map((t) => db.table(t)), db.outbox], async () => {
        for (const t of ENCRYPTED_TABLES) {
          const keys = (await db.table(t).toCollection().primaryKeys()) as string[]
          await db.outbox.bulkPut(keys.map((id) => ({ tbl: t, id, at })))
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
