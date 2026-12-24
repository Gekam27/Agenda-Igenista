/**
 * In poltrona, Fase 4 — testo in chiaro del trasferimento al PC (contratto FASE4-CONTRATTO.md, "payload.ts").
 *
 * Costruito SOLO da `Visit.approvedNote`: mai da sedute, bozze, appunti "Solo personale", `notesHistory`, anamnesi
 * o altri campi del paziente (solo iniziali e data di nascita, per confrontare con la cartella aperta sul PC).
 * Difese anche contro una nota corrotta o manomessa (l'hash si può ricalcolare, quindi non basta):
 * - l'hash deve tornare (`verifyApprovedNote`);
 * - SOLO sezioni cliniche conosciute: una sezione `personali` o sconosciuta → nota rifiutata, mai filtrata in silenzio;
 * - il testo approvato deve essere esattamente `notesMarkdown(sections)` e `Visit.notes` non deve divergere
 *   (`notesDiverge`), altrimenti `nota-cambiata` (come `approvalStatus` ≠ 'approvata');
 * - si scelgono sezioni INTERE (mai righe singole: una negazione non si separa dal suo contesto);
 * - titoli dalla tabella fissa, righe copiate (nessun riferimento condiviso con la visita).
 * `validateTransferPayload` (payloadShape.ts, leggero: usabile dalla pagina PC) ricontrolla la forma esatta.
 *
 * Funzioni pure, niente DOM.
 */
import type { Patient, Visit } from '../data/types'
import { notesDiverge, notesMarkdown, verifyApprovedNote } from '../domain/chair/organize/approve'
import { CLINICAL_SECTIONS, SECTION_TITLES, type ApprovalStatus, type ClinicalSection } from '../domain/chair/organize/types'
import { validateTransferPayload } from './payloadShape'
import { TransferError, type TransferPayload } from './types'

export { validateTransferPayload } from './payloadShape'

export interface BuildPayloadInput {
  visit: Visit
  patient: Patient
  /** Sezioni da inviare (intere). Assente = tutte quelle della nota approvata. */
  sections?: readonly ClinicalSection[]
  now: Date
  /**
   * Stato dell'approvazione calcolato sul telefono con la seduta (`computeApprovalStatus`), se disponibile: tutto
   * ciò che non è 'approvata' (appunti cambiati dopo l'approvazione) → `nota-cambiata`.
   */
  status?: Pick<ApprovalStatus, 'state'>
}

const isClinical = (s: unknown): s is ClinicalSection => typeof s === 'string' && (CLINICAL_SECTIONS as readonly string[]).includes(s)

/** Iniziali "M.R." (prima lettera del nome e del cognome, maiuscole). Mai il nome intero. */
export function patientInitials(p: Pick<Patient, 'firstName' | 'lastName'>): string {
  const first = (s: string | undefined) => {
    const w = (s ?? '').trim().split(/\s+/)[0] ?? ''
    const ch = Array.from(w).find((c) => /\p{L}/u.test(c))
    return ch ? ch.toLocaleUpperCase('it') + '.' : ''
  }
  return first(p.firstName) + first(p.lastName) || '?'
}

/** Il testo in chiaro da cifrare. TransferError: nota-non-approvata, nota-cambiata, nessuna-sezione. */
export function buildTransferPayload(input: BuildPayloadInput): TransferPayload {
  const { visit, patient, now } = input
  const note = visit.approvedNote
  if (!note || typeof note !== 'object' || !Array.isArray(note.sections) || typeof note.text !== 'string') {
    throw new TransferError('nota-non-approvata')
  }
  if (visit.patientId !== patient.id) throw new TransferError('errore-server', 'La visita non è di questo paziente.')
  if (!verifyApprovedNote(note)) throw new TransferError('nota-non-approvata', 'La nota approvata non è integra.')
  for (const s of note.sections) {
    if (!s || !isClinical(s.section) || !Array.isArray(s.lines) || !s.lines.every((l) => typeof l === 'string')) {
      throw new TransferError('nota-non-approvata', 'La nota approvata contiene sezioni non cliniche.')
    }
  }
  if (new Set(note.sections.map((s) => s.section)).size !== note.sections.length) {
    throw new TransferError('nota-non-approvata', 'La nota approvata ha sezioni ripetute.')
  }
  if (note.text !== notesMarkdown(note.sections)) throw new TransferError('nota-non-approvata', 'La nota approvata non è coerente.')
  if (notesDiverge(note, visit.notes ?? '')) throw new TransferError('nota-cambiata')
  if (input.status && input.status.state !== 'approvata') throw new TransferError('nota-cambiata')

  const wanted = input.sections === undefined ? undefined : new Set(input.sections.filter(isClinical))
  const sections: TransferPayload['sections'] = []
  for (const section of CLINICAL_SECTIONS) {
    if (wanted && !wanted.has(section)) continue
    const s = note.sections.find((x) => x.section === section)
    if (!s || !s.lines.length) continue
    sections.push({ section, title: SECTION_TITLES[section], lines: [...s.lines] })
  }
  if (!sections.length) throw new TransferError('nessuna-sezione')

  const payload: TransferPayload = {
    v: 1,
    kind: 'nota-approvata',
    patient: { initials: patientInitials(patient) },
    visitDate: visit.date,
    noteVersion: note.version,
    noteHash: note.hash,
    sections,
    sentAt: now.toISOString(),
  }
  if (patient.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(patient.birthDate)) payload.patient.birthDate = patient.birthDate
  return validateTransferPayload(payload)
}
