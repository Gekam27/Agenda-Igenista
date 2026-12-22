/**
 * In poltrona v2, Fase 3 — ChairComposer: la facciata ASINCRONA del motore di riorganizzazione per la UI (Codex).
 *
 * Contratto: docs/in-poltrona/FASI2-3-CONTRATTO.md ("Fase 3" e "Fase 3 — come è stata implementata").
 * In futuro esposto come `store.chair.compose / draft.* / approve / amend / applyField / outputs / approvalStatus`.
 *
 * - Legge le sedute dal ChairSessionManager (o qualunque `{ get(visitId) }`), salva le versioni di bozza nel
 *   ChairDraftRepository della Fase 2 (solo locale, cifrato) e scrive la nota approvata nella visita con
 *   `store.visits.save` (payload cifrato, sincronizzato come la visita).
 * - Ogni comando riceve `{ visitId, patientId }`: paziente diverso → `paziente-diverso`. Tutti i comandi di una
 *   visita passano da una coda: mai intrecciati.
 * - I comandi sulla bozza ricevono anche `draftId` = la versione che la UI sta mostrando: se nel frattempo la bozza
 *   è cambiata (altra scheda, doppio tocco) → `bozza-non-corrente`, niente modificato.
 * - Errori: `DraftError` (types.ts) con codice stabile; gli errori dell'archivio (es. `ChairError('spazio-insufficiente')`)
 *   passano invariati: niente è stato scritto.
 *
 * Nessun tipo DOM: compila con tsconfig.sw.
 */
import type { ConflictView, Visit } from '../../../data/types'
import type { ChairDraftRepository, ChairDraftVersion } from '../drafts'
import type { ChairSession, SessionRef } from '../session'
import { clinicalLines, buildApprovedNote, computeApprovalStatus, notesDiverge, visitWithApproval } from './approve'
import {
  addItem,
  clinicalFingerprint,
  composeDraft,
  confirmItem,
  editItem,
  inputFingerprint,
  markApproved,
  moveItem,
  pendingReview,
  redoDraft,
  removeItem,
  restoreItem,
  segmentsForOrganize,
  setFieldConfirmed,
  undoDraft,
} from './draft'
import { ENGINE, type OrganizeSegment } from './engine'
import { draftFieldProposals } from './fields'
import { nordicOutputs } from './outputs'
import {
  DraftError,
  PROPOSABLE_FIELDS,
  type ApprovalStatus,
  type ApprovedNote,
  type AppliedField,
  type ChairDraft,
  type FieldProposal,
  type NordicOutputs,
  type ProposableField,
  type Section,
} from './types'
import { validateDraft } from './validate'

/** Dove leggere le sedute: il ChairSessionManager va bene così com'è. */
export interface ChairSessionSource {
  get(visitId: string): Promise<ChairSession | undefined>
}

/** Le visite dello store (DataStore.visits): servono solo get e save. */
export interface VisitWriter {
  get(id: string): Promise<Visit | undefined>
  save(visit: Visit): Promise<Visit>
}

export interface ChairComposerDeps {
  sessions: ChairSessionSource
  /** Archivio delle versioni di bozza della Fase 2 (`openChairPersistence(store).drafts`, o in memoria nei test). */
  drafts: ChairDraftRepository
  visits: VisitWriter
  /**
   * Facoltativo (DataStore.conflicts): le copie dei conflitti sulla visita servono a dare a una nuova approvazione un
   * numero di versione mai usato (anche da una nota approvata su un altro dispositivo e persa in un conflitto).
   */
  conflicts?: { list(opts?: { includeResolved?: boolean }): Promise<ConflictView[]> }
  /** Predefinito Date.now. */
  now?: () => number
  /** Predefinito crypto.randomUUID. */
  newId?: () => string
}

/** Opzioni dell'approvazione. */
export interface ApproveOptions {
  /** Campi strutturati proposti da applicare alla visita (oltre a quelli già confermati sulla bozza). */
  applyFields?: ProposableField[]
  /** Motivo, per una nuova approvazione quando la visita ne ha già una (diventa `amendReason`). */
  reason?: string
}

