import { describe, expect, it } from 'vitest'
import { composeDraft, confirmItem, segmentsForOrganize, setFieldConfirmed } from '../../domain/chair/organize/draft'
import { addSegment, createSession, editSegment, type ChairSession } from '../../domain/chair/session'
import type { Visibility } from '../../domain/chair/types'
import { diaryFlags, itemLabels, itemsToCheck, notesFromElsewhere, staleConfirmations } from './review'

const ref = { visitId: 'v', patientId: 'p' }
let k = 0
const ctx = () => ({ id: `d${k++}`, now: 1000 + k })
function seat(...texts: (string | [string, Visibility] | { t: string; incomplete: true })[]): ChairSession {
  let s = createSession('v', 'p', 1)
  texts.forEach((t, i) => {
    const text = typeof t === 'string' ? t : Array.isArray(t) ? t[0] : t.t
    s = addSegment(s, ref, { id: `s${i + 1}`, text, source: 'tastiera', ...(Array.isArray(t) ? { visibility: t[1] } : {}), ...(typeof t === 'object' && !Array.isArray(t) ? { incomplete: true } : {}) }, i + 2)
  })
  return s
}
const draftOf = (s: ChairSession) => composeDraft(s, segmentsForOrganize(s), undefined, ctx())

describe('revisione: che cosa va guardato prima di approvare', () => {
  it('oltre alle richieste del motore, le frasi interrotte e le incertezze; mai il personale', () => {
    const s = seat('Gengiva arrossata', { t: 'Tasca 5 mm sul', incomplete: true }, ['forse portare il regalo', 'personale'])
    const checks = itemsToCheck(draftOf(s), s)
    expect(checks.map((i) => i.text)).toContain('Tasca 5 mm sul')
    expect(checks.every((i) => i.section !== 'personali')).toBe(true)
    expect(checks.map((i) => i.text)).not.toContain('Gengiva arrossata')
  })

  it('una voce verificata non viene richiesta di nuovo', () => {
    const s = seat('Placca 20%', 'Placca 35%')
    let d = draftOf(s)
    const checks = itemsToCheck(d, s)
    expect(checks).toHaveLength(2)
    for (const i of checks) d = confirmItem(d, i.id, ctx())
    expect(itemsToCheck(d, s)).toEqual([])
  })

  it('i numeri delle voci seguono gli appunti, anche dopo il riordino', () => {
    const s = seat('Richiamo tra 4 mesi', 'Gengiva arrossata')
    const d = draftOf(s)
    const labels = itemLabels(d)
    for (const i of d.items) expect(labels.get(i.id)).toMatch(new RegExp(`^${i.sources[0].segmentId.slice(1)}[a-z]?$`))
  })

  it('un campo confermato perde la conferma se il valore cambia', () => {
    const s = seat('Placca 20%')
    const before = setFieldConfirmed(draftOf(s), 'plaqueIndex', true, ctx())
    const s2 = editSegment(s, ref, 's1', { text: 'Placca 45%' }, 50)
    const after = composeDraft(s2, segmentsForOrganize(s2), before, ctx())
    expect(after.confirmedFields).toEqual(['plaqueIndex'])
    expect(staleConfirmations(before, after, '2026-12-22')).toEqual(['plaqueIndex'])
    expect(staleConfirmations(before, before, '2026-12-22')).toEqual([])
  })
})

describe('diario', () => {
  it('segnala le contraddizioni su entrambi gli appunti e riconosce le negazioni', () => {
    const f = diaryFlags(seat('Placca 20%', 'Placca 35%', 'Non sanguina al sondaggio'))
    expect(f.get('s1')!.issues.join()).toMatch(/20 e 35/)
    expect(f.get('s2')!.issues.join()).toMatch(/20 e 35/)
    expect(f.get('s3')).toEqual({ issues: [], negative: true })
  })
})

describe('note già in cartella', () => {
  it('restituisce solo le righe che la seduta non conosce', () => {
    const s = seat('Gengiva arrossata')
    expect(notesFromElsewhere({ notes: 'Gengiva arrossata.\nScritta altrove' }, s)).toEqual(['Scritta altrove'])
    expect(notesFromElsewhere({ notes: '' }, s)).toEqual([])
  })
  it('un testo uguale a un appunto personale resta "sconosciuto": non rivela e non nasconde nulla', () => {
    expect(notesFromElsewhere({ notes: 'Riga in cartella' }, seat(['Riga in cartella', 'personale']))).toEqual(['Riga in cartella'])
  })
})
