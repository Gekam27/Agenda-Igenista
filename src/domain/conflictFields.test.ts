import { describe, expect, it } from 'vitest'
import { conflictDiff, conflictText } from './conflictFields'

const names = { studio: (id: string) => ({ s1: 'Studio 1' })[id], treatment: () => undefined, patient: () => undefined }

describe('versioni da rivedere', () => {
  it('mostra solo i campi diversi, con nomi leggibili', () => {
    const d = conflictDiff(
      { id: 'x', updatedAt: '1', notes: 'B', studioId: 's1', status: 'fatto', date: '2026-12-19', perio: { teeth: { 11: {}, 12: {} } } },
      { id: 'x', updatedAt: '2', notes: 'A', studioId: 's1', status: 'previsto', date: '2026-12-19' },
      names,
    )
    expect(d).toEqual([
      { key: 'notes', label: 'Note', lost: 'B', current: 'A' },
      { key: 'status', label: 'Stato', lost: 'Fatto', current: 'Previsto' },
      { key: 'perio', label: 'Cartella parodontale', lost: '2 denti registrati', current: '(vuoto)' },
    ])
  })

  it('le stesse chiavi in ordine diverso non sono una differenza', () => {
    expect(conflictDiff({ pay: { a: 1, b: 2 } }, { pay: { b: 2, a: 1 } }, names)).toEqual([])
  })

  it('un paziente cancellato altrove: la conferma dice che cancella tutto, e la modifica mai inviata è dichiarata', () => {
    const t = conflictText({ kind: 'deleted-elsewhere', tbl: 'patients', unsentEdit: true }, true)
    expect(t.apply).toBe('Conferma la cancellazione')
    expect(t.confirm).toMatch(/per sempre/)
    expect(t.what).toMatch(/quella modifica non c’è più/)
    expect(conflictText({ kind: 'deleted-elsewhere', tbl: 'patients' }, true).what).not.toMatch(/quella modifica/)
  })

  it('versione modificata di un elemento cancellato: si può ripristinare', () => {
    expect(conflictText({ kind: 'edit', tbl: 'visits' }, false).apply).toBe('Ripristina questa versione')
  })
})
