/**
 * QA Fase 1 — comandi puri di session.ts: stato → nuovo stato, MAI mutazioni dell'ingresso
 * (l'ingresso è congelato in profondità: una mutazione lancia TypeError), errori come ChairError.
 */
import { describe, expect, it } from 'vitest'
import { ChairError } from '../types'
import { loadPure, type QaSession } from './adapter'
import { PATIENTS, deepFreeze } from './fakes'

const ref = { visitId: 'qa-vis-puro', patientId: PATIENTS.a.id }
const NOW = Date.UTC(2026, 11, 22, 9, 0, 0)

describe('QA comandi puri', () => {
  it('nessun comando muta la seduta ricevuta', async () => {
    const P = await loadPure()
    let s: QaSession = deepFreeze(P.createSession(ref, NOW))
    const steps: ((x: QaSession) => QaSession)[] = [
      (x) => P.addSegment(x, ref, { id: 'a', text: 'Non presenta tartaro', source: 'tastiera' }, NOW + 1),
      (x) => P.addSegment(x, ref, { id: 'b', text: 'Placca 18', source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' }, NOW + 2),
      (x) => P.editSegment(x, ref, 'a', 'Non presenta tartaro sopragengivale', NOW + 3),
      (x) => P.redictateSegment(x, ref, 'b', { text: 'Placca 1', source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' }, NOW + 4),
      (x) => P.reorderSegments(x, ref, ['b', 'a'], NOW + 5),
      (x) => P.removeSegment(x, ref, 'a', NOW + 6),
      (x) => P.restoreSegment(x, ref, 'a', NOW + 7),
      (x) => P.pauseSession(x, NOW + 8),
      (x) => P.resumeSession(x, NOW + 9),
      (x) => P.undo(x, NOW + 10),
      (x) => P.redo(x, NOW + 11),
      (x) => P.closeSession(x, NOW + 12),
    ]
    for (const step of steps) {
      const before = JSON.stringify(s)
      const next = step(s)
      expect(JSON.stringify(s)).toBe(before)
      expect(next).not.toBe(s)
      s = deepFreeze(next)
    }
    expect(P.activeSegments(s).map((x) => x.text)).toEqual(['Placca 1', 'Non presenta tartaro sopragengivale'])
    expect(P.joinedText(s)).toContain('Placca 1')
    expect(s.status).toBe('chiusa')
  })

  it('errori come ChairError con codice stabile, ingresso intatto', async () => {
    const P = await loadPure()
    const s = deepFreeze(P.addSegment(P.createSession(ref, NOW), ref, { id: 'a', text: 'Placca 1', source: 'tastiera' }, NOW))
    const cases: [() => unknown, string][] = [
      [() => P.addSegment(s, { ...ref, patientId: PATIENTS.b.id }, { id: 'x', text: 'X', source: 'tastiera' }, NOW), 'paziente-diverso'],
      [() => P.addSegment(s, ref, { id: 'x', text: '  ', source: 'tastiera' }, NOW), 'testo-vuoto'],
      [() => P.editSegment(s, ref, 'nessuno', 'X', NOW), 'appunto-inesistente'],
      [() => P.reorderSegments(s, ref, ['a', 'a'], NOW), 'ordine-non-valido'],
      [() => P.redo(s, NOW), 'niente-da-ripristinare'],
      [() => P.addSegment(P.closeSession(s, NOW), ref, { id: 'y', text: 'Y', source: 'tastiera' }, NOW), 'seduta-chiusa'],
    ]
    for (const [fn, code] of cases) {
      let err: unknown
      try {
        fn()
      } catch (e) {
        err = e
      }
      expect(err, code).toBeInstanceOf(ChairError)
      expect((err as ChairError).code).toBe(code)
    }
  })

  it('operazioni nulle (remove di un cancellato, restore di un attivo, pausa in pausa) non entrano nella pila', async () => {
    const P = await loadPure()
    let s = P.addSegment(P.createSession(ref, NOW), ref, { id: 'a', text: 'Placca 1', source: 'tastiera' }, NOW)
    s = P.removeSegment(s, ref, 'a', NOW)
    const n = s.undo.length
    s = P.removeSegment(s, ref, 'a', NOW)
    s = P.restoreSegment(P.restoreSegment(s, ref, 'a', NOW), ref, 'a', NOW)
    expect(s.undo.length).toBe(n + 1)
    s = P.pauseSession(P.pauseSession(s, NOW), NOW)
    expect(s.undo.length).toBe(n + 1)
    expect(s.status).toBe('in-pausa')
  })
})
