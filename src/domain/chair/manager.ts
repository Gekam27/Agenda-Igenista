/**
 * In poltrona v2, Fase 1 — ChairSessionManager: la facciata ASINCRONA del motore degli appunti per la UI.
 *
 * Contratto: docs/in-poltrona/FASE1-CONTRATTO.md (sezione "Motore degli appunti", "Instradamento dettatura").
 * In futuro sarà esposto come `store.chair.*` (§9.1 del documento di architettura).
 *
 * - Lo stato vive dietro {@link ChairRepository}: {@link InMemoryChairRepository} (test) o, dalla Fase 2,
 *   `LocalChairRepository` (src/domain/chair/persistence.ts: Dexie, cifrata, solo locale).
 * - Fase 2: ogni comando con effetto viene salvato subito (autosalvataggio). Se il salvataggio fallisce
 *   (spazio pieno, cassaforte bloccata, IndexedDB chiuso) lo stato NUOVO resta in memoria come "salvataggio in
 *   sospeso", il comando rifiuta con `ChairError('spazio-insufficiente' | 'errore-salvataggio')` e il
 *   salvataggio viene ritentato al comando successivo sulla stessa seduta o con {@link ChairSessionManager.retryPending}.
 * - Tutti i comandi di una seduta passano da una coda (una per visitId): doppie pressioni e chiamate
 *   asincrone in gara vengono eseguite una dopo l'altra, mai intrecciate.
 * - I risultati di dettatura vanno nella seduta della LORO corsa (`runId`), mai in quella aperta al momento.
 *
 * Nessun tipo DOM: compila anche con tsconfig.sw.
 */
import {
  activeSegments,
  addSegment,
  clinicalSegments,
  closeSession,
  createSession,
  editSegment,
  findSegment,
  forThirdParties,
  joinedText,
  notesForVisit,
  personalText,
  pauseSession,
  redictateSegment,
  redo,
  removeSegment,
  reorderSegments,
  restoreSegment,
  resumeSession,
  setSegmentVisibility,
  undo,
  type ChairSegment,
  type ChairSession,
  type EditSegmentInput,
  type NewSegmentInput,
  type RedictateInput,
  type SessionRef,
  type ThirdPartyView,
} from './session'
import { ChairError, type ChairErrorCode, type DictationResult, type SegmentSource, type Visibility } from './types'

// ---------------------------------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------------------------------

/**
 * Dove vivono le sedute. Una seduta per visitId. Le sedute sono valori immutabili: chi le legge non le modifica.
 * Fase 1: {@link InMemoryChairRepository}. Fase 2: implementazione Dexie (stessa interfaccia).
 */
export interface ChairRepository {
  /** La seduta della visita, o undefined se non esiste. */
  get(visitId: string): Promise<ChairSession | undefined>
  /**
   * Salva (crea o sostituisce) la seduta con chiave `session.visitId`.
   * Fase 2: `ChairError('spazio-insufficiente')` se il dispositivo è pieno; `ChairError('seduta-inesistente')` se
   * la seduta non può più esistere (paziente o visita cancellati, dati sostituiti da un'altra agenda): in quel
   * caso il manager scarta lo stato in sospeso. Ogni altro errore = salvataggio da ritentare.
   * `base` (QA D1): la seduta letta da questo repository da cui `session` è stata calcolata (undefined = seduta
   * nuova). Un repository condiviso tra schede rifiuta con `ChairError('conflitto-scheda')` se nel frattempo la riga
   * è cambiata; il manager allora rilegge e riapplica il comando. Il repository in memoria lo ignora.
   */
  put(session: ChairSession, base?: ChairSession): Promise<void>
  /** Tutte le sedute, in ordine di creazione. */
  list(): Promise<ChairSession[]>
  /** Fase 2: cancella definitivamente la seduta (e le sue bozze, se il repository le conserva). */
  delete?(visitId: string): Promise<void>
}

/** Congela in profondità; si ferma sui rami già congelati (le parti condivise tra versioni costano zero). */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v)
  }
  return value
}

/**
 * Repository in memoria (Fase 1, test). Le sedute salvate vengono congelate in profondità: una mutazione
 * accidentale da parte della UI genera un errore invece di corrompere lo stato.
 */
export class InMemoryChairRepository implements ChairRepository {
  private readonly map = new Map<string, ChairSession>()

  async get(visitId: string): Promise<ChairSession | undefined> {
    return this.map.get(visitId)
  }

  async put(session: ChairSession): Promise<void> {
    this.map.set(session.visitId, deepFreeze(session))
  }

  async list(): Promise<ChairSession[]> {
    return [...this.map.values()]
  }

  async delete(visitId: string): Promise<void> {
    this.map.delete(visitId)
  }
}

/** Fase 2: dopo quanti giorni senza attività una seduta incompiuta mostra un avviso. */
export const UNFINISHED_WARN_DAYS = 7
/** Fase 2: dopo quanti giorni senza attività la UI propone di eliminarla (mai automaticamente). */
export const UNFINISHED_DELETE_PROPOSAL_DAYS = 30

