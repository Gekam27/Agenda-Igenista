/**
 * In poltrona v2, Fase 2 — persistenza reale delle sedute e delle bozze.
 *
 * Contratto: docs/in-poltrona/FASI2-3-CONTRATTO.md ("Fase 2" e "Fase 2 — come è stata implementata").
 *
 * - {@link LocalChairRepository}: `ChairRepository` della Fase 1 sopra l'archivio locale cifrato
 *   (`store.chairLocal`, Dexie v8). Ogni seduta letta passa da `normalizeSession`.
 * - {@link LocalChairDraftRepository}: `ChairDraftRepository` (drafts.ts) sopra lo stesso archivio.
 * - {@link openChairPersistence}: il punto d'ingresso per la UI. Lega manager e bozze alla cassaforte attuale
 *   (owner), pulisce le righe di altri owner / di pazienti cancellati altrove, e collega le cancellazioni fatte dallo
 *   store (paziente, visita, "Cancella tutto", ripristini) al manager, che scarta gli stati in sospeso.
 *   Riceve anche gli appunti arrivati da backup e altri dispositivi (docs/in-poltrona/BOZZE-PROTETTE.md).
 *
 * Gli errori dell'archivio diventano `ChairError`: spazio pieno → `spazio-insufficiente`; paziente o visita
 * cancellati, dati di un'altra agenda → `seduta-inesistente`. Cassaforte bloccata → `LockedError` (invariato:
 * per il manager è un salvataggio da ritentare dopo lo sblocco).
 *
 * Nessun tipo DOM: compila con tsconfig.sw. Nessun testo delle sedute nei log.
 */
import {
  ChairConflictError,
  ChairOwnerChangedError,
  ChairRecordGoneError,
  isQuotaError,
  type ChairLocalStore,
  type ChairDraftRecord,
} from '../../data/chairLocal'
import { assertDraftPatient, neighbour, type ChairDraftRepository, type ChairDraftVersion, type SaveDraftInput } from './drafts'
import { ChairSessionManager, type ChairManagerDeps, type ChairRepository } from './manager'
import { normalizeSession, type ChairSession, type SessionRef } from './session'
import { ChairError } from './types'

/** Traduce gli errori dell'archivio in ChairError (gli altri restano come sono). */
export function chairStorageError(e: unknown): unknown {
  if (e instanceof ChairError) return e
  if (isQuotaError(e)) {
    const err = new ChairError('spazio-insufficiente', 'Spazio insufficiente sul dispositivo: libera spazio e riprova.')
    ;(err as { cause?: unknown }).cause = e
    return err
  }
  if (e instanceof ChairConflictError) {
    const err = new ChairError('conflitto-scheda', e.message)
    ;(err as { cause?: unknown }).cause = e
    return err
  }
  if (e instanceof ChairRecordGoneError || e instanceof ChairOwnerChangedError) {
    const err = new ChairError('seduta-inesistente', e.message)
    ;(err as { cause?: unknown }).cause = e
    return err
  }
  return e
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    throw chairStorageError(e)
  }
}

/** ChairRepository persistente (cifrato, solo locale), legato a un owner. */
export class LocalChairRepository implements ChairRepository {
  private readonly local: ChairLocalStore
  private readonly owner: string
  /** Sedute illeggibili trovate dall'ultimo `list()` (righe danneggiate: mai cancellate automaticamente). */
  unreadable = 0
  /** Revisione su disco di ogni seduta letta o scritta (per oggetto): concorrenza ottimistica tra schede. */
  private readonly revs = new WeakMap<ChairSession, number>()

  constructor(local: ChairLocalStore, owner: string) {
    this.local = local
    this.owner = owner
  }

  async get(visitId: string): Promise<ChairSession | undefined> {
    const rec = await guard(() => this.local.getSession(visitId, this.owner))
    if (!rec) return undefined
    const s = normalizeSession(rec.data)
    if (s.visitId !== rec.visitId || s.patientId !== rec.patientId) throw new Error('Seduta salvata incoerente.')
    this.revs.set(s, rec.rev ?? 0)
    return s
  }

  /**
   * `base` = la seduta (letta da questo repository) da cui `session` è stata calcolata, o undefined per una seduta
   * nuova. Se nel frattempo un'altra scheda ha scritto → `ChairError('conflitto-scheda')`; se l'ha cancellata →
   * `seduta-inesistente`. Una `base` sconosciuta (non letta da qui) non viene controllata.
   */
  async put(session: ChairSession, base?: ChairSession): Promise<void> {
    const expectRev = base === undefined ? null : this.revs.get(base)
    const rev = await guard(() =>
      this.local.putSession(
        {
          visitId: session.visitId,
          patientId: session.patientId,
          status: session.status,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          data: session,
        },
        this.owner,
        expectRev,
      ),
    )
    this.revs.set(session, rev)
  }

