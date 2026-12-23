/**
 * In poltrona v2, Fase 3 — approvazione esplicita, composizione di Visit.notes, invalidazione, rettifica.
 *
 * - L'ApprovedNote contiene SOLO sezioni cliniche (mai `personali`), con impronta degli appunti clinici usati.
 * - Visit.notes = testo approvato in markdown minimo (**Titolo** / - voce): parseNotes, notesAsText e plainNotes lo
 *   leggono senza modifiche (PDF, giornale, esportazione AI, MCP). Il testo precedente entra in notesHistory.
 * - Lo stato "da riapprovare" è CALCOLATO confrontando la nota con gli appunti attuali: Visit.notes non cambia mai
 *   da sola.
 * Funzioni pure.
 */
import type { Visit } from '../../../data/types'
import { NOTES_HISTORY_MAX } from '../../notesHistory'
import { clinicalFingerprint } from './draft'
import { organizeItems, type OrganizeSegment } from './engine'
import { itemLine } from './fields'
import { sha256Hex } from './sha256'
import {
  CLINICAL_SECTIONS,
  SECTION_TITLES,
  type ApprovalStatus,
  type ApprovedLineOriginal,
  type ApprovedNote,
  type ApprovedNoteSources,
  type AppliedField,
  type ChairDraft,
  type ClinicalSection,
  type DraftItem,
} from './types'

/** Righe cliniche della bozza per sezione (voci non escluse, duplicati identici una volta sola). Mai `personali`. */
export function clinicalLines(draft: Pick<ChairDraft, 'items'>): { section: ClinicalSection; lines: string[] }[] {
  const out: { section: ClinicalSection; lines: string[] }[] = []
  for (const section of CLINICAL_SECTIONS) {
    const lines: string[] = []
    for (const it of draft.items) {
      if (it.section !== section || it.excluded || it.visibility !== 'clinico') continue
      if (it.flags.some((f) => f.kind === 'duplicato')) continue
      const line = itemLine(it)
      if (line && !lines.includes(line)) lines.push(line)
    }
    if (lines.length) out.push({ section, lines })
  }
  return out
}

/**
 * Forma originale delle righe approvate scritte in forma normalizzata ("diciotto per cento" → "18%"). Decisione di
 * Mario (2026-12-22): si normalizzano solo le espressioni numeriche inequivocabili e l'originale si conserva SEMPRE.
 * Una riga compare qui solo se il testo approvato differisce da quello dettato. Mai `personali`.
 */
export function lineOriginals(draft: Pick<ChairDraft, 'items'>): ApprovedLineOriginal[] {
  const out: ApprovedLineOriginal[] = []
  const lines = clinicalLines(draft)
  for (const { section, lines: approved } of lines) {
    for (const it of draft.items) {
      if (it.section !== section || it.excluded || it.visibility !== 'clinico') continue
      if (it.flags.some((f) => f.kind === 'duplicato')) continue
      const line = itemLine(it)
      if (!approved.includes(line)) continue
      const original = it.origin === 'utente' && it.originalText !== undefined ? it.originalText : it.text
      const one = original.replace(/\s*\n+\s*/g, ' ').trim()
      if (!one || one.toLocaleLowerCase('it') === line.toLocaleLowerCase('it')) continue
      if (out.some((o) => o.section === section && o.line === line)) continue
      out.push({ section, line, original: one })
    }
  }
  return out
}

/** Testo markdown minimo della nota: "**Titolo**" e "- voce" per riga. */
export function notesMarkdown(sections: readonly { section: ClinicalSection; lines: readonly string[] }[]): string {
  const out: string[] = []
  for (const s of sections) {
    out.push(`**${SECTION_TITLES[s.section]}**`)
    for (const l of s.lines) out.push(`- ${l}`)
  }
  return out.join('\n')
}

/** SHA-256 di testo + sezioni: verifica l'immutabilità di una nota approvata. */
export function approvedNoteHash(note: Pick<ApprovedNote, 'text' | 'sections' | 'originals'>): string {
  // `originals` entra nell'impronta solo se presente: le note senza originali conservano lo stesso hash.
  const base = { text: note.text, sections: note.sections }
  return sha256Hex(JSON.stringify(note.originals?.length ? { ...base, originals: note.originals } : base))
}

