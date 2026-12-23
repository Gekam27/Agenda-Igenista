import { describe, expect, it } from 'vitest'
import type { ApprovedNote, Visit } from '../data/types'
import { mergeVisitAfterChair, wouldDowngradeApprovedNote } from './approvedNoteMerge'

const note = (version: number, text: string, hash = `h${version}`, appliedFields: ApprovedNote['appliedFields'] = []): ApprovedNote => ({
  version, text, sections: [], approvedAt: '2026-12-22T10:00:00.000Z', fromDraftId: 'd', fromDraftVersion: 1, sourceFingerprint: 'f',
  sources: [], segmentOrder: [], appliedFields, engine: { level: 'L1', name: 'n', version: '2' }, hash,
})
const base: Visit = { id: 'v', patientId: 'p', date: '2026-12-22', notes: 'Prima.', createdAt: 'a', updatedAt: 'b' }
const stored: Visit = {
  ...base,
  notes: '**Richiamo**\n- Richiamo tra 4 mesi',
  approvedNote: note(1, '**Richiamo**\n- Richiamo tra 4 mesi', 'h1', [{ field: 'nextRecall', value: '2027-04', at: '2026-12-22T10:00:00.000Z' }]),
  nextRecall: '2027-04',
  notesHistory: [{ text: 'Prima.', at: '2026-12-22T10:00:00.000Z', reason: 'prima-dell-approvazione' }],
}

describe('mergeVisitAfterChair (rete di sicurezza di visits.save)', () => {
  it('modulo caricato prima dell\'approvazione e salvato senza modifiche: tiene nota, testo, cronologia e campi salvati', () => {
    const out = mergeVisitAfterChair({ ...base, plaqueIndex: 20 }, stored)
    expect(out.approvedNote).toBe(stored.approvedNote)
    expect(out.notes).toBe(stored.notes)
    expect(out.notesHistory).toEqual(stored.notesHistory)
    expect(out.nextRecall).toBe('2027-04')
    expect(out.plaqueIndex).toBe(20)
  })
  it('modifica a mano su un modulo vecchio: il testo nuovo resta (divergenza segnalata da approvalStatus), la nota resta', () => {
    const out = mergeVisitAfterChair({ ...base, notes: 'Prima. Più una cosa nuova.' }, stored)
    expect(out.notes).toBe('Prima. Più una cosa nuova.')
    expect(out.approvedNote).toBe(stored.approvedNote)
  })
  it('versione più bassa o stesso numero con hash diverso: non scende mai', () => {
    expect(wouldDowngradeApprovedNote(note(1, 'x'), note(2, 'y'))).toBe(true)
    expect(wouldDowngradeApprovedNote(note(2, 'x', 'a'), note(2, 'y', 'b'))).toBe(true)
    expect(wouldDowngradeApprovedNote(note(3, 'x'), note(2, 'y'))).toBe(false)
    expect(wouldDowngradeApprovedNote(undefined, undefined)).toBe(false)
    const old = { ...stored, approvedNote: note(0, 'vecchio', 'h0'), notes: 'vecchio' }
    const out = mergeVisitAfterChair(old, { ...stored, approvedNote: note(2, stored.notes, 'h2') })
    expect(out.approvedNote!.version).toBe(2)
    expect(out.notes).toBe(stored.notes)
  })
  it('nota nuova (approvazione) passa; stessa nota: campi applicati dopo vengono uniti', () => {
    const newer = { ...stored, approvedNote: note(2, 'nuovo', 'h2'), notes: 'nuovo' }
    expect(mergeVisitAfterChair(newer, stored)).toBe(newer)
    const loaded = { ...stored, approvedNote: note(1, stored.notes, 'h1', []), nextRecall: undefined }
    const out = mergeVisitAfterChair(loaded, stored)
    expect(out.approvedNote!.appliedFields.map((f) => f.field)).toEqual(['nextRecall'])
    expect(out.nextRecall).toBe('2027-04')
  })
  it('senza nota salvata: invariato', () => {
    const v = { ...base, notes: 'x' }
    expect(mergeVisitAfterChair(v, base)).toBe(v)
  })
})
