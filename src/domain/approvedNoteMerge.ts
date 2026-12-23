/**
 * In poltrona v2, Fase 3 — rete di sicurezza per la nota approvata quando una schermata salva una visita caricata
 * PRIMA dell'approvazione (VisitForm, Chair.tsx con l'autosalvataggio di `{...form}`, client vecchi).
 *
 * `mergeVisitAfterChair(incoming, stored)`: funzione pura, chiamata da `store.visits.save` prima di scrivere.
 * - Una nota approvata non torna mai indietro: se `incoming` non ha `approvedNote`, ne ha una di versione più bassa,
 *   o della stessa versione ma con hash diverso, resta quella salvata (con la sua cronologia `notesHistory`).
 * - `notes`: se `incoming.notes` è un testo "vecchio" (il testo della nota approvata che aveva, o il testo di prima
 *   dell'approvazione registrato in notesHistory), si tiene il testo approvato salvato. Se invece è un testo nuovo
 *   scritto a mano, si tiene (nessuna modifica persa): la divergenza la segnala `approvalStatus`
 *   ('note-modificate') e la UI propone di riapprovare.
 * - Campi strutturati applicati dalla nota salvata e non noti a `incoming` (plaqueIndex, bleedingIndex, nextRecall,
 *   nextTime): si tiene il valore salvato.
 * Nessun appunto della seduta qui: solo campi della visita (non legge src/domain/chair).
 */
import type { AppliedField, ApprovedNote, NotesHistoryEntry, Visit } from '../data/types'

type VisitLike = Partial<Visit> & { notes?: string }

const NOTES_HISTORY_MAX = 10

function mergeApplied(a: readonly AppliedField[], b: readonly AppliedField[]): AppliedField[] {
  const by = new Map<string, AppliedField>()
  for (const f of [...a, ...b]) {
    const cur = by.get(f.field)
    if (!cur || cur.at < f.at) by.set(f.field, f)
  }
  return [...by.values()]
}

export function mergeHistory(a: readonly NotesHistoryEntry[] = [], b: readonly NotesHistoryEntry[] = []): NotesHistoryEntry[] {
  const seen = new Set<string>()
  const out: NotesHistoryEntry[] = []
  for (const h of [...a, ...b].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0))) {
    const k = `${h.at}|${h.reason}|${h.text}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push(h)
  }
  return out.slice(-NOTES_HISTORY_MAX)
}

/** true se `incoming` farebbe tornare indietro la nota approvata salvata. */
export function wouldDowngradeApprovedNote(incoming: ApprovedNote | undefined, stored: ApprovedNote | undefined): boolean {
  if (!stored) return false
  if (!incoming) return true
  if (incoming.version !== stored.version) return incoming.version < stored.version
  return incoming.hash !== stored.hash
}

/** Unisce una visita da salvare con quella salvata senza perdere la nota approvata. Vedi la documentazione del modulo. */
export function mergeVisitAfterChair<T extends VisitLike>(incoming: T, stored: Visit): T {
  const s = stored.approvedNote
  if (!s) return incoming
  const i = incoming.approvedNote
  if (!wouldDowngradeApprovedNote(i, s)) {
    // stessa nota (o più nuova): solo i campi applicati dopo che la schermata l'ha caricata
    if (i && i.version === s.version && i.hash === s.hash) {
      const applied = mergeApplied(i.appliedFields ?? [], s.appliedFields ?? [])
      const out = { ...incoming, approvedNote: { ...i, appliedFields: applied } } as T
      for (const f of s.appliedFields ?? []) {
        if (!(i.appliedFields ?? []).some((x) => x.field === f.field && x.at === f.at)) (out as VisitLike)[f.field] = stored[f.field] as never
      }
      return out
    }
    return incoming
  }
  const out = { ...incoming, approvedNote: s } as T
  const before = (stored.notesHistory ?? []).filter((h) => h.reason === 'prima-dell-approvazione').map((h) => h.text)
  const incNotes = incoming.notes ?? ''
  const stale = incNotes === (i?.text ?? '\u0000') || before.includes(incNotes) || incNotes === stored.notes || (!incNotes.trim() && !i)
  if (stale) (out as VisitLike).notes = stored.notes
  ;(out as VisitLike).notesHistory = mergeHistory(stored.notesHistory, incoming.notesHistory)
  for (const f of s.appliedFields ?? []) {
    if (!(i?.appliedFields ?? []).some((x) => x.field === f.field && x.at === f.at)) (out as VisitLike)[f.field] = stored[f.field] as never
  }
  return out
}