/** true se l'hash della nota corrisponde al suo contenuto. */
export function verifyApprovedNote(note: ApprovedNote): boolean {
  return approvedNoteHash(note) === note.hash
}

function sectionSources(items: readonly DraftItem[], segs: readonly OrganizeSegment[]): ApprovedNoteSources[] {
  const clinical = new Map(segs.filter((s) => s.visibility === 'clinico').map((s) => [s.id, s.version]))
  const out: ApprovedNoteSources[] = []
  for (const section of CLINICAL_SECTIONS) {
    const seen = new Set<string>()
    const list: { segmentId: string; segmentVersion: number }[] = []
    for (const it of items) {
      if (it.section !== section || it.excluded) continue
      for (const s of it.sources) {
        if (clinical.get(s.segmentId) !== s.segmentVersion) continue
        const k = `${s.segmentId}|${s.segmentVersion}`
        if (seen.has(k)) continue
        seen.add(k)
        list.push({ segmentId: s.segmentId, segmentVersion: s.segmentVersion })
      }
    }
    if (list.length) out.push({ section, segments: list })
  }
  return out
}

export interface ApproveInput {
  draft: ChairDraft
  segs: readonly OrganizeSegment[]
  previous?: ApprovedNote
  approvedAt: string
  appliedFields: AppliedField[]
  amendReason?: string
  /** Numeri di versione già visti per questa visita (es. nelle copie dei conflitti): la nuova versione li supera tutti. */
  knownVersions?: readonly number[]
}

/** Costruisce l'ApprovedNote (solo cliniche) dalla bozza. */
export function buildApprovedNote(input: ApproveInput): ApprovedNote {
  const sections = clinicalLines(input.draft)
  const text = notesMarkdown(sections)
  const note: ApprovedNote = {
    version: Math.max(input.previous?.version ?? 0, ...(input.knownVersions ?? [])) + 1,
    text,
    sections,
    approvedAt: input.approvedAt,
    fromDraftId: input.draft.id,
    fromDraftVersion: input.draft.version,
    sourceFingerprint: clinicalFingerprint(input.segs),
    sources: sectionSources(input.draft.items, input.segs),
    segmentOrder: input.segs.filter((s) => s.visibility === 'clinico').map((s) => s.id),
    appliedFields: input.appliedFields,
    engine: { level: 'L1', name: input.draft.engine.name, version: input.draft.engine.version },
    hash: '',
  }
  const originals = lineOriginals(input.draft)
  if (originals.length) note.originals = originals
  if (input.previous) {
    note.amends = input.previous.version
    note.amendsHash = input.previous.hash
    if (input.amendReason) note.amendReason = input.amendReason
  }
  note.hash = approvedNoteHash(note)
  return note
}

/**
 * La visita dopo l'approvazione: notes = testo approvato, approvedNote, campi confermati. Il testo precedente di
 * `notes` (se non vuoto e diverso) entra in notesHistory ('prima-dell-approvazione', al massimo 10 voci).
 */
export function visitWithApproval(visit: Visit, note: ApprovedNote, fields: readonly AppliedField[]): Visit {
  const history = (visit.notesHistory ?? []).map((h) => ({ ...h }))
  const before = visit.notes ?? ''
  if (before.trim() && before !== note.text && history.at(-1)?.text !== before) {
    history.push({ text: before, at: note.approvedAt, reason: 'prima-dell-approvazione' })
  }
  const next: Visit = { ...visit, notes: note.text, approvedNote: note }
  if (history.length) next.notesHistory = history.slice(-NOTES_HISTORY_MAX)
  for (const f of fields) {
    if (f.field === 'plaqueIndex' || f.field === 'bleedingIndex') next[f.field] = Number(f.value)
    else next[f.field] = String(f.value)
  }
  return next
}

/**
 * true se `Visit.notes` non è il testo approvato (modifica a mano dopo l'approvazione, client vecchio, conflitto).
 * Confronto esatto a meno degli spazi in coda alle righe e in fondo. `visitNotes` undefined = non verificabile.
 */
export function notesDiverge(note: Pick<ApprovedNote, 'text'>, visitNotes: string | undefined): boolean {
  if (visitNotes === undefined) return false
  const norm = (t: string) => t.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim()
  return norm(visitNotes) !== norm(note.text)
}