  async list(): Promise<ChairSession[]> {
    // Pulizia (pazienti cancellati da un altro dispositivo, righe di altri owner): mai bloccante.
    await this.local.purge().catch(() => undefined)
    const { records, unreadable } = await guard(() => this.local.listSessions(this.owner))
    const out: ChairSession[] = []
    let bad = unreadable
    for (const rec of records) {
      try {
        const s = normalizeSession(rec.data)
        if (s.visitId !== rec.visitId || s.patientId !== rec.patientId) throw new Error('incoerente')
        this.revs.set(s, rec.rev ?? 0)
        out.push(s)
      } catch {
        bad += 1
      }
    }
    this.unreadable = bad
    return out
  }

  async delete(visitId: string): Promise<void> {
    await guard(() => this.local.deleteSession(visitId))
  }
}

function toVersion<P>(r: ChairDraftRecord): ChairDraftVersion<P> {
  return {
    id: r.id,
    visitId: r.visitId,
    patientId: r.patientId,
    version: r.version,
    ...(r.parentId !== undefined ? { parentId: r.parentId } : {}),
    status: r.status,
    createdAt: r.createdAt,
    payload: r.data as P,
  }
}

let draftCounter = 0
function defaultDraftId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  draftCounter += 1
  return `draft-${Date.now().toString(36)}-${draftCounter.toString(36)}`
}

/** ChairDraftRepository persistente (cifrato, solo locale), legato a un owner. */
export class LocalChairDraftRepository<P = unknown> implements ChairDraftRepository<P> {
  private readonly local: ChairLocalStore
  private readonly owner: string
  private readonly now: () => number
  private readonly newId: () => string
  /** Una coda per visita: numeri di versione e testa non si intrecciano tra chiamate in gara. */
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(local: ChairLocalStore, owner: string, deps: { now?: () => number; newId?: () => string } = {}) {
    this.local = local
    this.owner = owner
    this.now = deps.now ?? (() => Date.now())
    this.newId = deps.newId ?? defaultDraftId
  }

  private exclusive<T>(visitId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(visitId) ?? Promise.resolve()
    const run = prev.then(fn, fn)
    const tail = run.then(
      () => undefined,
      () => undefined,
    )
    this.queues.set(visitId, tail)
    void tail.then(() => {
      if (this.queues.get(visitId) === tail) this.queues.delete(visitId)
    })
    return guardRun(run)
  }

  private async rows(ref: SessionRef): Promise<ChairDraftRecord[]> {
    const rows = await this.local.listDrafts(ref.visitId, this.owner)
    assertDraftPatient(ref, rows)
    return rows
  }

  private async must(ref: SessionRef, id: string): Promise<ChairDraftRecord> {
    const r = (await this.rows(ref)).find((x) => x.id === id)
    if (!r) throw new ChairError('appunto-inesistente', 'Versione di bozza inesistente.')
    return r
  }

  save(ref: SessionRef, input: SaveDraftInput<P>): Promise<ChairDraftVersion<P>> {
    return this.exclusive(ref.visitId, async () => {
      const rows = await this.rows(ref)
      if (input.id !== undefined) {
        const same = rows.find((r) => r.id === input.id)
        if (same) return toVersion<P>(same)
        if (await this.local.getDraft(input.id, this.owner)) throw new ChairError('id-duplicato', 'Id di bozza già usato da un’altra visita.')
      }
      const head = rows.find((r) => r.head) ?? rows.at(-1)
      const parentId = input.parentId ?? head?.id
      if (parentId !== undefined && !rows.some((r) => r.id === parentId)) {
        throw new ChairError('appunto-inesistente', 'La versione di partenza non esiste.')
      }
      const rec = await this.local.addDraft(
        {
          id: input.id ?? this.newId(),
          visitId: ref.visitId,
          patientId: ref.patientId,
          ...(parentId !== undefined ? { parentId } : {}),
          status: input.status,
          createdAt: this.now(),
          data: input.payload,
        },
        this.owner,
      )
      return toVersion<P>(rec)
    })
  }