/** Fase 2: una seduta non chiusa (attiva o in pausa), per la schermata di recupero. Solo dati: i testi li sceglie la UI. */
export interface UnfinishedSession {
  visitId: string
  patientId: string
  status: 'attiva' | 'in-pausa'
  /** ms epoch. */
  createdAt: number
  /** ms epoch: ultima attività. */
  updatedAt: number
  /** Appunti attivi (clinici + personali). */
  segmentCount: number
  clinicalCount: number
  personalCount: number
  /** Giorni interi dall'ultima attività. */
  ageDays: number
  /** 'avviso' dopo {@link UNFINISHED_WARN_DAYS}, 'proposta-eliminazione' dopo {@link UNFINISHED_DELETE_PROPOSAL_DAYS}. */
  reminder: 'nessuno' | 'avviso' | 'proposta-eliminazione'
  /** true se l'ultimo stato è solo in memoria (salvataggio in sospeso). */
  pendingSave: boolean
}

/** Fase 2: esito di {@link ChairSessionManager.retryPending}. */
export interface RetryOutcome {
  saved: string[]
  failed: { visitId: string; code: ChairErrorCode }[]
}

type Cmd = (s: ChairSession, now: number) => ChairSession
/** Un comando già applicato allo stato in memoria; `safe` = riapplicabile da solo su uno stato cambiato altrove. */
interface PendingOp {
  cmd: Cmd
  safe: boolean
}
/** Stato non ancora salvato: `base` = ultima seduta letta dal repository, `ops` = comandi da riapplicare in un rebase. */
interface PendingSave {
  state: ChairSession
  base: ChairSession | undefined
  ops: PendingOp[]
}
/** Quante volte si rilegge e si riapplica un comando in conflitto con un'altra scheda prima di arrendersi. */
const MAX_REBASE = 20

/** Fase 2: ascoltatore dello stato di salvataggio di una seduta (true = salvataggio in sospeso). */
export type SaveStateListener = (visitId: string, pending: boolean) => void

// ---------------------------------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------------------------------

/** Dipendenze iniettabili (orologio, generatore di id, repository): tutte facoltative. */
export interface ChairManagerDeps {
  /** Predefinito: un nuovo {@link InMemoryChairRepository}. */
  repo?: ChairRepository
  /** Predefinito: Date.now. */
  now?: () => number
  /** Predefinito: crypto.randomUUID (o un contatore se non disponibile). */
  newId?: () => string
  /** Quante corse di dettatura ricordare per instradare i risultati in ritardo. Predefinito 100. */
  maxRuns?: number
}

/** Ascoltatore dei cambiamenti di una seduta: riceve il nuovo stato dopo ogni comando con effetto. */
export type ChairListener = (session: ChairSession) => void

/** Dati per `segments.add`: come {@link NewSegmentInput}, ma l'id è facoltativo (generato se manca). */
export type AddSegmentInput = Omit<NewSegmentInput, 'id'> & { id?: string }

/** Una corsa di dettatura: il "biglietto" che lega i risultati alla seduta in cui la dettatura è partita. */
export interface DictationRun {
  runId: string
  visitId: string
  patientId: string
  startedAt: number
  /** Valorizzato da endDictation o dall'avvio di un'altra corsa. I risultati in ritardo sono comunque accettati. */
  endedAt?: number
  /** Visibilità degli appunti creati da questa corsa (predefinito 'clinico'; 'personale' = "detta promemoria"). */
  visibility: Visibility
}

/** Opzioni di una corsa di dettatura. */
export interface DictationRunOptions {
  /** Visibilità degli appunti dettati in questa corsa. Predefinito 'clinico'. */
  visibility?: Visibility
}

/** Esito di deliverDictation: mai un'eccezione per i casi previsti, così il testo non va mai perso. */
export type DeliveryOutcome =
  | {
      ok: true
      visitId: string
      patientId: string
      segment: ChairSegment
      /** true se lo stesso risultato era già stato consegnato (nessun nuovo appunto). */
      duplicate: boolean
    }
  | {
      ok: false
      /** corsa-sconosciuta | seduta-inesistente | seduta-in-pausa | seduta-chiusa | paziente-diverso | testo-vuoto | errore-salvataggio */
      code: ChairErrorCode
      message: string
      /** Il testo del risultato, da proporre alla UI perché non vada perso. */
      text: string
      /** Il risultato originale, intatto. */
      result: DictationResult
      /** Seduta e paziente della corsa, se la corsa è nota. */
      visitId?: string
      patientId?: string
      /**
       * Visibilità della corsa: la UI che ripropone il testo DEVE ripassarla a `segments.add(ref, { …, visibility })`.
       * Corsa sconosciuta (non si può sapere) → 'personale': un nuovo inserimento sbaglia dalla parte della riservatezza.
       */
      visibility: Visibility
      /** Solo per 'errore-salvataggio': l'errore originale del repository (da registrare, non da mostrare). */
      error?: unknown
    }

