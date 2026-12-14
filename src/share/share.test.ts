import { describe, expect, it } from 'vitest'
import { jpegSize, PdfDoc, winAnsi, wrap } from './pdf'
import { buildPatientPdf, pdfFileName } from './patientPdf'
import { overdueForReview, yearsBefore } from '../domain/retention'
import type { Patient, Visit } from '../data/types'

// JPEG minimo: SOI + SOF0 (8x4, 3 componenti) + EOI.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 4, 0, 8, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])
const latin = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('')

const patient: Patient = {
  id: 'p1', createdAt: '2010-01-01T00:00:00Z', updatedAt: '', firstName: 'Lucía', lastName: "D'Amico",
  birthDate: '1980-05-02', studioIds: [], allergies: 'lattice', phone: '333 1234567',
}
const visit: Visit = {
  id: 'v1', createdAt: '', updatedAt: '', patientId: 'p1', date: '2026-06-12', notes: 'tasche 5 mm zona 36 (sanguinamento)',
  plaqueIndex: 22, probing: '36 D 5 mm',
}

describe('PDF', () => {
  it('legge le dimensioni del JPEG e codifica in WinAnsi', () => {
    expect(jpegSize(JPEG)).toEqual({ width: 8, height: 4, components: 3 })
    expect(winAnsi('è')).toBe(0xe8)
    expect(winAnsi('€')).toBe(0x80)
    expect(winAnsi('😀')).toBe(63)
  })

  it('va a capo e spezza parole lunghe', () => {
    const lines = wrap('uno due tre quattro cinque sei sette', 10, 60)
    expect(lines.length).toBeGreaterThan(1)
    expect(wrap('a'.repeat(200), 10, 50).length).toBeGreaterThan(3)
    expect(wrap('riga1\nriga2', 10, 500)).toEqual(['riga1', 'riga2'])
  })

  it('produce un PDF valido con xref corretto', () => {
    const doc = new PdfDoc()
    doc.paragraph('Ciao (prova) àèì')
    doc.jpeg(JPEG, 48, 100, 100, 100)
    const s = latin(doc.build())
    expect(s.startsWith('%PDF-1.4')).toBe(true)
    expect(s).toContain('(Ciao \\(prova\\) \\340\\350\\354)')
    const xref = Number(/startxref\n(\d+)/.exec(s)![1])
    expect(s.slice(xref, xref + 4)).toBe('xref')
    // Ogni offset della tabella punta davvero al suo oggetto.
    const entries = s.slice(xref).split('\n').slice(3).filter((l) => / n $/.test(l))
    entries.forEach((l, i) => expect(s.slice(Number(l.slice(0, 10)), Number(l.slice(0, 10)) + 7)).toBe(`${i + 1} 0 obj`))
  })

  it('include solo i campi scelti', () => {
    const base = { patient, visits: [visit], photos: [], studios: new Map(), treatments: new Map(), recipient: 'Dott. Bianchi', date: '2026-12-14' }
    const full = latin(buildPatientPdf({ ...base, fields: ['anagrafica', 'avvertenze', 'visite', 'indici', 'sondaggio'] }))
    expect(full).toContain('lattice')
    expect(full).toContain('Placca 22%')
    expect(full).toContain('Sondaggio: 36 D 5 mm')
    const min = latin(buildPatientPdf({ ...base, fields: ['visite'] }))
    expect(min).not.toContain('lattice')
    expect(min).not.toContain('Amico')
    expect(min).not.toContain('Placca')
    expect(min).not.toContain('333')
    expect(min).toContain('tasche 5 mm')
  })

  it('nome del file senza accenti né apostrofi', () => {
    expect(pdfFileName(patient, '2026-12-14')).toBe('Scheda-D-Amico-L-2026-12-14.pdf')
  })
})

describe('conservazione', () => {
  it('trova le schede senza attività da oltre 10 anni', () => {
    const old: Patient = { ...patient, id: 'old', createdAt: '2012-01-01T00:00:00Z' }
    const recent: Patient = { ...patient, id: 'new', createdAt: '2012-01-01T00:00:00Z' }
    const visits: Visit[] = [
      { ...visit, patientId: 'old', date: '2015-03-01' },
      { ...visit, patientId: 'new', date: '2015-03-01' },
      { ...visit, patientId: 'new', date: '2020-03-01' },
    ]
    const res = overdueForReview([old, recent], visits, [], '2026-12-14')
    expect(res.map((r) => [r.patient.id, r.lastActivity])).toEqual([['old', '2015-03-01']])
    expect(yearsBefore('2028-02-29', 10)).toBe('2018-02-28')
  })
})