let fallback = 0
function defaultNewId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  fallback += 1
  return `cd-${Date.now().toString(36)}-${fallback.toString(36)}`
}

function toDraft(row: ChairDraftVersion): ChairDraft {
  const p = row.payload as ChairDraft
  return { ...p, id: row.id, version: row.version, visitId: row.visitId, patientId: row.patientId, status: row.status as ChairDraft['status'] }
}

/**
 * Facciata del motore di riorganizzazione. Vedi la documentazione del modulo e il contratto per il collegamento.
 */
export class ChairComposer {
  private readonly sessions: ChairSessionSource
  private readonly drafts: ChairDraftRepository
  private readonly visits: VisitWriter
  private readonly conflicts: ChairComposerDeps['conflicts']
  private readonly now: () => number
  private readonly newId: () => string
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(deps: ChairComposerDeps) {
    this.sessions = deps.sessions
    this.drafts = deps.drafts
    this.visits = deps.visits
    this.conflicts = deps.conflicts
    this.now = deps.now ?? (() => Date.now())
    this.newId = deps.newId ?? defaultNewId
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
    return run
  }

  private ctx() {
    return { id: this.newId(), now: this.now() }
  }

  private async session(ref: SessionRef): Promise<ChairSession> {
    const s = await this.sessions.get(ref.visitId)
    if (!s) throw new DraftError('seduta-inesistente', `Nessuna seduta per la visita ${ref.visitId}.`)
    if (s.patientId !== ref.patientId) throw new DraftError('paziente-diverso', 'La seduta appartiene a un altro paziente.')
    return s
  }

  private async optionalSegs(ref: SessionRef): Promise<OrganizeSegment[] | undefined> {
    const s = await this.sessions.get(ref.visitId)
    if (!s) return undefined
    if (s.patientId !== ref.patientId) throw new DraftError('paziente-diverso', 'La seduta appartiene a un altro paziente.')
    return segmentsForOrganize(s)
  }

  private async head(ref: SessionRef): Promise<ChairDraft | undefined> {
    const row = await this.drafts.head(ref)
    return row ? toDraft(row) : undefined
  }

  private async save(ref: SessionRef, draft: ChairDraft, parentRowId: string | undefined): Promise<ChairDraft> {
    const row = await this.drafts.save(ref, { id: draft.id, ...(parentRowId ? { parentId: parentRowId } : {}), status: draft.status, payload: draft })
    return toDraft(row)
  }

  private async visit(ref: SessionRef): Promise<Visit> {
    const v = await this.visits.get(ref.visitId)
    if (!v) throw new DraftError('visita-inesistente', `Visita ${ref.visitId} inesistente.`)
    if (v.patientId !== ref.patientId) throw new DraftError('paziente-diverso', 'La visita appartiene a un altro paziente.')
    return v
  }

  // ------------------------------------------------------------------ bozza

  /**
   * Compone (o ricompone) la bozza dagli appunti attivi della seduta con il motore L1. Nuova versione solo se gli
   * appunti sono cambiati dall'ultima composizione (altrimenti restituisce la bozza corrente). Le modifiche manuali
   * restano (vedi `composeDraft`).
   * @throws DraftError seduta-inesistente | paziente-diverso | validazione-bozza-fallita (con `details`)
   */
  compose(ref: SessionRef): Promise<ChairDraft> {
    return this.exclusive(ref.visitId, async () => {
      const s = await this.session(ref)
      const segs = segmentsForOrganize(s)
      const head = await this.head(ref)
      if (head && head.inputFingerprint === inputFingerprint(segs) && head.engine.version === ENGINE.version) return head
      const draft = composeDraft(s, segs, head, this.ctx())
      return this.save(ref, draft, head?.id)
    })
  }

