import { describe, expect, it } from 'vitest'
import { conflictDiff, conflictText, hiddenDiff, identityLine } from './conflictFields'

const names = { studio: (id: string) => ({ s1: 'Studio 1' })[id], treatment: () => undefined, patient: () => undefined }

describe('versioni da rivedere', () => {
  it('mostra solo i campi diversi, con nomi leggibili', () => {
    const d = conflictDiff(
      { id: 'x', updatedAt: '1', notes: 'B', studioId: 's1', status: 'fatto', date: '2026-12-19', perio: { teeth: { 11: { pd: [3, null, null, null, null, 4], bop: [true] } } } },
      { id: 'x', updatedAt: '2', notes: 'A', studioId: 's1', status: 'previsto', date: '2026-12-19' },
      names,
    )
    expect(d).toEqual([
      { key: 'notes', label: 'Note', lost: 'B', current: 'A' },
      { key: 'status', label: 'Stato', lost: 'Fatto', current: 'Previsto' },
      { key: 'perio', label: 'Cartella parodontale', lost: '11: vestibolare D 3 sanguina; palatale M 4', current: '(vuoto)' },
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

  it('sondaggio: mostra solo i denti diversi, con i valori di entrambe le versioni', () => {
    const t = (pd: number, more = {}) => ({ pd: [pd, 2, 2, 2, 2, 2], bop: Array(6).fill(false), ...more })
    const [d] = conflictDiff({ perio: { teeth: { 16: t(3), 26: t(3), 36: t(2) } } }, { perio: { teeth: { 16: t(8), 26: t(3), 36: { ...t(2), missing: true } } } }, names)
    expect(d.lost).toBe('16: vestibolare D 3, C 2, M 2; palatale D 2, C 2, M 2\n36: vestibolare D 2, C 2, M 2; linguale D 2, C 2, M 2')
    expect(d.current).toBe('16: vestibolare D 8, C 2, M 2; palatale D 2, C 2, M 2\n36: mancante')
  })

  it('gli oggetti si leggono voce per voce e due testi uguali non nascondono una differenza', () => {
    const consent = (foto: boolean, signature: string) => ({ choices: { cura: true, foto }, signature, revokedAt: undefined })
    const d = conflictDiff(consent(true, 'data:1'), consent(false, 'data:2'), names)
    expect(d[0]).toMatchObject({ label: 'Scelte', lost: 'Cura: Sì\nFoto: Sì', current: 'Cura: Sì\nFoto: No' })
    expect(d[1]).toMatchObject({ label: 'Firma', lost: 'Presente (diverso dall’attuale)', current: 'Presente' })
    const [pay] = conflictDiff({ pay: { model: 'seduta', amount: 30 } }, { pay: { model: 'seduta', amount: 40 } }, names)
    expect([pay.lost, pay.current]).toEqual(['Modello: seduta\nImporto: 30', 'Modello: seduta\nImporto: 40'])
  })

  it('ciò che cambia senza essere mostrabile si dichiara; le ore interne no', () => {
    const lost = { notes: 'x', notesHistory: [{ text: 'a' }], verAt: '1' }
    const current = { notes: 'x', notesHistory: [{ text: 'b' }], verAt: '2' }
    expect(conflictDiff(lost, current, names)).toEqual([])
    expect(hiddenDiff(lost, current)).toEqual(['versioni precedenti delle note'])
  })

  it('omonimi e sedute si distinguono', () => {
    expect(identityLine({ date: '2026-12-19', time: '09:30' }, '1980-05-01')).toMatch(/19.*30.*data di nascita.*1980/)
  })

  it('unica copia rimasta: anche lasciare cancellato chiede conferma; già cancellato: nessuna falsa scelta', () => {
    expect(conflictText({ kind: 'edit', tbl: 'visits' }, false).confirmKeep).toMatch(/unica rimasta/)
    expect(conflictText({ kind: 'edit', tbl: 'patients' }, false).confirmKeep).toMatch(/appuntamenti e visite/)
    expect(conflictText({ kind: 'deleted-elsewhere', tbl: 'visits' }, false).apply).toBeUndefined()
  })
})