/**
 * Sorgente di un appunto dettato: 'voce-locale' SOLO se il browser ha dichiarato l'elaborazione locale;
 * negli altri casi ('server' o 'sconosciuto') 'voce-online', perché l'app non dichiara locale ciò che non sa.
 * `processing` resta registrato tale e quale sull'appunto.
 */
export function sourceForDictation(result: Pick<DictationResult, 'processing'>): SegmentSource {
  return result.processing === 'dichiarato-dal-browser' ? 'voce-locale' : 'voce-online'
}

let fallbackCounter = 0
function defaultNewId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  fallbackCounter += 1
  return `chair-${Date.now().toString(36)}-${fallbackCounter.toString(36)}`
}

interface RunState extends DictationRun {
  /** Ordine di chiamata di beginDictation: l'ultima chiamata vince anche se le risposte arrivano in disordine. */
  order: number
  /** Risultati già consegnati: chiave → id dell'appunto creato (contro le doppie consegne). */
  delivered: Map<string, string>
}

/**
 * Facciata asincrona del motore degli appunti. Tutti i comandi che modificano ricevono un {@link SessionRef}
 * `{ visitId, patientId }`: se il paziente non coincide con quello della seduta → `paziente-diverso`.
 * Gli errori sono `ChairError` (promise rifiutata), tranne {@link ChairSessionManager.deliverDictation}.
 */
export class ChairSessionManager {
  private readonly repo: ChairRepository
  private readonly now: () => number
  private readonly newId: () => string
  private readonly maxRuns: number
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly listeners = new Map<string, Set<ChairListener>>()
  private readonly runs = new Map<string, RunState>()
  private currentRunId: string | undefined
  private runOrder = 0
  /** Fase 2: stato nuovo non ancora salvato, per visita (vedi retryPending), con la base e i comandi da riapplicare. */
  private readonly pending = new Map<string, PendingSave>()
  private readonly saveListeners = new Set<SaveStateListener>()

  constructor(deps: ChairManagerDeps = {}) {
    this.repo = deps.repo ?? new InMemoryChairRepository()
    this.now = deps.now ?? (() => Date.now())
    this.newId = deps.newId ?? defaultNewId
    this.maxRuns = Math.max(1, deps.maxRuns ?? 100)
  }

  // ------------------------------------------------------------------ coda e notifiche

  /** Esegue `fn` dopo tutti i comandi già in coda per la stessa visita. */
  private exclusive<T>(visitId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(visitId) ?? Promise.resolve()
    const run = prev.then(
      () => fn(),
      () => fn(),
    )
    const tail = run.then(
      () => undefined,
      () => undefined,
    )
    this.queues.set(visitId, tail)
    void tail.then(() => {
      if (this.queues.get(visitId) === tail) this.queues.delete(visitId)
    })
    return run
  }

  private notify(session: ChairSession): void {
    const set = this.listeners.get(session.visitId)
    if (!set) return
    for (const l of [...set]) {
      try {
        l(session)
      } catch {
        // Un ascoltatore difettoso non deve bloccare il motore.
      }
    }
  }

  /** Lo stato attuale: quello in sospeso (non ancora salvato) se c'è, altrimenti quello del repository. */
  private async peek(visitId: string): Promise<ChairSession | undefined> {
    return this.pending.get(visitId)?.state ?? (await this.repo.get(visitId))
  }

  private async load(visitId: string): Promise<ChairSession> {
    const s = await this.peek(visitId)
    if (!s) throw new ChairError('seduta-inesistente', `Nessuna seduta per la visita ${visitId}.`)
    return s
  }

  private emitSaveState(visitId: string, pending: boolean): void {
    for (const l of [...this.saveListeners]) {
      try {
        l(visitId, pending)
      } catch {
        // Un ascoltatore difettoso non deve bloccare il motore.
      }
    }
  }

  private setPending(id: string, p: PendingSave): void {
    const was = this.pending.has(id)
    this.pending.set(id, p)
    if (!was) this.emitSaveState(id, true)
  }

  private dropPending(id: string): void {
    if (this.pending.delete(id)) this.emitSaveState(id, false)
  }

