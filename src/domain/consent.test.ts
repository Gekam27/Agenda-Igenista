import { describe, expect, it } from 'vitest'
import type { Consent, ShareRecord } from '../data/types'
import { consentState, currentConsent, latestConsent, linkMustClose, refusedPurposes, revocationDraft, revocationsOf, shareState } from './informativa'

const T = (d: number, h = 10) => `2026-12-${String(d).padStart(2, '0')}T${h}:00:00.000Z`
const consent = (day: number, over: Partial<Consent> = {}, choices: Partial<Consent['choices']> = {}): Consent =>
  ({ id: `c${day}`, patientId: 'p', date: T(day).slice(0, 10), createdAt: T(day), updatedAt: T(day), choices: { cura: true, foto: true, condivisione: true, promemoria: true, ...choices }, ...over }) as Consent
const revoca = (id: string, at: string, revokes: Consent['revokes'], follows: string[] = []) => ({ ...consent(1), id, date: at.slice(0, 10), createdAt: at, revokes, follows }) as Consent
const link = (day: number, photoIds: string[] = []) => ({ id: 's', patientId: 'p', createdAt: T(day), photoIds, method: 'link', linkId: 'l' }) as unknown as ShareRecord

describe('stato del consenso per finalità', () => {
  it('assente, dato, negato e revocato sono quattro cose diverse', () => {
    expect(consentState([], 'condivisione')).toBe('assente')
    expect(consentState([consent(1)], 'condivisione')).toBe('dato')
    expect(consentState([consent(1, {}, { condivisione: false })], 'condivisione')).toBe('negato')
    expect(consentState([consent(1, { revokedAt: T(2) })], 'condivisione')).toBe('revocato')
  })
  it('negare o revocare una finalità non tocca le altre', () => {
    const c = [consent(1, {}, { foto: false }), revoca('r', T(2), ['promemoria'], ['c1'])]
    expect(['foto', 'condivisione', 'promemoria'].map((p) => consentState(c, p as 'foto'))).toEqual(['negato', 'dato', 'revocato'])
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
    expect(linkMustClose(link(2), [consent(1, {}, { foto: false }), revoca('r', T(3), ['promemoria'])], [])).toBe(false)
  })
  it('si chiudono se la condivisione è negata o revocata, anche se il paziente poi rifirma', () => {
    expect(linkMustClose(link(2), [consent(1), revoca('r', T(3), ['condivisione'])], [])).toBe(true)
    expect(linkMustClose(link(2), [consent(1), consent(3, {}, { condivisione: false })], [])).toBe(true)
    expect(linkMustClose(link(2), [consent(1, { revokedAt: T(3) }), consent(4)], [])).toBe(true)
    // Il link fatto dopo il nuovo sì resta.
    expect(linkMustClose(link(5), [consent(1, { revokedAt: T(3) }), consent(4)], [])).toBe(false)
  })
  it('revocate le foto si chiudono solo i link con foto, non quelli con soli documenti', () => {
    const c = [consent(1), revoca('r', T(3), ['foto'])]
    const kinds = [{ id: 'rx', kind: 'radiografia' as const }, { id: 'doc', kind: 'documento' as const }]
    expect(linkMustClose(link(2), c, kinds)).toBe(false)
    expect(linkMustClose(link(2, ['doc']), c, kinds)).toBe(false)
    expect(linkMustClose(link(2, ['doc', 'rx']), c, kinds)).toBe(true)
    expect(linkMustClose(link(2, ['eliminata']), c, kinds)).toBe(true)
  })
})

describe('più dispositivi', () => {
  it('due revoche fatte insieme senza rete restano entrambe', () => {
    const list = [consent(1), revoca('a', T(2, 10), ['condivisione'], ['c1']), revoca('b', T(2, 11), ['promemoria'], ['c1'])]
    expect(refusedPurposes(list)).toBe('condivisione revocata, promemoria revocati')
  })
  it('revoca fatta dopo, su un dispositivo che non aveva l’ultima firma: vale', () => {
    const list = [consent(1), consent(3, { follows: ['c1'] }), revoca('r', T(4), 'tutto', ['c1'])]
    expect(consentState(list, 'condivisione')).toBe('revocato')
    expect(currentConsent(list)).toBeUndefined()
  })
  it('orologio avanti: conta ciò che si sapeva, non l’ora', () => {
    // Il sì del 9 è firmato su un telefono avanti; il no vero arriva dopo, datato 5.
    expect(consentState([consent(9), consent(5, { follows: ['c9'] }, { condivisione: false })], 'condivisione')).toBe('negato')
    expect(consentState([consent(9), revoca('r', T(5), ['condivisione'], ['c9'])], 'condivisione')).toBe('revocato')
    // E un nuovo sì firmato conoscendo la revoca vale, anche se la revoca è datata dopo.
    expect(consentState([consent(1), revoca('r', T(9), 'tutto', ['c1']), consent(5, { follows: ['c1', 'r'] })], 'condivisione')).toBe('dato')
  })
  it('link creato senza sapere della revoca: si chiude anche dopo un nuovo sì; quello fatto dopo il nuovo sì resta', () => {
    const list = [consent(1), revoca('r', T(3), ['condivisione'], ['c1']), consent(6, { follows: ['c1', 'r'] })]
    expect(linkMustClose({ ...link(4), consentsSeen: ['c1'] }, list, [])).toBe(true)
    expect(linkMustClose({ ...link(7), consentsSeen: ['c1', 'r', 'c6'] }, list, [])).toBe(false)
    expect(linkMustClose({ ...link(7), consentsSeen: ['c6'] }, list, [])).toBe(false)
  })
  it('la riga di revoca: le versioni vecchie la leggono come un no, e la copia in PDF sa a chi appartiene', () => {
    const c1 = consent(1, {}, { foto: false })
    const d = revocationDraft([c1], 'condivisione', '2026-12-02')
    expect(d.choices).toEqual({ cura: true, foto: false, condivisione: false, promemoria: true })
    const r = { ...d, id: 'r', createdAt: T(2), updatedAt: T(2) } as Consent
    const list = [c1, r, consent(3, { follows: ['c1', 'r'] })]
    expect(revocationsOf(list, c1).map((x) => x.id)).toEqual(['r'])
    expect(revocationsOf(list, list[2])).toEqual([])
    expect(latestConsent([c1, r])?.id).toBe('c1')
  })
})