  get(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined> {
    return this.exclusive(ref.visitId, async () => {
      const r = (await this.rows(ref)).find((x) => x.id === id)
      return r && toVersion<P>(r)
    })
  }

  list(ref: SessionRef): Promise<ChairDraftVersion<P>[]> {
    return this.exclusive(ref.visitId, async () => (await this.rows(ref)).map((r) => toVersion<P>(r)))
  }

  latest(ref: SessionRef): Promise<ChairDraftVersion<P> | undefined> {
    return this.exclusive(ref.visitId, async () => {
      const r = (await this.rows(ref)).at(-1)
      return r && toVersion<P>(r)
    })
  }

  head(ref: SessionRef): Promise<ChairDraftVersion<P> | undefined> {
    return this.exclusive(ref.visitId, async () => {
      const rows = await this.rows(ref)
      const r = rows.find((x) => x.head) ?? rows.at(-1)
      return r && toVersion<P>(r)
    })
  }

  setHead(ref: SessionRef, id: string): Promise<ChairDraftVersion<P>> {
    return this.exclusive(ref.visitId, async () => {
      const r = await this.must(ref, id)
      await this.local.setDraftHead(ref.visitId, id, this.owner)
      return toVersion<P>(r)
    })
  }

  previous(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined> {
    return this.exclusive(ref.visitId, async () => {
      const r = neighbour(await this.rows(ref), id, -1)
      return r && toVersion<P>(r)
    })
  }

  next(ref: SessionRef, id: string): Promise<ChairDraftVersion<P> | undefined> {
    return this.exclusive(ref.visitId, async () => {
      const r = neighbour(await this.rows(ref), id, 1)
      return r && toVersion<P>(r)
    })
  }

  setStatus(ref: SessionRef, id: string, status: string): Promise<ChairDraftVersion<P>> {
    return this.exclusive(ref.visitId, async () => {
      const r = await this.must(ref, id)
      await this.local.setDraftStatus(id, status, this.owner)
      return toVersion<P>({ ...r, status })
    })
  }

  deleteAll(ref: SessionRef): Promise<number> {
    return this.exclusive(ref.visitId, async () => {
      await this.rows(ref)
      return this.local.deleteDrafts(ref.visitId)
    })
  }
}

async function guardRun<T>(p: Promise<T>): Promise<T> {
  try {
    return await p
  } catch (e) {
    throw chairStorageError(e)
  }
}

/** Il necessario per aprire la persistenza: lo store dell'app (DataStore) o un archivio equivalente. */
export interface ChairPersistenceSource {
  chairLocal: ChairLocalStore
}

/** Manager e bozze legati alla cassaforte attuale. Vedi {@link openChairPersistence}. */
export interface ChairPersistence {
  /** Owner a cui sono legati (identità della cassaforte). */
  readonly owner: string
  readonly manager: ChairSessionManager
  readonly drafts: ChairDraftRepository
  /** Sedute illeggibili trovate dall'ultimo elenco (righe danneggiate: segnalarle, mai cancellarle da sole). */
  unreadable(): number
  /**
   * true se la cassaforte è ancora la stessa. false dopo "Cancella tutto", ripristino di un'altra agenda,
   * collegamento a un'altra agenda: la UI deve chiudere la seduta aperta e riaprire con {@link openChairPersistence}.
   */
  isCurrent(): Promise<boolean>
  /** Smette di ascoltare le cancellazioni dello store. */
  dispose(): void
}

/**
 * Apre la persistenza delle sedute per la cassaforte attuale (serve l'app sbloccata).
 * Esegue la pulizia (righe di altri owner, pazienti cancellati da un altro dispositivo) e collega le cancellazioni
 * dello store al manager. Chiamarla all'apertura di "In poltrona" (o una volta dopo lo sblocco) e riaprirla quando
 * `isCurrent()` diventa false.
 * @throws LockedError se l'app è bloccata.
 */
export async function openChairPersistence(
  source: ChairPersistenceSource,
  deps: Omit<ChairManagerDeps, 'repo'> = {},
): Promise<ChairPersistence> {
  const local = source.chairLocal
  const owner = await local.owner()
  if (!owner) throw new ChairError('seduta-inesistente', 'Nessuna cassaforte su questo dispositivo.')
  await local.purge()
  // Appunti arrivati da un altro dispositivo o da un backup, e sedute nate prima della copia di sicurezza.
  await local.reconcile().catch(() => 0)
  const repo = new LocalChairRepository(local, owner)
  const manager = new ChairSessionManager({ ...deps, repo })
  const drafts = new LocalChairDraftRepository(local, owner, { now: deps.now, newId: deps.newId })
  const stopDeleted = local.onDeleted((d) => manager.forget(d))
  // Un'altra scheda ha scritto: si rilegge e si notifica (la UI vede subito lo stato nuovo).
  const stopExternal = local.onExternalChange((visitId) => void manager.refresh(visitId).catch(() => undefined))
  const stop = () => {
    stopDeleted()
    stopExternal()
  }
  return {
    owner,
    manager,
    drafts,
    unreadable: () => repo.unreadable,
    isCurrent: async () => (await local.owner()) === owner,
    dispose: stop,
  }
}
