/**
 * In poltrona v2, Fase 3 — bozza versionata: composizione, ricomposizione con modifiche manuali preservate,
 * comandi sulle voci, annulla/ripristina tra versioni. Funzioni PURE: ogni comando restituisce una NUOVA versione
 * (`version + 1`, `parentId` = versione di partenza); `id` e `now` li passa il chiamante (ChairComposer).
 *
 * Contratto: docs/in-poltrona/FASI2-3-CONTRATTO.md, Fase 3 punti 2, 3, 5.
 */
import { activeSegments, type ChairSession } from '../session'
import { draftWarnings, ENGINE, markRelations, organizeItems, sortItems, type OrganizeSegment } from './engine'
import { sha256Hex } from './sha256'
import { DraftError, isSection, type ChairDraft, type DraftChange, type DraftItem, type ProposableField, type Section } from './types'
import { validateDraft } from './validate'

/** Gli appunti ATTIVI della seduta come li vede il motore (clinici e personali), in ordine. */
export function segmentsForOrganize(session: ChairSession): OrganizeSegment[] {
  return activeSegments(session).map((s) => ({
    id: s.id,
    text: s.text,
    version: s.versions.length - 1,
    visibility: s.visibility === 'clinico' ? 'clinico' : 'personale',
  }))
}

/** Impronta di tutti gli appunti attivi (testo, versione, visibilità, ordine). */
export function inputFingerprint(segs: readonly OrganizeSegment[]): string {
  return sha256Hex(JSON.stringify(segs.map((s) => [s.id, s.version, s.visibility, s.text])))
}

/** Impronta dei soli appunti CLINICI attivi in ordine (va nella ApprovedNote: i personali non la cambiano). */
export function clinicalFingerprint(segs: readonly OrganizeSegment[]): string {
  return sha256Hex(JSON.stringify(segs.filter((s) => s.visibility === 'clinico').map((s) => [s.id, s.version, s.text])))
}

/** Flag che richiedono una revisione esplicita prima dell'approvazione (§9.2 invariante 4). */
const REVIEW_FLAGS = new Set(['contraddizione', 'correzione', 'ambiguo', 'non_classificato', 'fonte-cambiata'])

/** Voci cliniche non escluse che vanno controllate (confermate, modificate o spostate) prima di approvare. */
export function pendingReview(draft: Pick<ChairDraft, 'items'>): DraftItem[] {
  return draft.items.filter(
    (i) => !i.excluded && i.section !== 'personali' && !i.reviewed && (i.section === 'da_classificare' || i.flags.some((f) => REVIEW_FLAGS.has(f.kind))),
  )
}

function statusFor(items: DraftItem[], valid: boolean): ChairDraft['status'] {
  return valid && pendingReview({ items }).length === 0 ? 'pronta' : 'in_corso'
}

interface Ctx {
  id: string
  now: number
}

function overlaps(a: DraftItem['sources'][number], b: DraftItem['sources'][number]): boolean {
  return a.segmentId === b.segmentId && a.segmentVersion === b.segmentVersion && a.span[0] < b.span[1] && b.span[0] < a.span[1]
}

/**
 * Compone (o ricompone) la bozza dagli appunti attivi. Con `prev`:
 * - le voci 'utente' restano: se le loro fonti sono invariate, il motore non rigenera voci sugli stessi span;
 *   se un appunto alla base è cambiato (testo, versione, visibilità, cestino) la voce resta con il flag
 *   `fonte-cambiata` e va ricontrollata; se l'appunto è diventato personale la voce va in `personali`;
 * - le voci del motore invariate conservano la revisione già fatta;
 * - i campi confermati restano confermati.
 * Lancia DraftError('validazione-bozza-fallita') se il validatore rifiuta il risultato (nessuna bozza parziale).
 */