  /** La bozza corrente (testa), o undefined se non è mai stata composta. */
  current(ref: SessionRef): Promise<ChairDraft | undefined> {
    return this.exclusive(ref.visitId, () => this.head(ref))
  }

  /** Tutte le versioni della bozza, dalla prima. */
  versions(ref: SessionRef): Promise<ChairDraft[]> {
    return this.exclusive(ref.visitId, async () => (await this.drafts.list(ref)).map(toDraft))
  }

  /**
   * true se la bozza corrente non corrisponde più agli appunti (va ricomposta prima di approvare).
   * false se non c'è bozza o seduta.
   */
  isStale(ref: SessionRef): Promise<boolean> {
    return this.exclusive(ref.visitId, async () => {
      const head = await this.head(ref)
      const segs = await this.optionalSegs(ref)
      return !!head && !!segs && head.inputFingerprint !== inputFingerprint(segs)
    })
  }

  /** Voci da controllare prima dell'approvazione (contraddizioni, correzioni, dubbi, da classificare, fonti cambiate). */
  async pendingReview(ref: SessionRef): Promise<string[]> {
    const head = await this.current(ref)
    return head ? pendingReview(head).map((i) => i.id) : []
  }

  private edit(ref: SessionRef, draftId: string, fn: (head: ChairDraft, ctx: { id: string; now: number }, segs: OrganizeSegment[] | undefined) => ChairDraft): Promise<ChairDraft> {
    return this.exclusive(ref.visitId, async () => {
      const head = await this.head(ref)
      if (!head) throw new DraftError('bozza-inesistente', 'Nessuna bozza per questa visita: componi prima.')
      if (head.patientId !== ref.patientId) throw new DraftError('paziente-diverso', 'La bozza appartiene a un altro paziente.')
      if (head.id !== draftId) throw new DraftError('bozza-non-corrente', 'La bozza è cambiata nel frattempo: ricarica la versione corrente.')
      const segs = await this.optionalSegs(ref)
      const live = segs && head.inputFingerprint === inputFingerprint(segs) ? segs : undefined
      const next = fn(head, this.ctx(), live)
      if (next === head) return head
      return this.save(ref, next, head.id)
    })
  }

  /** Comandi sulla bozza. Ognuno crea una nuova versione (annullabile) e restituisce la bozza aggiornata. */
  readonly draft = {
    /**
     * Sposta una voce in un'altra sezione (diventa 'utente'). Mai tra `personali` e sezioni cliniche.
     * @throws DraftError bozza-inesistente | bozza-non-corrente | voce-inesistente | sezione-non-valida | voce-personale
     */
    moveItem: (ref: SessionRef, draftId: string, itemId: string, section: Section) =>
      this.edit(ref, draftId, (h, c, s) => moveItem(h, itemId, section, c, s)),
    /**
     * Modifica a mano il testo di una voce (origin 'utente'; l'originale resta in `originalText` e nelle fonti).
     * @throws DraftError bozza-inesistente | bozza-non-corrente | voce-inesistente | testo-vuoto
     */
    editItem: (ref: SessionRef, draftId: string, itemId: string, text: string) => this.edit(ref, draftId, (h, c, s) => editItem(h, itemId, text, c, s)),
    /**
     * Aggiunge una voce scritta a mano. In `personali` resta personale (mai verso terzi).
     * @throws DraftError bozza-inesistente | bozza-non-corrente | sezione-non-valida | testo-vuoto
     */
    addItem: (ref: SessionRef, draftId: string, input: { section: Section; text: string }) =>
      this.edit(ref, draftId, (h, c, s) => addItem(h, { ...input, id: `u-${c.id}` }, c, s)),
    /** Esclude una voce dalla nota (resta tracciata, si può rimettere con restoreItem). */
    removeItem: (ref: SessionRef, draftId: string, itemId: string) => this.edit(ref, draftId, (h, c, s) => removeItem(h, itemId, c, s)),
    /** Rimette una voce esclusa. */
    restoreItem: (ref: SessionRef, draftId: string, itemId: string) => this.edit(ref, draftId, (h, c, s) => restoreItem(h, itemId, c, s)),
    /** Conferma una voce da controllare lasciandola com'è (contraddizione, correzione, dubbio, da classificare). */
    confirmItem: (ref: SessionRef, draftId: string, itemId: string) => this.edit(ref, draftId, (h, c, s) => confirmItem(h, itemId, c, s)),
    /**
     * Conferma (o toglie la conferma a) un campo strutturato proposto: sarà scritto nella visita all'approvazione.
     * @throws DraftError campo-non-proposto se il campo non è proposto dalla bozza
     */
    confirmField: (ref: SessionRef, draftId: string, field: ProposableField, confirmed = true) =>
      this.exclusive(ref.visitId, async () => {
        const v = await this.visit(ref)
        const head = await this.head(ref)
        if (confirmed && head && !draftFieldProposals(head, v.date).some((p) => p.field === field)) {
          throw new DraftError('campo-non-proposto', `Il campo ${field} non è proposto da questa bozza.`)
        }
        return undefined
      }).then(() => this.edit(ref, draftId, (h, c, s) => setFieldConfirmed(h, field, confirmed, c, s))),
    /** Annulla l'ultima modifica della bozza (nuova versione con il contenuto precedente). @throws DraftError niente-da-annullare */
    undo: (ref: SessionRef) => this.navigate(ref, 'undo'),
    /** Ripristina la modifica annullata. @throws DraftError niente-da-ripristinare */
    redo: (ref: SessionRef) => this.navigate(ref, 'redo'),
  }