  /**
   * Salva `next`, calcolata da `base` (la seduta letta dal repository; undefined = seduta nuova) applicando `ops`.
   * Da chiamare dentro la coda della visita. Restituisce lo stato salvato.
   *
   * - **Altra scheda** (`conflitto-scheda`, QA D1): si rilegge la seduta dal disco e, se tutti i comandi sono
   *   riapplicabili in modo sicuro, si riapplicano sullo stato nuovo (rebase) e si riprova; altrimenti (o se un
   *   comando non vale più sullo stato nuovo, es. seduta chiusa dall'altra scheda) si notifica lo stato del disco e
   *   si rifiuta (`conflitto-scheda` o l'errore del comando). Mai sovrascrivere ciò che l'altra scheda ha salvato.
   * - **Spazio pieno / altri errori di scrittura**: con `keep` lo stato resta in sospeso (con base e comandi) e
   *   l'errore diventa `spazio-insufficiente` / `errore-salvataggio`; senza `keep` (dettatura) niente resta in
   *   memoria di questo comando (un eventuale stato in sospeso precedente resta com'era).
   * - `seduta-inesistente` (paziente/visita cancellati, seduta cancellata altrove): lo stato in sospeso si scarta.
   */
  private async persist(id: string, next: ChairSession, base: ChairSession | undefined, ops: PendingOp[], keep: boolean): Promise<ChairSession> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.repo.put(next, base)
        this.dropPending(id)
        return next
      } catch (e) {
        if (e instanceof ChairError && e.code === 'conflitto-scheda' && attempt < MAX_REBASE) {
          const fresh = await this.repo.get(id)
          if (!fresh) {
            this.dropPending(id)
            throw new ChairError('seduta-inesistente', 'La seduta è stata cancellata in un’altra scheda.')
          }
          if (ops.some((o) => !o.safe)) {
            this.dropPending(id)
            this.notify(fresh)
            throw e
          }
          let s = fresh
          try {
            for (const o of ops) s = o.cmd(s, this.now())
          } catch (err) {
            this.dropPending(id)
            this.notify(fresh)
            throw err
          }
          base = fresh
          next = s
          continue
        }
        if (e instanceof ChairError && e.code !== 'spazio-insufficiente' && e.code !== 'errore-salvataggio') {
          this.dropPending(id)
          throw e
        }
        if (keep) this.setPending(id, { state: next, base, ops })
        if (e instanceof ChairError) throw e
        const err = new ChairError('errore-salvataggio', 'La seduta non è stata salvata: verrà ritentato.')
        ;(err as { cause?: unknown }).cause = e
        throw err
      }
    }
  }

  /**
   * Applica un comando puro in coda: carica, calcola, salva e notifica solo se è cambiato qualcosa.
   * Fase 2: se c'è un salvataggio in sospeso viene ritentato anche da un comando senza effetto. Se il salvataggio
   * fallisce per spazio, gli ascoltatori ricevono comunque il nuovo stato (è quello in memoria) e il comando
   * rifiuta. `safe` = il comando si può riapplicare da solo su una seduta cambiata da un'altra scheda.
   */
  private mutate(ref: SessionRef, cmd: Cmd, safe = true): Promise<ChairSession> {
    return this.exclusive(ref.visitId, async () => {
      const id = ref.visitId
      const p = this.pending.get(id)
      const base = p ? p.base : await this.repo.get(id)
      const s = p ? p.state : base
      if (!s) throw new ChairError('seduta-inesistente', `Nessuna seduta per la visita ${id}.`)
      const next = cmd(s, this.now())
      if (next === s && !p) return s
      const ops = next === s ? (p?.ops ?? []) : [...(p?.ops ?? []), { cmd, safe }]
      let saved: ChairSession
      try {
        saved = await this.persist(id, next, base, ops, true)
      } catch (e) {
        const now = this.pending.get(id)
        if (now && now.state !== s) this.notify(now.state)
        throw e
      }
      if (saved !== s) this.notify(saved)
      return saved
    })
  }

  /**
   * Un'altra scheda ha scritto la seduta: la si rilegge e si notifica (se qui non c'è uno stato in sospeso, che ha
   * la precedenza e verrà riapplicato al salvataggio). Chiamata da `openChairPersistence`.
   */
  refresh(visitId: string): Promise<void> {
    return this.exclusive(visitId, async () => {
      if (this.pending.has(visitId)) return
      const s = await this.repo.get(visitId)
      if (s) this.notify(s)
    })
  }

  private async mutateSegment(
    ref: SessionRef,
    id: string,
    cmd: (s: ChairSession, now: number) => ChairSession,
  ): Promise<ChairSegment> {
    const next = await this.mutate(ref, cmd)
    // Il comando è riuscito, quindi l'appunto esiste.
    return findSegment(next, id) as ChairSegment
  }

  // ------------------------------------------------------------------ sedute

  /**
   * Crea la seduta della visita o riprende quella esistente (anche in pausa o chiusa: lo stato non cambia).
   * @throws ChairError paziente-diverso se la seduta esiste per un altro paziente.
   */
  start(visitId: string, patientId: string): Promise<ChairSession> {
    return this.exclusive(visitId, async () => {
      const existing = await this.peek(visitId)
      if (existing) {
        if (existing.patientId !== patientId) {
          throw new ChairError('paziente-diverso', 'La seduta di questa visita appartiene a un altro paziente.')
        }
        return existing
      }
      const s = createSession(visitId, patientId, this.now())
      let saved: ChairSession
      try {
        // Seduta creata nel frattempo da un'altra scheda: il rebase (senza comandi) restituisce quella del disco.
        saved = await this.persist(visitId, s, undefined, [], true)
      } catch (e) {
        if (this.pending.get(visitId)?.state === s) this.notify(s)
        throw e
      }
      if (saved.patientId !== patientId) {
        throw new ChairError('paziente-diverso', 'La seduta di questa visita appartiene a un altro paziente.')
      }
      this.notify(saved)
      return saved
    })
  }

  /** La seduta della visita (anche se in sospeso di salvataggio), o undefined. Attende i comandi già in coda. */
  get(visitId: string): Promise<ChairSession | undefined> {
    return this.exclusive(visitId, () => this.peek(visitId))
  }

  /** Tutte le sedute presenti nel repository (con lo stato in sospeso al posto di quello salvato). */
  async list(): Promise<ChairSession[]> {
    const saved = await this.repo.list()
    const out = saved.map((s) => this.pending.get(s.visitId)?.state ?? s)
    for (const p of this.pending.values()) if (!saved.some((s) => s.visitId === p.state.visitId)) out.push(p.state)
    return out
  }

  // ------------------------------------------------------------------ Fase 2: salvataggio e recupero

  /** true se l'ultimo stato della seduta è solo in memoria (salvataggio fallito, da ritentare). */
  hasPendingSave(visitId: string): boolean {
    return this.pending.has(visitId)
  }

  /** Le visite con un salvataggio in sospeso. */
  pendingSaves(): string[] {
    return [...this.pending.keys()]
  }

  /** Ascolta i cambiamenti dello stato di salvataggio (true = in sospeso). Restituisce la funzione per smettere. */
  onSaveState(listener: SaveStateListener): () => void {
    this.saveListeners.add(listener)
    return () => {
      this.saveListeners.delete(listener)
    }
  }

  /** Ritenta tutti i salvataggi in sospeso (es. dopo aver liberato spazio o dopo lo sblocco). */
  async retryPending(): Promise<RetryOutcome> {
    const out: RetryOutcome = { saved: [], failed: [] }
    for (const visitId of [...this.pending.keys()]) {
      await this.exclusive(visitId, async () => {
        const p = this.pending.get(visitId)
        if (!p) return
        try {
          const saved = await this.persist(visitId, p.state, p.base, p.ops, true)
          if (saved !== p.state) this.notify(saved)
          out.saved.push(visitId)
        } catch (e) {
          out.failed.push({ visitId, code: e instanceof ChairError ? e.code : 'errore-salvataggio' })
        }
      })
    }
    return out
  }

  /**
   * Dimentica le sedute cancellate da fuori del manager (paziente o visita cancellati, "Cancella tutto", dati
   * sostituiti): lo stato in sospeso non verrà più scritto. Chiamata da `createChairPersistence`.
   */
  forget(d: { visitIds: readonly string[] } | { all: true }): void {
    const ids = 'all' in d ? [...this.pending.keys()] : d.visitIds
    for (const id of ids) this.dropPending(id)
    const cur = this.currentRunId ? this.runs.get(this.currentRunId) : undefined
    if (cur && ('all' in d || d.visitIds.includes(cur.visitId))) this.endDictation(cur.runId)
  }

  /**
   * Sedute non chiuse (attive o in pausa), dalla più recente, con età e promemoria per la UI. Mai cancellate né
   * chiuse automaticamente.
   */
  async unfinished(): Promise<UnfinishedSession[]> {
    const now = this.now()
    const out: UnfinishedSession[] = []
    for (const s of await this.list()) {
      if (s.status === 'chiusa') continue
      const ageDays = Math.max(0, Math.floor((now - s.updatedAt) / 86_400_000))
      const active = activeSegments(s)
      const clinical = clinicalSegments(s).length
      out.push({
        visitId: s.visitId,
        patientId: s.patientId,
        status: s.status,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        segmentCount: active.length,
        clinicalCount: clinical,
        personalCount: active.length - clinical,
        ageDays,
        reminder:
          ageDays >= UNFINISHED_DELETE_PROPOSAL_DAYS ? 'proposta-eliminazione' : ageDays >= UNFINISHED_WARN_DAYS ? 'avviso' : 'nessuno',
        pendingSave: this.pending.has(s.visitId),
      })
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /**
   * Recupero dopo una chiusura accidentale: la seduta com'era (appunti, pile annulla/ripristina, pausa), senza
   * cambiarne lo stato. Per una seduta in pausa la UI mostra "riprendi" e chiama `resume(ref)`.
   * @throws ChairError seduta-inesistente | paziente-diverso
   */
  async recover(ref: SessionRef): Promise<ChairSession> {
    return this.exclusive(ref.visitId, async () => {
      const s = await this.load(ref.visitId)
      if (s.patientId !== ref.patientId) throw new ChairError('paziente-diverso', 'Il paziente non coincide con la seduta.')
      return s
    })
  }

  /**
   * Scarta una seduta incompiuta (scelta esplicita): tutti gli appunti attivi vanno nel cestino e la seduta si
   * chiude (non più modificabile). Niente viene cancellato definitivamente: per quello `deleteSession`.
   * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa
   */
  async discard(ref: SessionRef): Promise<ChairSession> {
    const s = await this.mutate(ref, (s, now) => {
      let next = s
      for (const seg of activeSegments(s)) next = removeSegment(next, ref, seg.id, now)
      return closeSession(next, ref, now)
    }, false)
    const cur = this.currentRunId ? this.runs.get(this.currentRunId) : undefined
    if (cur && cur.visitId === ref.visitId) this.endDictation(cur.runId)
    return s
  }

  /**
   * Cancella DEFINITIVAMENTE la seduta e le sue bozze (es. dopo la proposta dei 30 giorni, confermata
   * dall'utente). Seduta inesistente: nessun effetto. Seduta salvata illeggibile: viene cancellata (scelta esplicita).
   * @throws ChairError paziente-diverso
   */
  async deleteSession(ref: SessionRef): Promise<void> {
    await this.exclusive(ref.visitId, async () => {
      let s: ChairSession | undefined
      let unreadable = false
      try {
        s = await this.peek(ref.visitId)
      } catch (e) {
        // Seduta salvata illeggibile (riga danneggiata): la cancellazione esplicita resta possibile.
        if (e instanceof ChairError) throw e
        unreadable = true
      }
      if (!s && !unreadable) return
      if (s && s.patientId !== ref.patientId) throw new ChairError('paziente-diverso', 'Il paziente non coincide con la seduta.')
      if (!this.repo.delete) throw new Error('Il repository non supporta la cancellazione.')
      await this.repo.delete(ref.visitId)
      this.dropPending(ref.visitId)
    })
    this.forget({ visitIds: [ref.visitId] })
  }

  /** ⚠️ SOLO CLINICI: testo degli appunti attivi clinici in ordine, uno per riga ('' se la seduta non esiste). */
  async joinedText(visitId: string): Promise<string> {
    const s = await this.get(visitId)
    return s ? joinedText(s) : ''
  }

  /** Testo per `Visit.notes` (solo clinico, = `forThirdParties(...).text`; '' se la seduta non esiste). */
  async notesForVisit(visitId: string): Promise<string> {
    const s = await this.get(visitId)
    return s ? notesForVisit(s) : ''
  }

  /** Vista per terzi (solo appunti clinici attivi), o undefined se la seduta non esiste. Vedi `forThirdParties`. */
  async forThirdParties(visitId: string): Promise<ThirdPartyView | undefined> {
    const s = await this.get(visitId)
    return s ? forThirdParties(s) : undefined
  }

  /** Testo degli appunti "Solo personale" attivi, per mostrarli SEPARATI nella seduta. Mai verso terzi. */
  async personalText(visitId: string): Promise<string> {
    const s = await this.get(visitId)
    return s ? personalText(s) : ''
  }

  /** Mette in pausa (la dettatura viene rifiutata, a mano si può continuare). */
  pause(ref: SessionRef): Promise<ChairSession> {
    return this.mutate(ref, (s, now) => pauseSession(s, ref, now))
  }

  /** Riprende una seduta in pausa. */
  resume(ref: SessionRef): Promise<ChairSession> {
    return this.mutate(ref, (s, now) => resumeSession(s, ref, now))
  }

  /** Chiude la seduta (solo lettura). Chiude anche la corsa di dettatura attiva se è di questa seduta. */
  async close(ref: SessionRef): Promise<ChairSession> {
    const s = await this.mutate(ref, (s, now) => closeSession(s, ref, now))
    const cur = this.currentRunId ? this.runs.get(this.currentRunId) : undefined
    if (cur && cur.visitId === ref.visitId) this.endDictation(cur.runId)
    return s
  }

  /** Annulla l'ultima operazione sugli appunti. */
  undo(ref: SessionRef): Promise<ChairSession> {
    return this.mutate(ref, (s, now) => undo(s, ref, now), false)
  }

  /** Ripristina l'ultima operazione annullata. */
  redo(ref: SessionRef): Promise<ChairSession> {
    return this.mutate(ref, (s, now) => redo(s, ref, now), false)
  }

  /**
   * Ascolta i cambiamenti della seduta `visitId`. Restituisce la funzione per smettere di ascoltare.
   * L'ascoltatore è chiamato in modo sincrono dopo il salvataggio; le sue eccezioni sono ignorate.
   */
  subscribe(visitId: string, listener: ChairListener): () => void {
    let set = this.listeners.get(visitId)
    if (!set) {
      set = new Set()
      this.listeners.set(visitId, set)
    }
    set.add(listener)
    return () => {
      const cur = this.listeners.get(visitId)
      if (!cur) return
      cur.delete(listener)
      if (cur.size === 0) this.listeners.delete(visitId)
    }
  }

  // ------------------------------------------------------------------ appunti

  /** Comandi sugli appunti. Ognuno restituisce l'appunto (o la seduta, per il riordino) dopo il comando. */
  readonly segments = {
    /**
     * Aggiunge un appunto. Passare un `id` stabile per pressione rende la doppia pressione innocua.
     * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | seduta-in-pausa (voce) | testo-vuoto | id-duplicato
     */
    add: (ref: SessionRef, input: AddSegmentInput): Promise<ChairSegment> => {
      const id = input.id ?? this.newId()
      return this.mutateSegment(ref, id, (s, now) => addSegment(s, ref, { ...input, id }, now))
    },
    /**
     * Modifica a mano il testo (stringa o {@link EditSegmentInput}).
     * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | appunto-inesistente | testo-vuoto
     */
    update: (ref: SessionRef, id: string, input: string | EditSegmentInput): Promise<ChairSegment> => {
      const edit = typeof input === 'string' ? { text: input } : input
      return this.mutateSegment(ref, id, (s, now) => editSegment(s, ref, id, edit, now))
    },
    /**
     * Corregge con una nuova dettatura (la versione precedente resta in `versions`).
     * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | seduta-in-pausa | appunto-inesistente | testo-vuoto
     */
    redictate: (ref: SessionRef, id: string, input: RedictateInput): Promise<ChairSegment> =>
      this.mutateSegment(ref, id, (s, now) => redictateSegment(s, ref, id, input, now)),
    /**
     * Sposta nel cestino. @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | appunto-inesistente
     */
    remove: (ref: SessionRef, id: string): Promise<ChairSegment> =>
      this.mutateSegment(ref, id, (s, now) => removeSegment(s, ref, id, now)),
    /**
     * Ripristina dal cestino. @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | appunto-inesistente
     */
    restore: (ref: SessionRef, id: string): Promise<ChairSegment> =>
      this.mutateSegment(ref, id, (s, now) => restoreSegment(s, ref, id, now)),
    /**
     * Riordina: `ids` = permutazione completa degli id attivi.
     * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | ordine-non-valido
     */
    reorder: (ref: SessionRef, ids: readonly string[]): Promise<ChairSession> =>
      this.mutate(ref, (s, now) => reorderSegments(s, ref, ids, now), false),
    /**
     * Riclassifica: 'clinico' ⇄ 'personale' ("Solo personale"). Annullabile; stessa visibilità = nessun effetto.
     * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | appunto-inesistente
     */
    setVisibility: (ref: SessionRef, id: string, visibility: Visibility): Promise<ChairSegment> =>
      this.mutateSegment(ref, id, (s, now) => setSegmentVisibility(s, ref, id, visibility, now)),
  }

  // ------------------------------------------------------------------ dettatura

  /**
   * Apre una corsa di dettatura legata alla seduta `{ visitId, patientId }` e restituisce il suo `runId`, da
   * passare al controller di dettatura. Una sola corsa attiva per volta: la precedente viene chiusa, ma i suoi
   * risultati in ritardo continuano ad andare alla SUA seduta.
   * @throws ChairError seduta-inesistente | paziente-diverso | seduta-in-pausa | seduta-chiusa
   */
  async beginDictation(visitId: string, patientId: string, options: DictationRunOptions = {}): Promise<string> {
    const visibility = runVisibility(options)
    this.runOrder += 1
    const order = this.runOrder
    const runId = this.newId()
    await this.exclusive(visitId, async () => {
      const s = await this.load(visitId)
      if (s.patientId !== patientId) throw new ChairError('paziente-diverso', 'Il paziente non coincide con la seduta.')
      if (s.status === 'chiusa') throw new ChairError('seduta-chiusa', 'La seduta è chiusa.')
      if (s.status === 'in-pausa') throw new ChairError('seduta-in-pausa', 'La seduta è in pausa.')
    })
    this.registerRun(runId, visitId, patientId, order, visibility)
    return runId
  }

  /**
   * Revisione finale #5 — come {@link beginDictation} ma SINCRONA: restituisce subito il `runId`, così la UI
   * può chiamare `controller.start({ runId, engine })` nello stesso tocco, senza `await` (Safari online
   * rifiuta `recognizer.start()` fuori dal gesto). Non controlla la seduta: lo stato (pausa, chiusa, paziente,
   * esistenza) viene verificato a ogni consegna, e deliverDictation restituisce il rifiuto CON il testo.
   * Sequenza consigliata nel tocco: `const runId = m.beginDictationSync(visitId, patientId);
   * void controller.start({ runId, engine })` (vedi FASE1-CONTRATTO.md, "Revisione finale").
   */
  beginDictationSync(visitId: string, patientId: string, options: DictationRunOptions = {}): string {
    const visibility = runVisibility(options)
    this.runOrder += 1
    const runId = this.newId()
    this.registerRun(runId, visitId, patientId, this.runOrder, visibility)
    return runId
  }

  private registerRun(runId: string, visitId: string, patientId: string, order: number, visibility: Visibility): void {
    const now = this.now()
    const run: RunState = { runId, visitId, patientId, startedAt: now, order, delivered: new Map(), visibility }
    const cur = this.currentRunId ? this.runs.get(this.currentRunId) : undefined
    if (!cur || cur.order < order) {
      if (cur && cur.endedAt === undefined) cur.endedAt = now
      this.currentRunId = runId
    } else {
      // Una beginDictation più recente è già terminata: questa nasce già chiusa.
      run.endedAt = now
    }
    this.runs.set(runId, run)
    this.evictRuns()
  }

  /** Chiude la corsa (idempotente; runId sconosciuto: nessun effetto). I risultati in ritardo restano accettati. */
  endDictation(runId: string): void {
    const run = this.runs.get(runId)
    if (!run) return
    if (run.endedAt === undefined) run.endedAt = this.now()
    if (this.currentRunId === runId) this.currentRunId = undefined
  }

  /** La corsa attiva, se c'è (copia). */
  activeRun(): DictationRun | undefined {
    const r = this.currentRunId ? this.runs.get(this.currentRunId) : undefined
    return r ? publicRun(r) : undefined
  }

  /** Una corsa nota (attiva o chiusa), se è ancora ricordata (copia). */
  getRun(runId: string): DictationRun | undefined {
    const r = this.runs.get(runId)
    return r ? publicRun(r) : undefined
  }

  private evictRuns(): void {
    if (this.runs.size <= this.maxRuns) return
    for (const id of this.runs.keys()) {
      if (this.runs.size <= this.maxRuns) break
      if (id !== this.currentRunId) this.runs.delete(id)
    }
  }

  /**
   * Consegna un risultato di dettatura alla seduta della SUA corsa (`result.runId`), mai a quella aperta al momento.
   * Non lancia MAI (revisione finale #2): restituisce un rifiuto con il testo (corsa sconosciuta, seduta in pausa
   * o chiusa, seduta sparita, paziente diverso, testo vuoto, e `errore-salvataggio` se il repository lancia un
   * errore qualsiasi), così la UI può proporlo all'igienista e niente va perso. La UI DEVE mostrare ogni esito
   * `ok: false` (il testo è in `text`).
   * Lo stesso risultato consegnato due volte (stessa corsa, stesso `at`, testo e `incomplete`) crea un solo appunto.
   * Sorgente: vedi {@link sourceForDictation}; `engine`, `processing` e `incomplete` restano sull'appunto.
   */
  async deliverDictation(result: DictationResult): Promise<DeliveryOutcome> {
    const reject = (code: ChairErrorCode, message: string, run?: RunState, error?: unknown): DeliveryOutcome => ({
      ok: false,
      code,
      message,
      text: result.text,
      result,
      visibility: run ? run.visibility : 'personale',
      ...(run ? { visitId: run.visitId, patientId: run.patientId } : {}),
      ...(error !== undefined ? { error } : {}),
    })
    const run = this.runs.get(result.runId)
    if (!run) return reject('corsa-sconosciuta', 'Risultato di una corsa di dettatura sconosciuta.')
    const key = `${result.at}|${result.incomplete ? 1 : 0}|${result.text}`
    const ref: SessionRef = { visitId: run.visitId, patientId: run.patientId }
    try {
      return await this.exclusive(run.visitId, async (): Promise<DeliveryOutcome> => {
        const p = this.pending.get(run.visitId)
        const base = p ? p.base : await this.repo.get(run.visitId)
        const s = p ? p.state : base
        if (!s) throw new ChairError('seduta-inesistente', `Nessuna seduta per la visita ${run.visitId}.`)
        const prevId = run.delivered.get(key)
        const prev = prevId ? findSegment(s, prevId) : undefined
        if (prev) return { ok: true, ...ref, segment: prev, duplicate: true }
        const id = this.newId()
        const cmd: Cmd = (x, now) =>
          addSegment(
            x,
            ref,
            {
              id,
              text: result.text,
              source: sourceForDictation(result),
              engine: result.engine,
              processing: result.processing,
              incomplete: result.incomplete,
              visibility: run.visibility,
            },
            now,
          )
        // Il risultato NON resta in memoria se il salvataggio fallisce: torna alla UI col testo (nessun doppione
        // quando la UI lo ripropone). Un eventuale stato in sospeso precedente resta in sospeso. Se un'altra scheda
        // ha scritto nel frattempo, l'aggiunta viene riapplicata sullo stato nuovo.
        const next = await this.persist(run.visitId, cmd(s, this.now()), base, [...(p?.ops ?? []), { cmd, safe: true }], false)
        run.delivered.set(key, id)
        this.notify(next)
        return { ok: true, ...ref, segment: findSegment(next, id) as ChairSegment, duplicate: false }
      })
    } catch (e) {
      if (e instanceof ChairError && e.code === 'errore-salvataggio' && (e as { cause?: unknown }).cause !== undefined) {
        return reject('errore-salvataggio', 'Il risultato non è stato salvato: il testo va riproposto.', run, (e as { cause?: unknown }).cause)
      }
      if (e instanceof ChairError) return reject(e.code, e.message, run)
      return reject('errore-salvataggio', 'Il risultato non è stato salvato: il testo va riproposto.', run, e)
    }
  }
}

function publicRun(r: RunState): DictationRun {
  return {
    runId: r.runId,
    visitId: r.visitId,
    patientId: r.patientId,
    startedAt: r.startedAt,
    visibility: r.visibility,
    ...(r.endedAt !== undefined ? { endedAt: r.endedAt } : {}),
  }
}

function runVisibility(options: DictationRunOptions): Visibility {
  const v = options.visibility ?? 'clinico'
  if (v !== 'clinico' && v !== 'personale') throw new Error(`Visibilità non valida: ${String(v)}`)
  return v
}