export function composeDraft(
  session: Pick<ChairSession, 'visitId' | 'patientId'> & { segments: ChairSession['segments'] },
  segs: readonly OrganizeSegment[],
  prev: ChairDraft | undefined,
  ctx: Ctx,
): ChairDraft {
  const live = new Map(segs.map((s) => [s.id, s]))
  const liveVersion = (id: string) => live.get(id)?.version
  const fresh = organizeItems(segs)
  const kept: DraftItem[] = []
  const prevReviewed = new Set<string>()
  for (const it of prev?.items ?? []) {
    if (it.origin === 'regola') {
      if (it.reviewed) prevReviewed.add(it.id)
      continue
    }
    const changed = it.sources.some((s) => {
      const cur = live.get(s.segmentId)
      // La visibilità può cambiare senza una nuova versione (due copie unite: nel dubbio personale).
      return !cur || cur.version !== s.segmentVersion || (cur.visibility === 'personale' && it.section !== 'personali')
    })
    if (!changed) {
      kept.push(it)
      continue
    }
    const next: DraftItem = { ...it, flags: it.flags.some((f) => f.kind === 'fonte-cambiata') ? it.flags : [...it.flags, { kind: 'fonte-cambiata' }], reviewed: false }
    delete next.proposedField
    // un appunto diventato personale non lascia il suo testo (anche modificato) in una sezione clinica
    const nowPersonal = it.sources.some((s) => live.get(s.segmentId)?.visibility === 'personale')
    if (nowPersonal && next.section !== 'personali') {
      next.section = 'personali'
      next.visibility = 'personale'
    }
    // un appunto cancellato o diventato personale: le fonti cliniche restano solo come riferimento storico
    kept.push(next)
  }
  const keptLiveSources = kept.flatMap((k) => k.sources.filter((s) => liveVersion(s.segmentId) === s.segmentVersion))
  const keptIds = new Set(kept.map((k) => k.id))
  const regenerated = fresh
    .filter((f) => !keptIds.has(f.id) && !f.sources.some((s) => keptLiveSources.some((k) => overlaps(s, k))))
    .map((f) => (prevReviewed.has(f.id) ? { ...f, reviewed: true } : f))
  const items = sortItems(markRelations([...regenerated, ...kept]), segs.map((s) => s.id), liveVersion)
  const result = validateDraft(segs, items)
  if (!result.ok) throw new DraftError('validazione-bozza-fallita', 'La bozza non supera il validatore: non è stata salvata.', result.errors)
  return {
    id: ctx.id,
    visitId: session.visitId,
    patientId: session.patientId,
    version: (prev?.version ?? 0) + 1,
    ...(prev ? { parentId: prev.id } : {}),
    change: prev ? 'ricomposta' : 'composta',
    engine: ENGINE,
    segmentIds: segs.map((s) => s.id),
    inputFingerprint: inputFingerprint(segs),
    items,
    warnings: draftWarnings(items),
    confirmedFields: prev ? [...prev.confirmedFields] : [],
    status: statusFor(items, true),
    createdAt: ctx.now,
  }
}

/** Contenuto confrontabile di una bozza (per non creare versioni identiche). */
export function sameContent(a: Pick<ChairDraft, 'items' | 'confirmedFields' | 'inputFingerprint'>, b: Pick<ChairDraft, 'items' | 'confirmedFields' | 'inputFingerprint'>): boolean {
  return a.inputFingerprint === b.inputFingerprint && JSON.stringify(a.items) === JSON.stringify(b.items) && JSON.stringify(a.confirmedFields) === JSON.stringify(b.confirmedFields)
}

/** Nuova versione con voci/campi cambiati (ricalcola relazioni, avvisi e stato). */
function derive(head: ChairDraft, items: DraftItem[], change: DraftChange, ctx: Ctx, segs: readonly OrganizeSegment[] | undefined, extra: Partial<ChairDraft> = {}): ChairDraft {
  const order = head.segmentIds
  const versionOf = new Map<string, number>()
  for (const it of head.items) for (const s of it.sources) if (!versionOf.has(s.segmentId)) versionOf.set(s.segmentId, s.segmentVersion)
  const liveVersion = segs ? (id: string) => segs.find((s) => s.id === id)?.version : (id: string) => versionOf.get(id)
  const related = sortItems(markRelations(items), order, liveVersion)
  const valid = segs ? validateDraft(segs, related).ok : true
  const next: ChairDraft = {
    ...head,
    ...extra,
    id: ctx.id,
    version: head.version + 1,
    parentId: head.id,
    change,
    items: related,
    warnings: draftWarnings(related),
    status: statusFor(related, valid),
    createdAt: ctx.now,
  }
  delete next.redoId
  return next
}

function requireItem(draft: ChairDraft, itemId: string): DraftItem {
  const it = draft.items.find((i) => i.id === itemId)
  if (!it) throw new DraftError('voce-inesistente', `Voce ${itemId} inesistente nella bozza.`)
  return it
}

function replaceItem(draft: ChairDraft, item: DraftItem): DraftItem[] {
  return draft.items.map((i) => (i.id === item.id ? item : i))
}

/**
 * Sposta una voce in un'altra sezione (diventa 'utente', revisionata). Voci personali e sezione `personali`:
 * una voce non cambia mai visibilità spostandola (per farlo si riclassifica l'APPUNTO, Fase 1) → `voce-personale`.
 */
