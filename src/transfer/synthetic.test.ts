// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { verifyApprovedNote } from '../domain/chair/organize/approve'
import { buildTransferPayload } from './payload'
import { SYNTHETIC_PERSONAL_MARKER, syntheticApprovedVisit } from './synthetic'

describe('nota sintetica di prova', () => {
  it('passa dal motore reale, è approvata e non contiene il personale', () => {
    const { visit, patient } = syntheticApprovedVisit(new Date('2026-12-22T10:00:00Z'))
    expect(verifyApprovedNote(visit.approvedNote!)).toBe(true)
    expect(visit.notes).toBe(visit.approvedNote!.text)
    expect(JSON.stringify(visit.approvedNote)).not.toContain(SYNTHETIC_PERSONAL_MARKER)
    const p = buildTransferPayload({ visit, patient, now: new Date('2026-12-22T10:00:00Z') })
    expect(JSON.stringify(p)).not.toContain(SYNTHETIC_PERSONAL_MARKER)
    expect(p.patient).toEqual({ initials: 'P.S.', birthDate: '1980-01-01' })
    expect(p.sections.length).toBeGreaterThanOrEqual(3)
    expect(JSON.stringify(p)).toMatch(/18%/)
    // l'originale della riga normalizzata resta nella nota approvata (decisione di Mario)
    expect(visit.approvedNote!.originals).toContainEqual({ section: 'indici', line: 'Indice di placca 18%', original: 'indice di placca diciotto per cento' })
  })
})
