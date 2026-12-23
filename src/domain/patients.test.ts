import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { normalize } from '../data/util'
import type { Consent, Patient } from '../data/types'
import { currentConsent } from './informativa'
import { findPossibleDuplicates } from './patients'

const P = (id: string, firstName: string, lastName: string, more: Partial<Patient> = {}): Patient => ({
  id, firstName, lastName, studioIds: [], createdAt: '', updatedAt: '', ...more,
})

describe('ricerca pazienti', () => {
  async function search(q: string, p: Partial<Patient> & { firstName: string; lastName: string }) {
    const { store } = await freshStore()
    await store.patients.save({ studioIds: [], ...p })
    await store.patients.save({ firstName: 'Altra', lastName: 'Persona', studioIds: [] })
    return (await store.patients.search(q)).map((x) => x.lastName)
  }

  it('telefono: spazi, trattini e prefisso non contano', async () => {
    const p = { firstName: 'Ada', lastName: 'Prova', phone: '+39 333 123-4567' }
    for (const q of ['3331234567', '333 1234567', '+39 3331234567', '1234567']) expect(await search(q, p), q).toEqual(['Prova'])
    expect(await search('+39 333 123 4567', { ...p, phone: '3331234567' })).toEqual(['Prova'])
    expect(await search('9999', p)).toEqual([])
  })

  it("apostrofo facoltativo nei cognomi (D'Angelo, Dangelo, D Angelo)", async () => {
    const p = { firstName: 'Ada', lastName: "D'Angelo" }
    for (const q of ['dangelo', "d'angelo", 'D’Angelo', 'd angelo', 'ada dangelo']) expect(await search(q, p), q).toEqual(["D'Angelo"])
  })

  it('nomi in altri alfabeti si trovano e non si confondono tra loro', async () => {
    expect(await search('Олена', { firstName: 'Олена', lastName: 'Шевченко' })).toEqual(['Шевченко'])
    expect(await search('王', { firstName: '伟', lastName: '王' })).toEqual(['王'])
    expect(normalize('Олена')).not.toBe(normalize('Іван'))
    expect(normalize('Èlia  Nicolò-Ñu')).toBe('elia nicolo nu')
  })
})

describe('possibili omonimi', () => {
  it('nome e cognome scambiati, apostrofi e altri alfabeti', () => {
    const all = [P('1', 'Mario', 'Rossi', { birthDate: '1970-01-01' }), P('2', 'Ada', "D'Angelo"), P('3', 'Олена', 'Шевченко')]
    expect(findPossibleDuplicates({ firstName: 'Rossi', lastName: 'Mario', birthDate: '1970-01-01' }, all)).toMatchObject([
      { patient: { id: '1' }, level: 'stesso_nome_e_data' },
    ])
    expect(findPossibleDuplicates({ firstName: 'Ada', lastName: 'Dangelo' }, all).map((d) => d.patient.id)).toEqual(['2'])
    expect(findPossibleDuplicates({ firstName: 'Олена', lastName: 'Шевченко' }, all).map((d) => d.patient.id)).toEqual(['3'])
    expect(findPossibleDuplicates({ firstName: 'Іван', lastName: 'Франко' }, all)).toEqual([])
  })
})

describe('consenso valido', () => {
  const c = (id: string, date: string, condivisione: boolean, revokedAt?: string) =>
    ({ id, date, createdAt: `${date}T10:00:00.000Z`, choices: { cura: true, foto: true, condivisione, promemoria: true }, revokedAt }) as unknown as Consent

  it("revocato l'ultimo, non torna valido quello di prima", () => {
    expect(currentConsent([c('vecchio', '2025-01-01', true), c('nuovo', '2026-01-01', false, '2026-02-01T00:00:00Z')])).toBeUndefined()
  })
  it('vale il più recente; una revoca fatta dopo su un consenso vecchio ferma anche quello (il dispositivo poteva non avere il nuovo)', () => {
    expect(currentConsent([c('vecchio', '2025-01-01', true, '2026-02-01T00:00:00Z'), c('nuovo', '2026-01-01', false)])).toBeUndefined()
    expect(currentConsent([])).toBeUndefined()
  })
})