  private navigate(ref: SessionRef, dir: 'undo' | 'redo'): Promise<ChairDraft> {
    return this.exclusive(ref.visitId, async () => {
      const head = await this.head(ref)
      if (!head) throw new DraftError(dir === 'undo' ? 'niente-da-annullare' : 'niente-da-ripristinare', 'Nessuna bozza.')
      const all = new Map((await this.drafts.list(ref)).map((r) => [r.id, toDraft(r)]))
      const byId = (id: string) => all.get(id)
      const next = dir === 'undo' ? undoDraft(head, byId, this.ctx()) : redoDraft(head, byId, this.ctx())
      return this.save(ref, next, head.id)
    })
  }

  // ------------------------------------------------------------------ campi strutturati

  /** Proposte di campi strutturati della bozza corrente (con la data della visita per il richiamo). */
  fieldProposals(ref: SessionRef): Promise<FieldProposal[]> {
    return this.exclusive(ref.visitId, async () => {
      const head = await this.head(ref)
      if (!head) return []
      const v = await this.visit(ref)
      return draftFieldProposals(head, v.date)
    })
  }

  // ------------------------------------------------------------------ approvazione

  /**
   * Approvazione ESPLICITA della bozza `draftId` (deve essere la corrente e corrispondere agli appunti attuali).
   * Scrive nella visita: `approvedNote` (solo sezioni cliniche), `notes` = testo approvato (il testo di prima va in
   * notesHistory), i campi strutturati confermati. Se la visita ha già una nota approvata, questa è una nuova versione
   * (`amends`). I promemoria personali restano solo nella bozza locale.
   * @throws DraftError bozza-inesistente | bozza-non-corrente | bozza-obsoleta (ricomporre) | validazione-bozza-fallita |
   *   revisione-incompleta (`details` = id delle voci da controllare) | niente-da-approvare | visita-inesistente |
   *   campo-non-proposto | paziente-diverso
   */
  approve(ref: SessionRef, draftId: string, opts: ApproveOptions = {}): Promise<ApprovedNote> {
    return this.exclusive(ref.visitId, () => this.doApprove(ref, draftId, opts))
  }

