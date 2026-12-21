/**
 * Fase 0 — C6: l'originale prima di "Sistema le note" resta salvato nella visita (notesHistory),
 * così il riordino non cancella mai quello che è stato scritto o dettato.
 *
 * - applyTidy: mette il testo ordinato nelle note e salva in fondo alla storia il testo di prima
 *   (al massimo 10 voci; niente doppione se è uguale all'ultima voce).
 * - undoTidy: "Annulla" anche dopo una ricarica, ma solo se le note sono ancora esattamente quelle
 *   prodotte dal riordino (afterHash); altrimenti restituisce null e non tocca niente.
 * Funzioni pure: non modificano gli oggetti ricevuti.
 */
import type { NotesHistoryEntry } from '../data/types'

export const NOTES_HISTORY_MAX = 10

export interface NotesDoc {
  notes: string
  notesHistory?: NotesHistoryEntry[]
}

/** Impronta breve e stabile di un testo (FNV-1a 32 bit + lunghezza): basta per riconoscere "le note non sono cambiate". */
export function notesHash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `${text.length}-${h.toString(16).padStart(8, '0')}`
}

export function applyTidy(doc: NotesDoc, tidied: string, now: Date): { notes: string; notesHistory: NotesHistoryEntry[] } {
  const history = (doc.notesHistory ?? []).map((h) => ({ ...h }))
  const before = doc.notes
  const last = history.at(-1)
  const afterHash = notesHash(tidied)
  if (last && last.text === before) last.afterHash = afterHash
  else history.push({ text: before, at: now.toISOString(), reason: 'prima-del-riordino', afterHash })
  return { notes: tidied, notesHistory: history.slice(-NOTES_HISTORY_MAX) }
}

/** Si può annullare l'ultimo riordino? Solo se le note sono ancora quelle uscite dal riordino. */
export function canUndoTidy(doc: NotesDoc): boolean {
  const last = doc.notesHistory?.at(-1)
  return !!last?.afterHash && notesHash(doc.notes) === last.afterHash
}

export function undoTidy(doc: NotesDoc): { notes: string; notesHistory: NotesHistoryEntry[] } | null {
  if (!canUndoTidy(doc)) return null
  const history = doc.notesHistory!.map((h) => ({ ...h }))
  const last = history.pop()!
  return { notes: last.text, notesHistory: history }
}