/**
 * Stato dell'approvazione rispetto agli appunti attuali (`segs` = appunti attivi della seduta, undefined se la
 * seduta non è su questo dispositivo). Sezioni interessate calcolate voce per voce dove possibile.
 */
export function computeApprovalStatus(
  note: ApprovedNote | undefined,
  segs: readonly OrganizeSegment[] | undefined,
  head?: Pick<ChairDraft, 'items'>,
  visitNotes?: string,
): ApprovalStatus {
  if (!note) return { state: 'non-approvata', sections: [], reasons: [], sessionAvailable: !!segs, draftChanged: false, notesDivergent: false }
  const draftChanged = !!head && JSON.stringify(clinicalLines(head)) !== JSON.stringify(note.sections)
  const notesDivergent = notesDiverge(note, visitNotes)
  const onlyNotes = (sessionAvailable: boolean): ApprovalStatus =>
    notesDivergent
      ? { state: 'da-riapprovare', version: note.version, sections: [], reasons: ['note-modificate'], sessionAvailable, draftChanged, notesDivergent }
      : { state: 'approvata', version: note.version, sections: [], reasons: [], sessionAvailable, draftChanged, notesDivergent }
  if (!segs) return onlyNotes(false)
  if (clinicalFingerprint(segs) === note.sourceFingerprint) return onlyNotes(true)
  const all = new Map(segs.map((s) => [s.id, s]))
  const clinicalNow = segs.filter((s) => s.visibility === 'clinico')
  const clinicalIds = new Set(clinicalNow.map((s) => s.id))
  const approvedIds = new Set(note.segmentOrder)
  const sections = new Set<ClinicalSection>()
  const reasons = new Set<ApprovalStatus['reasons'][number]>()
  const touched = new Set<string>()
  for (const src of note.sources) {
    for (const s of src.segments) {
      const cur = all.get(s.segmentId)
      if (!cur) {
        reasons.add('appunto-rimosso')
        sections.add(src.section)
      } else if (cur.visibility !== 'clinico') {
        reasons.add('visibilita')
        sections.add(src.section)
      } else if (cur.version !== s.segmentVersion) {
        reasons.add('appunto-modificato')
        sections.add(src.section)
        touched.add(cur.id)
      }
    }
  }
  for (const id of note.segmentOrder) {
    const cur = all.get(id)
    if (!cur) reasons.add('appunto-rimosso')
    else if (cur.visibility !== 'clinico') reasons.add('visibilita')
  }
  for (const s of clinicalNow) {
    if (!approvedIds.has(s.id)) {
      reasons.add('appunto-nuovo')
      touched.add(s.id)
    }
  }
  // sezioni in cui finirebbero gli appunti nuovi o cambiati (motore L1 sui soli appunti clinici)
  if (touched.size) {
    for (const it of organizeItems(clinicalNow)) {
      if (it.section !== 'personali' && it.sources.some((s) => touched.has(s.segmentId))) sections.add(it.section)
    }
  }
  // ordine: gli appunti rimasti sono in un ordine diverso?
  const before = note.segmentOrder.filter((id) => clinicalIds.has(id))
  const after = clinicalNow.map((s) => s.id).filter((id) => approvedIds.has(id))
  if (before.join('|') !== after.join('|')) {
    reasons.add('ordine')
    const pos = new Map(after.map((id, i) => [id, i]))
    for (const src of note.sources) {
      const ids = src.segments.map((s) => s.segmentId).filter((id) => pos.has(id))
      const expected = before.filter((id) => ids.includes(id))
      const now = [...expected].sort((a, b) => pos.get(a)! - pos.get(b)!)
      if (expected.join('|') !== now.join('|')) sections.add(src.section)
    }
  }
  return {
    state: 'da-riapprovare',
    version: note.version,
    sections: CLINICAL_SECTIONS.filter((s) => sections.has(s)),
    reasons: [
      ...(['appunto-modificato', 'appunto-nuovo', 'appunto-rimosso', 'visibilita', 'ordine'] as const).filter((r) => reasons.has(r)),
      ...(notesDivergent ? (['note-modificate'] as const) : []),
    ],
    sessionAvailable: true,
    draftChanged,
    notesDivergent,
  }
}
