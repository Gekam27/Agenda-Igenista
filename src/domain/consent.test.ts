import { describe, expect, it } from 'vitest'
import type { Consent, ShareRecord } from '../data/types'
import { consentState, linkMustClose, refusedPurposes, shareState } from './informativa'

const T = (d: number, h = 10) => `2026-12-${String(d).padStart(2, '0')}T${h}:00:00.000Z`
const consent = (day: number, over: Partial<Consent> = {}, choices: Partial<Consent['choices']> = {}): Consent =>
  ({ id: `c${day}`, patientId: 'p', date: T(day).slice(0, 10), createdAt: T(day), updatedAt: T(day), choices: { cura: true, foto: true, condivisione: true, promemoria: true, ...choices }, ...over }) as Consent
const link = (day: number, photoIds: string[] = []) => ({ id: 's', patientId: 'p', createdAt: T(day), photoIds, method: 'link', linkId: 'l' }) as unknown as ShareRecord

describe('stato del consenso per finalità', () => {
  it('assente, dato, negato e revocato sono quattro cose diverse', () => {
    expect(consentState([], 'condivisione')).toBe('assente')
    expect(consentState([consent(1)], 'condivisione')).toBe('dato')
    expect(consentState([consent(1, {}, { condivisione: false })], 'condivisione')).toBe('negato')
    expect(consentState([consent(1, { revokedAt: T(2) })], 'condivisione')).toBe('revocato')
  })
  it('negare o revocare una finalità non tocca le altre', () => {
    const c = consent(1, { revoked: { promemoria: T(2) } }, { foto: false })
    expect(['foto', 'condivisione', 'promemoria'].map((p) => consentState([c], p as 'foto'))).toEqual(['negato', 'dato', 'revocato'])
    expect(refusedPurposes(c)).toBe('foto negate, promemoria revocati')
  })
  it('conta solo l’ultimo: un sì vecchio non copre un no nuovo, un sì nuovo vale dopo una revoca', () => {
    expect(consentState([consent(1), consent(2, {}, { condivisione: false })], 'condivisione')).toBe('negato')
    expect(consentState([consent(1), consent(2, { revokedAt: T(3) })], 'condivisione')).toBe('revocato')
    expect(consentState([consent(1, { revokedAt: T(2) }), consent(3)], 'condivisione')).toBe('dato')
  })
  it('il sì firmato copre dentista e ortodontista, non altri; il no vale per tutti', () => {
    expect(shareState([consent(1)], 'dentista')).toBe('dato')
    expect(shareState([consent(1)], 'altro')).toBe('assente')
    expect(shareState([consent(1, {}, { condivisione: false })], 'altro')).toBe('negato')
  })
})

describe('link già mandati', () => {
  it('restano aperti con consenso dato, assente o con un no a un’altra finalità', () => {
    expect(linkMustClose(link(2), [consent(1)], [])).toBe(false)
    expect(linkMustClose(link(2), [], [])).toBe(false)
    expect(linkMustClose(link(2), [consent(1, { revoked: { promemoria: T(3) } }, { foto: false })], [])).toBe(false)
  })
  it('si chiudono se la condivisione è negata o revocata, anche se il paziente poi rifirma', () => {
    expect(linkMustClose(link(2), [consent(1, { revoked: { condivisione: T(3) } })], [])).toBe(true)
    expect(linkMustClose(link(2), [consent(1), consent(3, {}, { condivisione: false })], [])).toBe(true)
    expect(linkMustClose(link(2), [consent(1, { revokedAt: T(3) }), consent(4)], [])).toBe(true)
    // Il link fatto dopo il nuovo sì resta.
    expect(linkMustClose(link(5), [consent(1, { revokedAt: T(3) }), consent(4)], [])).toBe(false)
  })
  it('revocate le foto si chiudono solo i link con foto, non quelli con soli documenti', () => {
    const c = [consent(1, { revoked: { foto: T(3) } })]
    const kinds = [{ id: 'rx', kind: 'radiografia' as const }, { id: 'doc', kind: 'documento' as const }]
    expect(linkMustClose(link(2), c, kinds)).toBe(false)
    expect(linkMustClose(link(2, ['doc']), c, kinds)).toBe(false)
    expect(linkMustClose(link(2, ['doc', 'rx']), c, kinds)).toBe(true)
    expect(linkMustClose(link(2, ['eliminata']), c, kinds)).toBe(true)
  })
})