export function moveItem(draft: ChairDraft, itemId: string, section: Section, ctx: Ctx, segs?: readonly OrganizeSegment[]): ChairDraft {
  if (!isSection(section)) throw new DraftError('sezione-non-valida', `Sezione non valida: ${String(section)}`)
  const it = requireItem(draft, itemId)
  if ((it.section === 'personali') !== (section === 'personali')) {
    throw new DraftError('voce-personale', 'Una voce non passa tra promemoria personali e sezioni cliniche: riclassifica l\'appunto.')
  }
  if (it.section === section) return draft
  const moved: DraftItem = { ...it, section, origin: 'utente', reviewed: true, flags: it.flags.filter((f) => f.kind !== 'non_classificato' && !(f.kind === 'ambiguo' && f.candidates)) }
  if (moved.originalText === undefined && it.origin === 'regola') moved.originalText = it.text
  delete moved.proposedField
  return derive(draft, replaceItem(draft, moved), 'voce-spostata', ctx, segs)
}

/** Modifica a mano il testo di una voce (origin 'utente', revisionata). L'originale resta in `originalText` e nelle fonti. */
export function editItem(draft: ChairDraft, itemId: string, text: string, ctx: Ctx, segs?: readonly OrganizeSegment[]): ChairDraft {
  const t = typeof text === 'string' ? text.replace(/\s*\n+\s*/g, ' ').trim() : ''
  if (!t) throw new DraftError('testo-vuoto', 'Una voce non può essere vuota: per toglierla usa "escludi".')
  const it = requireItem(draft, itemId)
  if (it.text === t && it.origin === 'utente') return draft
  const edited: DraftItem = { ...it, text: t, origin: 'utente', reviewed: true, originalText: it.originalText ?? it.text }
  delete edited.display
  delete edited.proposedField
  edited.flags = edited.flags.filter((f) => f.kind !== 'fonte-cambiata')
  return derive(draft, replaceItem(draft, edited), 'voce-modificata', ctx, segs)
}

/** Aggiunge una voce scritta a mano (senza fonti) in una sezione. In `personali` è personale, altrove clinica. */
export function addItem(draft: ChairDraft, input: { section: Section; text: string; id: string }, ctx: Ctx, segs?: readonly OrganizeSegment[]): ChairDraft {
  if (!isSection(input.section)) throw new DraftError('sezione-non-valida', `Sezione non valida: ${String(input.section)}`)
  const t = typeof input.text === 'string' ? input.text.replace(/\s*\n+\s*/g, ' ').trim() : ''
  if (!t) throw new DraftError('testo-vuoto', 'Una voce non può essere vuota.')
  if (draft.items.some((i) => i.id === input.id)) throw new DraftError('voce-inesistente', 'Id di voce già usato.')
  const item: DraftItem = {
    id: input.id,
    section: input.section,
    text: t,
    sources: [],
    flags: [],
    origin: 'utente',
    visibility: input.section === 'personali' ? 'personale' : 'clinico',
    reviewed: true,
    originalText: '',
  }
  return derive(draft, [...draft.items, item], 'voce-aggiunta', ctx, segs)
}

/** Esclude una voce dalla nota (resta nella bozza per tracciabilità e copertura; si può rimettere). */
export function removeItem(draft: ChairDraft, itemId: string, ctx: Ctx, segs?: readonly OrganizeSegment[]): ChairDraft {
  const it = requireItem(draft, itemId)
  if (it.excluded) return draft
  const ex: DraftItem = { ...it, excluded: true, origin: 'utente', originalText: it.originalText ?? it.text }
  delete ex.proposedField
  return derive(draft, replaceItem(draft, ex), 'voce-esclusa', ctx, segs)
}

/** Rimette nella nota una voce esclusa. */
export function restoreItem(draft: ChairDraft, itemId: string, ctx: Ctx, segs?: readonly OrganizeSegment[]): ChairDraft {
  const it = requireItem(draft, itemId)
  if (!it.excluded) return draft
  const back: DraftItem = { ...it }
  delete back.excluded
  return derive(draft, replaceItem(draft, back), 'voce-ripristinata', ctx, segs)
}

/** Conferma una voce da controllare (contraddizione, correzione, dubbio, da classificare): la lascia com'è. */
export function confirmItem(draft: ChairDraft, itemId: string, ctx: Ctx, segs?: readonly OrganizeSegment[]): ChairDraft {
  const it = requireItem(draft, itemId)
  if (it.reviewed) return draft
  return derive(draft, replaceItem(draft, { ...it, reviewed: true }), 'voce-confermata', ctx, segs)
}

/** Conferma (o toglie la conferma a) un campo strutturato proposto per questa bozza. */
export function setFieldConfirmed(draft: ChairDraft, field: ProposableField, confirmed: boolean, ctx: Ctx, segs?: readonly OrganizeSegment[]): ChairDraft {
  const has = draft.confirmedFields.includes(field)
  if (has === confirmed) return draft
  const confirmedFields = confirmed ? [...draft.confirmedFields, field] : draft.confirmedFields.filter((f) => f !== field)
  return derive(draft, draft.items, 'campo-confermato', ctx, segs, { confirmedFields })
}