  /**
   * Rettifica dopo l'approvazione: approva la bozza corrente (modificata) come nuova versione con `amends` e motivo.
   * @throws DraftError nessuna-approvazione | motivo-mancante | come approve
   */
  amend(ref: SessionRef, draftId: string, reason: string): Promise<ApprovedNote> {
    return this.exclusive(ref.visitId, async () => {
      const r = typeof reason === 'string' ? reason.trim() : ''
      if (!r) throw new DraftError('motivo-mancante', 'Una rettifica richiede un motivo.')
      const v = await this.visit(ref)
      if (!v.approvedNote) throw new DraftError('nessuna-approvazione', 'Non c\'è una nota approvata da rettificare.')
      return this.doApprove(ref, draftId, { reason: r })
    })
  }

  private async doApprove(ref: SessionRef, draftId: string, opts: ApproveOptions): Promise<ApprovedNote> {
    const head = await this.head(ref)
    if (!head) throw new DraftError('bozza-inesistente', 'Nessuna bozza da approvare.')
    if (head.id !== draftId) throw new DraftError('bozza-non-corrente', 'La bozza è cambiata nel frattempo: ricarica la versione corrente.')
    const s = await this.session(ref)
    const segs = segmentsForOrganize(s)
    if (head.inputFingerprint !== inputFingerprint(segs)) throw new DraftError('bozza-obsoleta', 'Gli appunti sono cambiati: ricomponi la bozza prima di approvare.')
    const check = validateDraft(segs, head.items)
    if (!check.ok) throw new DraftError('validazione-bozza-fallita', 'La bozza non supera il validatore.', check.errors)
    const pending = pendingReview(head)
    if (pending.length) throw new DraftError('revisione-incompleta', 'Ci sono voci da controllare prima di approvare.', pending.map((i) => i.id))
    if (!clinicalLines(head).length) throw new DraftError('niente-da-approvare', 'La bozza non ha voci cliniche da approvare.')
    const visit = await this.visit(ref)
    const at = new Date(this.now()).toISOString()
    const wanted = [...new Set([...head.confirmedFields, ...(opts.applyFields ?? [])])].filter((f) => PROPOSABLE_FIELDS.includes(f))
    const proposals = draftFieldProposals(head, visit.date)
    const applied: AppliedField[] = []
    for (const f of wanted) {
      const p = proposals.find((x) => x.field === f)
      if (!p) throw new DraftError('campo-non-proposto', `Il campo ${f} non è proposto da questa bozza.`)
      applied.push({ field: f, value: p.value, at })
    }
    // doppia pressione: stessa nota, stessi appunti, nessun campo nuovo → la nota già approvata, niente scritto
    const prev = visit.approvedNote
    if (
      prev &&
      !opts.reason &&
      prev.sourceFingerprint === clinicalFingerprint(segs) &&
      !notesDiverge(prev, visit.notes ?? '') &&
      JSON.stringify(prev.sections) === JSON.stringify(clinicalLines(head)) &&
      applied.every((a) => prev.appliedFields.some((f) => f.field === a.field && String(f.value) === String(a.value)))
    ) {
      return prev
    }
    const ctx = this.ctx()
    const approvedDraft = markApproved(head, ctx)
    const savedDraft = await this.save(ref, approvedDraft, head.id)
    const note = buildApprovedNote({
      draft: savedDraft,
      knownVersions: await this.knownVersions(ref.visitId),
      segs,
      previous: visit.approvedNote,
      approvedAt: at,
      appliedFields: applied,
      ...(visit.approvedNote ? { amendReason: opts.reason ?? 'Nuova approvazione dopo modifiche' } : {}),
    })
    try {
      await this.visits.save(visitWithApproval(visit, note, applied))
    } catch (e) {
      // la visita non è cambiata: la versione 'approvata' non vale
      await this.drafts.setStatus(ref, savedDraft.id, 'scartata').catch(() => undefined)
      throw e
    }
    return note
  }

  /** Versioni di nota approvata viste nelle copie dei conflitti della visita (mai riusate). */
  private async knownVersions(visitId: string): Promise<number[]> {
    if (!this.conflicts) return []
    try {
      const list = await this.conflicts.list({ includeResolved: true })
      const out: number[] = []
      for (const c of list) {
        if (c.tbl !== 'visits' || c.recordId !== visitId) continue
        const v = (c.lost as { approvedNote?: { version?: unknown } } | undefined)?.approvedNote?.version
        if (typeof v === 'number' && Number.isFinite(v)) out.push(v)
      }
      return out
    } catch {
      return []
    }
  }

  /**
   * Applica alla visita un campo strutturato proposto dalla bozza APPROVATA (conferma esplicita, uno per volta).
   * Idempotente. @throws DraftError nessuna-approvazione | campo-non-proposto | visita-inesistente | paziente-diverso
   */
  applyField(ref: SessionRef, field: ProposableField): Promise<AppliedField> {
    return this.exclusive(ref.visitId, async () => {
      const v = await this.visit(ref)
      const note = v.approvedNote
      if (!note) throw new DraftError('nessuna-approvazione', 'Prima approva la nota.')
      const row = await this.drafts.get(ref, note.fromDraftId)
      const proposals = row ? draftFieldProposals(toDraft(row), v.date) : []
      const p = proposals.find((x) => x.field === field)
      if (!p) throw new DraftError('campo-non-proposto', `Il campo ${field} non è proposto dalla nota approvata.`)
      const existing = note.appliedFields.find((f) => f.field === field && String(f.value) === String(p.value))
      if (existing) return existing
      const af: AppliedField = { field, value: p.value, at: new Date(this.now()).toISOString() }
      const nextNote: ApprovedNote = { ...note, appliedFields: [...note.appliedFields.filter((f) => f.field !== field), af] }
      const next: Visit = { ...v, approvedNote: nextNote }
      if (field === 'plaqueIndex' || field === 'bleedingIndex') next[field] = Number(p.value)
      else next[field] = String(p.value)
      await this.visits.save(next)
      return af
    })
  }

  /** Stato dell'approvazione (calcolato: mai salvato). Funziona anche senza seduta sul dispositivo. */
  approvalStatus(ref: SessionRef): Promise<ApprovalStatus> {
    return this.exclusive(ref.visitId, async () => {
      const v = await this.visit(ref)
      const segs = await this.optionalSegs(ref)
      const head = await this.head(ref)
      return computeApprovalStatus(v.approvedNote, segs, head, v.notes ?? '')
    })
  }

  /**
   * Output separati per Nordic Clinical dalla nota approvata (undefined se non c'è). `promemoriaPersonali` arriva
   * solo dalla bozza approvata locale: SOLO per l'igienista, mai verso terzi.
   */
  outputs(ref: SessionRef): Promise<NordicOutputs | undefined> {
    return this.exclusive(ref.visitId, async () => {
      const v = await this.visit(ref)
      if (!v.approvedNote) return undefined
      const row = await this.drafts.get(ref, v.approvedNote.fromDraftId)
      return nordicOutputs(v.approvedNote, row ? toDraft(row) : undefined, v.notes ?? '')
    })
  }

  /** Cancella tutte le versioni di bozza della visita (la nota approvata nella visita resta). Restituisce quante erano. */
  discard(ref: SessionRef): Promise<number> {
    return this.exclusive(ref.visitId, () => this.drafts.deleteAll(ref))
  }
}

/**
 * Collegamento standard per la UI: il manager e le bozze della Fase 2 (`openChairPersistence(store)`) e le visite
 * dello store. Equivale a `new ChairComposer({ sessions: cp.manager, drafts: cp.drafts, visits: store.visits })`.
 */
export function openChairComposer(
  cp: { manager: ChairSessionSource; drafts: ChairDraftRepository },
  store: { visits: VisitWriter; conflicts?: ChairComposerDeps['conflicts'] },
  deps: Pick<ChairComposerDeps, 'now' | 'newId'> = {},
): ChairComposer {
  return new ChairComposer({ sessions: cp.manager, drafts: cp.drafts, visits: store.visits, ...(store.conflicts ? { conflicts: store.conflicts } : {}), ...deps })
}