/**
 * Annulla: nuova versione con il contenuto della versione da cui deriva la corrente (`parentId`), che ricorda la
 * corrente in `redoId`. La cronologia non si accorcia mai. `byId` trova qualunque versione della visita.
 */
export function undoDraft(head: ChairDraft, byId: (id: string) => ChairDraft | undefined, ctx: Ctx): ChairDraft {
  const parent = head.parentId ? byId(head.parentId) : undefined
  if (!parent) throw new DraftError('niente-da-annullare', 'Niente da annullare nella bozza.')
  return navigate(head, parent, 'annulla', ctx, head.id)
}

/** Ripristina: nuova versione con il contenuto della versione annullata (`redoId`). */
export function redoDraft(head: ChairDraft, byId: (id: string) => ChairDraft | undefined, ctx: Ctx): ChairDraft {
  const target = head.redoId ? byId(head.redoId) : undefined
  if (!target) throw new DraftError('niente-da-ripristinare', 'Niente da ripristinare nella bozza.')
  return navigate(head, target, 'ripristina', ctx, target.redoId)
}

function navigate(head: ChairDraft, content: ChairDraft, change: DraftChange, ctx: Ctx, redoId: string | undefined): ChairDraft {
  const next: ChairDraft = {
    ...content,
    id: ctx.id,
    version: head.version + 1,
    change,
    createdAt: ctx.now,
    status: content.status === 'approvata' ? statusFor(content.items, true) : content.status,
  }
  if (content.parentId) next.parentId = content.parentId
  else delete next.parentId
  if (redoId) next.redoId = redoId
  else delete next.redoId
  return next
}

/** La versione approvata: stesso contenuto della corrente, nuova versione con stato 'approvata'. */
export function markApproved(head: ChairDraft, ctx: Ctx): ChairDraft {
  const next: ChairDraft = { ...head, id: ctx.id, version: head.version + 1, parentId: head.id, change: 'approvata', status: 'approvata', createdAt: ctx.now }
  delete next.redoId
  return next
}

const OTHER_DEVICE = 'Scritta anche su un altro dispositivo: scegli quale tenere.'

/**
 * Due bozze della stessa seduta riviste su due dispositivi senza vedersi: `win` resta la bozza corrente e riceve ciò
 * che l'igienista ha scritto a mano solo in `lose`. undefined = in `lose` non c'è niente di suo, basta `win`.
 * Le voci scritte in entrambe in modo diverso restano tutte e due e vanno controllate prima di approvare. I campi
 * confermati valgono solo se confermati in entrambe. Nessun ordine o ora di adesso: ogni dispositivo ottiene lo stesso.
 */
export function mergeParallelDrafts(win: ChairDraft, lose: ChairDraft): ChairDraft | undefined {
  const sameInput = win.inputFingerprint === lose.inputFingerprint
  // Appunti che almeno una delle due bozze sa "Solo personale": una voce scritta a mano su di loro lo diventa.
  const secret = new Set([...win.items, ...lose.items].filter((x) => x.origin === 'regola' && x.section === 'personali').flatMap((x) => x.sources.map((s) => s.segmentId)))
  const guard = (x: DraftItem): DraftItem => {
    if (x.origin !== 'utente' || x.section === 'personali' || !x.sources.some((s) => secret.has(s.segmentId))) return x
    const { proposedField: _p, ...rest } = x
    return { ...rest, section: 'personali', visibility: 'personale' }
  }
  const items = win.items.map(guard)
  let changed = items.some((x, i) => x !== win.items[i])
  for (const raw of lose.items) {
    if (raw.origin !== 'utente') continue
    const it = guard(raw)
    const i = items.findIndex((x) => x.id === it.id)
    const cur = items[i]
    if (cur && cur.text === it.text && cur.section === it.section && !!cur.excluded === !!it.excluded) continue
    if (cur?.origin === 'regola' && sameInput) {
      items[i] = it
      changed = true
      continue
    }
    if (it.excluded || items.some((x) => !x.excluded && x.section === it.section && x.text === it.text)) continue
    const id = cur ? `${it.id}~${sha256Hex(it.text).slice(0, 12)}` : it.id
    if (items.some((x) => x.id === id)) continue
    const { proposedField: _p, display: _d, ...rest } = it
    items.push({ ...rest, id, originalText: it.originalText ?? '', reviewed: false, flags: [{ kind: 'ambiguo', reason: OTHER_DEVICE }] })
    changed = true
  }
  if (!changed) return undefined
  const related = markRelations(items)
  const next: ChairDraft = {
    ...win,
    change: 'ricomposta',
    items: related,
    warnings: draftWarnings(related),
    confirmedFields: win.confirmedFields.filter((f) => lose.confirmedFields.includes(f)),
    status: statusFor(related, true),
  }
  delete next.redoId
  return next
}
