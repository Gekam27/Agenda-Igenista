import { describe, expect, it } from 'vitest'
import {
  UNDO_LIMIT,
  activeSegments,
  addSegment,
  canRedo,
  canUndo,
  closeSession,
  createSession,
  defaultProcessing,
  editSegment,
  findSegment,
  isVoiceSource,
  joinedText,
  pauseSession,
  redictateSegment,
  redo,
  removeSegment,
  reorderSegments,
  restoreSegment,
  resumeSession,
  segmentUsedServer,
  undo,
  type ChairSession,
  type NewSegmentInput,
  type SessionRef,
} from './session'
import { ChairError, type ChairErrorCode } from './types'

// Dati esclusivamente sintetici.
const REF: SessionRef = { visitId: 'v-1', patientId: 'p-rossi-a' }
const T0 = 1_000_000

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const x of Object.values(v as Record<string, unknown>)) deepFreeze(x)
  }
  return v
}

function expectCode(fn: () => unknown, code: ChairErrorCode): void {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(ChairError)
    expect((e as ChairError).code).toBe(code)
    return
  }
  throw new Error(`atteso ChairError ${code}, nessun errore`)
}

/**
 * Stato VISIBILE della seduta: appunti attivi in ordine con testo e provenienza correnti. Dopo la revisione
 * finale #4 undo/redo riportano esattamente questo; la cronologia (`versions`) e il cestino possono crescere.
 */
const view = (s: ChairSession) =>
  activeSegments(s).map(({ id, seq, text, source, engine, processing, incomplete }) => ({ id, seq, text, source, engine, processing, incomplete }))

const manual = (id: string, text: string): NewSegmentInput => ({ id, text, source: 'tastiera' })
const voice = (id: string, text: string, incomplete = false): NewSegmentInput => ({
  id,
  text,
  source: 'voce-locale',
  engine: 'webspeech-local',
  incomplete,
})

/** Seduta congelata con gli appunti dati (manuali). */
function withSegments(...texts: string[]): ChairSession {
  let s = createSession(REF.visitId, REF.patientId, T0)
  texts.forEach((t, i) => {
    s = addSegment(s, REF, manual(`s${i + 1}`, t), T0 + i + 1)
  })
  return deepFreeze(s)
}

const ids = (s: ChairSession) => activeSegments(s).map((x) => x.id)

describe('createSession', () => {
  it('crea una seduta vuota e attiva', () => {
    const s = createSession('v-1', 'p-1', T0)
    expect(s).toEqual({ schema: 2, visitId: 'v-1', patientId: 'p-1', status: 'attiva', segments: [], undo: [], redo: [], createdAt: T0, updatedAt: T0 })
    expect(joinedText(s)).toBe('')
  })
  it('rifiuta id vuoti', () => {
    expect(() => createSession('', 'p', T0)).toThrow()
    expect(() => createSession('v', '', T0)).toThrow()
  })
})

describe('addSegment', () => {
  it('aggiunge in fondo con provenienza e prima versione', () => {
    const s0 = deepFreeze(createSession(REF.visitId, REF.patientId, T0))
    const s1 = addSegment(s0, REF, voice('a', '  Sanguinamento al 16  '), T0 + 5)
    const a = findSegment(s1, 'a')!
    expect(a).toMatchObject({
      visitId: 'v-1',
      patientId: 'p-rossi-a',
      seq: 0,
      source: 'voce-locale',
      engine: 'webspeech-local',
      processing: 'dichiarato-dal-browser',
      rawText: '  Sanguinamento al 16  ',
      text: 'Sanguinamento al 16',
      incomplete: false,
      deleted: false,
      visibility: 'clinico',
      createdAt: T0 + 5,
      updatedAt: T0 + 5,
    })
    expect(a.versions).toEqual([
      { text: 'Sanguinamento al 16', source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser', at: T0 + 5, reason: 'creato', visibility: 'clinico' },
    ])
    expect(s1.undo).toHaveLength(1)
    expect(s1.updatedAt).toBe(T0 + 5)
    expect(s0.segments).toHaveLength(0)
  })

  it('processing predefinito per sorgente, esplicito rispettato', () => {
    expect(defaultProcessing('voce-locale')).toBe('dichiarato-dal-browser')
    expect(defaultProcessing('voce-online')).toBe('server')
    expect(defaultProcessing('tastiera')).toBe('sconosciuto')
    expect(defaultProcessing('frase-rapida')).toBe('sconosciuto')
    let s = withSegments()
    s = addSegment(s, REF, { id: 'o', text: 'x', source: 'voce-online', engine: 'safari-online' }, T0 + 1)
    s = addSegment(s, REF, { id: 'q', text: 'Controllo tra 6 mesi', source: 'frase-rapida' }, T0 + 2)
    s = addSegment(s, REF, { id: 'k', text: 'y', source: 'voce-locale', processing: 'sconosciuto' }, T0 + 3)
    expect(findSegment(s, 'o')!.processing).toBe('server')
    expect(findSegment(s, 'q')!.processing).toBe('sconosciuto')
    expect(findSegment(s, 'q')!.engine).toBeUndefined()
    expect(findSegment(s, 'k')!.processing).toBe('sconosciuto')
    expect(isVoiceSource('voce-online')).toBe(true)
    expect(isVoiceSource('frase-rapida')).toBe(false)
  })

  it('mantiene il flag incomplete', () => {
    const s = addSegment(withSegments(), REF, voice('a', 'Tasca 5 mm', true), T0 + 1)
    expect(findSegment(s, 'a')!.incomplete).toBe(true)
  })

  it('testo vuoto o solo spazi → testo-vuoto', () => {
    const s = withSegments()
    expectCode(() => addSegment(s, REF, manual('a', ''), T0), 'testo-vuoto')
    expectCode(() => addSegment(s, REF, manual('a', ' \n\t '), T0), 'testo-vuoto')
  })

  it('doppia pressione con lo stesso id e contenuto: nessun effetto, nessun annulla', () => {
    const s1 = deepFreeze(addSegment(withSegments(), REF, voice('a', 'Placca 30%'), T0 + 1))
    expect(addSegment(s1, REF, voice('a', 'Placca 30%'), T0 + 2)).toBe(s1)
    // anche dopo modifica o cancellazione: l'id resta suo
    const s2 = deepFreeze(editSegment(s1, REF, 'a', { text: 'Placca 35%' }, T0 + 3))
    expect(addSegment(s2, REF, voice('a', 'Placca 30%'), T0 + 4)).toBe(s2)
    const s3 = deepFreeze(removeSegment(s2, REF, 'a', T0 + 5))
    expect(addSegment(s3, REF, voice('a', 'Placca 30%'), T0 + 6)).toBe(s3)
  })

  it('stesso id con contenuto diverso → id-duplicato (mai sovrascrivere)', () => {
    const s1 = addSegment(withSegments(), REF, voice('a', 'Placca 30%'), T0 + 1)
    expectCode(() => addSegment(s1, REF, voice('a', 'Placca 3%'), T0 + 2), 'id-duplicato')
    expectCode(() => addSegment(s1, REF, { ...voice('a', 'Placca 30%'), source: 'tastiera', engine: undefined }, T0 + 2), 'id-duplicato')
    expect(findSegment(s1, 'a')!.text).toBe('Placca 30%')
  })

  it('id obbligatorio', () => {
    expect(() => addSegment(withSegments(), REF, manual('', 'x'), T0)).toThrow()
  })

  it('voce in pausa → seduta-in-pausa; a mano sì', () => {
    const p = deepFreeze(pauseSession(withSegments(), REF, T0 + 1))
    expectCode(() => addSegment(p, REF, voice('a', 'x'), T0 + 2), 'seduta-in-pausa')
    expectCode(() => addSegment(p, REF, { id: 'a', text: 'x', source: 'voce-online' }, T0 + 2), 'seduta-in-pausa')
    expect(activeSegments(addSegment(p, REF, manual('a', 'x'), T0 + 2))).toHaveLength(1)
    expect(activeSegments(addSegment(p, REF, { id: 'b', text: 'y', source: 'frase-rapida' }, T0 + 2))).toHaveLength(1)
  })

  it('seduta chiusa → seduta-chiusa', () => {
    const c = closeSession(withSegments('a'), REF, T0 + 9)
    expectCode(() => addSegment(c, REF, manual('z', 'x'), T0 + 10), 'seduta-chiusa')
  })

  it('l’orologio che torna indietro non fa scendere i tempi', () => {
    const s = addSegment(withSegments('a'), REF, manual('z', 'x'), T0 - 50_000)
    expect(s.updatedAt).toBe(T0 + 1)
    expect(findSegment(s, 'z')!.createdAt).toBe(T0 + 1)
  })
})

describe('isolamento tra pazienti e sedute', () => {
  const s = withSegments('Gengive arrossate')
  const omonimo: SessionRef = { visitId: 'v-1', patientId: 'p-rossi-b' } // stesso nome "Mario Rossi", altro id
  const altraVisita: SessionRef = { visitId: 'v-2', patientId: 'p-rossi-a' }

  const cmds: [string, (r: SessionRef) => unknown][] = [
    ['add', (r) => addSegment(s, r, manual('n', 'x'), T0)],
    ['edit', (r) => editSegment(s, r, 's1', { text: 'y' }, T0)],
    ['redictate', (r) => redictateSegment(s, r, 's1', { text: 'y', source: 'voce-locale' }, T0)],
    ['remove', (r) => removeSegment(s, r, 's1', T0)],
    ['restore', (r) => restoreSegment(s, r, 's1', T0)],
    ['reorder', (r) => reorderSegments(s, r, ['s1'], T0)],
    ['pause', (r) => pauseSession(s, r, T0)],
    ['resume', (r) => resumeSession(s, r, T0)],
    ['close', (r) => closeSession(s, r, T0)],
    ['undo', (r) => undo(s, r, T0)],
    ['redo', (r) => redo(s, r, T0)],
  ]
  for (const [name, fn] of cmds) {
    it(`${name}: paziente omonimo (altro patientId) → paziente-diverso`, () => expectCode(() => fn(omonimo), 'paziente-diverso'))
    it(`${name}: altra visita → seduta-inesistente`, () => expectCode(() => fn(altraVisita), 'seduta-inesistente'))
  }

  it('un appunto eredita sempre visitId/patientId della seduta', () => {
    const t = addSegment(s, REF, manual('n', 'x'), T0 + 5)
    for (const seg of t.segments) expect([seg.visitId, seg.patientId]).toEqual([REF.visitId, REF.patientId])
  })
})

describe('editSegment', () => {
  it('modifica, conserva cronologia, rawText intatto, spegne incomplete', () => {
    let s = addSegment(withSegments(), REF, voice('a', 'Tasca 4 mm al 36', true), T0 + 1)
    s = deepFreeze(s)
    const t = editSegment(s, REF, 'a', { text: ' Tasca 5 mm al 36 ' }, T0 + 2)
    const a = findSegment(t, 'a')!
    expect(a.text).toBe('Tasca 5 mm al 36')
    expect(a.rawText).toBe('Tasca 4 mm al 36')
    expect(a.incomplete).toBe(false)
    expect(a.source).toBe('tastiera')
    expect(a.engine).toBeUndefined()
    expect(a.processing).toBe('sconosciuto')
    expect(a.versions.map((v) => [v.text, v.reason, v.source])).toEqual([
      ['Tasca 4 mm al 36', 'creato', 'voce-locale'],
      ['Tasca 5 mm al 36', 'modificato', 'tastiera'],
    ])
    expect(a.updatedAt).toBe(T0 + 2)
    expect(a.createdAt).toBe(T0 + 1)
    expect(t.undo.at(-1)!.kind).toBe('modifica')
  })
  it('sorgente frase-rapida', () => {
    const t = editSegment(withSegments('a'), REF, 's1', { text: 'b', source: 'frase-rapida' }, T0 + 9)
    expect(findSegment(t, 's1')!.source).toBe('frase-rapida')
  })
  it('testo identico: nessun effetto', () => {
    const s = withSegments('Nessun sanguinamento')
    expect(editSegment(s, REF, 's1', { text: '  Nessun sanguinamento ' }, T0 + 9)).toBe(s)
  })
  it('testo identico su appunto incompleto: conferma (spegne il segno, annullabile, nessuna versione)', () => {
    const s = deepFreeze(addSegment(withSegments(), REF, voice('a', 'Non eseguito', true), T0 + 1))
    const t = editSegment(s, REF, 'a', { text: 'Non eseguito' }, T0 + 2)
    expect(findSegment(t, 'a')!.incomplete).toBe(false)
    expect(findSegment(t, 'a')!.versions).toHaveLength(1)
    expect(findSegment(undo(t, REF, T0 + 3), 'a')!.incomplete).toBe(true)
  })
  it('errori', () => {
    const s = withSegments('a')
    expectCode(() => editSegment(s, REF, 'zz', { text: 'x' }, T0), 'appunto-inesistente')
    expectCode(() => editSegment(s, REF, 's1', { text: '   ' }, T0), 'testo-vuoto')
    expectCode(() => editSegment(closeSession(s, REF, T0), REF, 's1', { text: 'x' }, T0), 'seduta-chiusa')
  })
  it('consentita in pausa e su appunto nel cestino', () => {
    const p = pauseSession(withSegments('a'), REF, T0 + 5)
    expect(findSegment(editSegment(p, REF, 's1', { text: 'b' }, T0 + 6), 's1')!.text).toBe('b')
    const d = removeSegment(withSegments('a'), REF, 's1', T0 + 5)
    const e = editSegment(d, REF, 's1', { text: 'b' }, T0 + 6)
    expect(findSegment(e, 's1')).toMatchObject({ text: 'b', deleted: true })
  })
})

describe('redictateSegment', () => {
  it('sostituisce il testo e conserva la versione precedente con la sua provenienza', () => {
    const s = deepFreeze(addSegment(withSegments(), REF, voice('a', 'Placca 13%'), T0 + 1))
    const t = redictateSegment(s, REF, 'a', { text: 'Placca 30%', source: 'voce-online', engine: 'safari-online' }, T0 + 2)
    const a = findSegment(t, 'a')!
    expect(a).toMatchObject({ text: 'Placca 30%', rawText: 'Placca 13%', source: 'voce-online', engine: 'safari-online', processing: 'server' })
    expect(a.versions.map((v) => [v.text, v.reason, v.processing, v.engine])).toEqual([
      ['Placca 13%', 'creato', 'dichiarato-dal-browser', 'webspeech-local'],
      ['Placca 30%', 'ridettato', 'server', 'safari-online'],
    ])
    expect(segmentUsedServer(a)).toBe(true)
    expect(t.undo.at(-1)!.kind).toBe('ridettatura')
    // tornando a un motore locale la traccia del server resta in cronologia
    const u = redictateSegment(t, REF, 'a', { text: 'Placca 31%', source: 'voce-locale', engine: 'webspeech-local' }, T0 + 3)
    expect(findSegment(u, 'a')!.processing).toBe('dichiarato-dal-browser')
    expect(segmentUsedServer(findSegment(u, 'a')!)).toBe(true)
  })
  it('senza engine: engine tolto', () => {
    const s = addSegment(withSegments(), REF, voice('a', 'x'), T0 + 1)
    const t = redictateSegment(s, REF, 'a', { text: 'y', source: 'voce-locale' }, T0 + 2)
    expect('engine' in findSegment(t, 'a')!).toBe(false)
  })
  it('incomplete dal nuovo risultato', () => {
    const s = addSegment(withSegments(), REF, voice('a', 'x'), T0 + 1)
    expect(findSegment(redictateSegment(s, REF, 'a', { text: 'y', source: 'voce-locale', incomplete: true }, T0 + 2), 'a')!.incomplete).toBe(true)
  })
  it('identico: nessun effetto', () => {
    const s = deepFreeze(addSegment(withSegments(), REF, voice('a', 'x'), T0 + 1))
    expect(redictateSegment(s, REF, 'a', { text: 'x', source: 'voce-locale', engine: 'webspeech-local' }, T0 + 2)).toBe(s)
  })
  it('errori', () => {
    const s = withSegments('a')
    expectCode(() => redictateSegment(s, REF, 'zz', { text: 'x', source: 'voce-locale' }, T0), 'appunto-inesistente')
    expectCode(() => redictateSegment(s, REF, 's1', { text: '', source: 'voce-locale' }, T0), 'testo-vuoto')
    expectCode(() => redictateSegment(pauseSession(s, REF, T0), REF, 's1', { text: 'x', source: 'voce-locale' }, T0), 'seduta-in-pausa')
    expectCode(() => redictateSegment(closeSession(s, REF, T0), REF, 's1', { text: 'x', source: 'voce-locale' }, T0), 'seduta-chiusa')
  })
  it('segmentUsedServer falso per sola voce locale', () => {
    const s = addSegment(withSegments(), REF, voice('a', 'x'), T0 + 1)
    expect(segmentUsedServer(findSegment(s, 'a')!)).toBe(false)
  })
})

describe('removeSegment / restoreSegment', () => {
  it('cancella nel cestino e ricompatta seq; ripristina nella posizione originale', () => {
    const s = withSegments('a', 'b', 'c', 'd')
    const t = deepFreeze(removeSegment(s, REF, 's2', T0 + 10))
    expect(ids(t)).toEqual(['s1', 's3', 's4'])
    expect(activeSegments(t).map((x) => x.seq)).toEqual([0, 1, 2])
    expect(findSegment(t, 's2')).toMatchObject({ deleted: true, seq: 1 })
    expect(joinedText(t)).toBe('a\nc\nd')
    const u = restoreSegment(t, REF, 's2', T0 + 11)
    expect(ids(u)).toEqual(['s1', 's2', 's3', 's4'])
    expect(activeSegments(u).map((x) => x.seq)).toEqual([0, 1, 2, 3])
    expect(u.undo.map((o) => o.kind).slice(-2)).toEqual(['cancellazione', 'ripristino'])
  })
  it('ripristino in fondo se nel frattempo gli attivi sono meno', () => {
    let s: ChairSession = withSegments('a', 'b', 'c', 'd')
    s = removeSegment(s, REF, 's4', T0 + 10)
    s = removeSegment(s, REF, 's1', T0 + 11)
    s = removeSegment(s, REF, 's2', T0 + 12)
    s = restoreSegment(s, REF, 's4', T0 + 13)
    expect(ids(s)).toEqual(['s3', 's4'])
  })
  it('idempotenti', () => {
    const s = withSegments('a')
    expect(restoreSegment(s, REF, 's1', T0)).toBe(s)
    const t = deepFreeze(removeSegment(s, REF, 's1', T0 + 9))
    expect(removeSegment(t, REF, 's1', T0 + 10)).toBe(t)
  })
  it('errori', () => {
    const s = withSegments('a')
    expectCode(() => removeSegment(s, REF, 'x', T0), 'appunto-inesistente')
    expectCode(() => restoreSegment(s, REF, 'x', T0), 'appunto-inesistente')
    const c = closeSession(removeSegment(s, REF, 's1', T0 + 9), REF, T0 + 10)
    expectCode(() => restoreSegment(c, REF, 's1', T0 + 11), 'seduta-chiusa')
    expectCode(() => removeSegment(closeSession(s, REF, T0 + 9), REF, 's1', T0 + 11), 'seduta-chiusa')
  })
  it('consentiti in pausa', () => {
    const p = pauseSession(withSegments('a', 'b'), REF, T0 + 5)
    const t = removeSegment(p, REF, 's1', T0 + 6)
    expect(ids(t)).toEqual(['s2'])
    expect(ids(restoreSegment(t, REF, 's1', T0 + 7))).toEqual(['s1', 's2'])
  })
})

describe('reorderSegments', () => {
  const s = withSegments('a', 'b', 'c')
  it('applica una permutazione completa', () => {
    const t = reorderSegments(s, REF, ['s3', 's1', 's2'], T0 + 9)
    expect(ids(t)).toEqual(['s3', 's1', 's2'])
    expect(joinedText(t)).toBe('c\na\nb')
    expect(t.undo.at(-1)).toMatchObject({ kind: 'riordino', orderBefore: ['s1', 's2', 's3'], orderAfter: ['s3', 's1', 's2'] })
    // gli appunti non cambiano updatedAt per un riordino, solo seq
    expect(findSegment(t, 's1')!.updatedAt).toBe(findSegment(s, 's1')!.updatedAt)
  })
  it('stesso ordine: nessun effetto', () => {
    expect(reorderSegments(s, REF, ['s1', 's2', 's3'], T0 + 9)).toBe(s)
  })
  it.each([
    ['mancante', ['s1', 's2']],
    ['doppio', ['s1', 's2', 's2']],
    ['doppio con lunghezza giusta', ['s1', 's1', 's3']],
    ['estraneo', ['s1', 's2', 'zz']],
    ['in più', ['s1', 's2', 's3', 'zz']],
    ['vuoto', []],
  ])('%s → ordine-non-valido', (_n, order) => {
    expectCode(() => reorderSegments(s, REF, order, T0 + 9), 'ordine-non-valido')
  })
  it('un cancellato nell’ordine → ordine-non-valido', () => {
    const t = removeSegment(s, REF, 's2', T0 + 9)
    expectCode(() => reorderSegments(t, REF, ['s1', 's2', 's3'], T0 + 10), 'ordine-non-valido')
    expect(ids(reorderSegments(t, REF, ['s3', 's1'], T0 + 10))).toEqual(['s3', 's1'])
  })
  it('seduta vuota: ordine vuoto è valido e senza effetto', () => {
    const e = withSegments()
    expect(reorderSegments(e, REF, [], T0)).toBe(e)
  })
  it('consentito in pausa, non a seduta chiusa', () => {
    expect(ids(reorderSegments(pauseSession(s, REF, T0 + 1), REF, ['s2', 's1', 's3'], T0 + 2))).toEqual(['s2', 's1', 's3'])
    expectCode(() => reorderSegments(closeSession(s, REF, T0 + 1), REF, ['s2', 's1', 's3'], T0 + 2), 'seduta-chiusa')
  })
  it('l’array passato non viene conservato per riferimento', () => {
    const order = ['s2', 's1', 's3']
    const t = reorderSegments(s, REF, order, T0 + 2)
    order.reverse()
    expect(ids(t)).toEqual(['s2', 's1', 's3'])
  })
})

describe('pausa, ripresa, chiusura', () => {
  it('pausa e ripresa idempotenti, non annullabili', () => {
    const s = withSegments('a')
    const p = deepFreeze(pauseSession(s, REF, T0 + 5))
    expect(p.status).toBe('in-pausa')
    expect(p.undo).toBe(s.undo)
    expect(pauseSession(p, REF, T0 + 6)).toBe(p)
    const r = deepFreeze(resumeSession(p, REF, T0 + 7))
    expect(r.status).toBe('attiva')
    expect(resumeSession(r, REF, T0 + 8)).toBe(r)
    // undo dopo pausa/ripresa annulla l'ultima operazione sugli appunti, non la pausa
    expect(activeSegments(undo(r, REF, T0 + 9))).toHaveLength(0)
  })
  it('chiusura: solo lettura, pile svuotate, cestino conservato, idempotente', () => {
    let s: ChairSession = withSegments('a', 'b')
    s = removeSegment(s, REF, 's2', T0 + 5)
    const c = deepFreeze(closeSession(s, REF, T0 + 6))
    expect(c.status).toBe('chiusa')
    expect(c.undo).toEqual([])
    expect(c.redo).toEqual([])
    expect(c.segments).toHaveLength(2)
    expect(closeSession(c, REF, T0 + 7)).toBe(c)
    expect(joinedText(c)).toBe('a')
    expect(canUndo(c)).toBe(false)
    expect(canRedo(c)).toBe(false)
    expectCode(() => pauseSession(c, REF, T0), 'seduta-chiusa')
    expectCode(() => resumeSession(c, REF, T0), 'seduta-chiusa')
    expectCode(() => undo(c, REF, T0), 'seduta-chiusa')
    expectCode(() => redo(c, REF, T0), 'seduta-chiusa')
  })
  it('chiudere una seduta in pausa', () => {
    expect(closeSession(pauseSession(withSegments(), REF, T0), REF, T0).status).toBe('chiusa')
  })
})

describe('undo / redo', () => {
  it('pile vuote → errori', () => {
    const s = withSegments()
    expectCode(() => undo(s, REF, T0), 'niente-da-annullare')
    expectCode(() => redo(s, REF, T0), 'niente-da-ripristinare')
    expect(canUndo(s)).toBe(false)
  })

  it('ogni tipo di operazione si annulla e si ripristina esattamente', () => {
    const base = deepFreeze(addSegment(withSegments('a', 'b', 'c'), REF, voice('v', 'Tasca 6 mm', true), T0 + 10))
    const ops: [string, (s: ChairSession) => ChairSession][] = [
      ['aggiunta', (s) => addSegment(s, REF, manual('n', 'nuovo'), T0 + 20)],
      ['modifica', (s) => editSegment(s, REF, 's2', { text: 'b2' }, T0 + 20)],
      ['conferma', (s) => editSegment(s, REF, 'v', { text: 'Tasca 6 mm' }, T0 + 20)],
      ['ridettatura', (s) => redictateSegment(s, REF, 'v', { text: 'Tasca 5 mm', source: 'voce-online' }, T0 + 20)],
      ['cancellazione', (s) => removeSegment(s, REF, 's2', T0 + 20)],
      ['ripristino', (s) => restoreSegment(removeSegment(s, REF, 's1', T0 + 15), REF, 's1', T0 + 20)],
      ['riordino', (s) => reorderSegments(s, REF, ['v', 's3', 's1', 's2'], T0 + 20)],
    ]
    for (const [name, op] of ops) {
      const after = deepFreeze(op(base))
      expect(after, name).not.toBe(base)
      const u = deepFreeze(undo(after, REF, T0 + 30))
      const expected = name === 'ripristino' ? removeSegment(base, REF, 's1', T0 + 15) : base
      expect(view(u), name).toEqual(view(expected))
      // niente testo distrutto: ogni appunto di prima c'è ancora, con la cronologia almeno lunga come prima
      for (const seg of after.segments) expect(findSegment(u, seg.id)!.versions.length, name).toBeGreaterThanOrEqual(seg.versions.length)
      expect(canRedo(u), name).toBe(true)
      const r = redo(u, REF, T0 + 31)
      expect(view(r), name).toEqual(view(after))
      expect(r.undo, name).toEqual(after.undo)
      expect(r.redo, name).toEqual([])
    }
  })

  it('revisione finale #4: annullare l’aggiunta sposta l’appunto nel cestino (il testo resta); redo lo rimette', () => {
    const s = addSegment(withSegments('a'), REF, manual('n', 'Tasca 6 mm sul 17, non sanguina'), T0 + 5)
    const u = undo(s, REF, T0 + 6)
    const trashed = findSegment(u, 'n')!
    expect(trashed).toMatchObject({ deleted: true, text: 'Tasca 6 mm sul 17, non sanguina' })
    expect(joinedText(u)).toBe('a')
    const r = redo(u, REF, T0 + 7)
    expect(findSegment(r, 'n')).toMatchObject({ deleted: false, seq: 1, text: 'Tasca 6 mm sul 17, non sanguina' })
    // dal cestino si può anche ripristinare a mano (nuovo comando, svuota redo)
    const back = restoreSegment(u, REF, 'n', T0 + 8)
    expect(joinedText(back)).toBe('a\nTasca 6 mm sul 17, non sanguina')
    expect(back.redo).toEqual([])
  })

  it('revisione finale #4: annullare una modifica o una ridettatura non accorcia mai `versions`', () => {
    let s = addSegment(withSegments(), REF, voice('v', 'Tasca 6 mm sul 17'), T0 + 1)
    s = editSegment(s, REF, 'v', { text: 'Tasca 5 mm sul 17' }, T0 + 2)
    s = redictateSegment(s, REF, 'v', { text: 'Tasca 4 mm sul 17', source: 'voce-online' }, T0 + 3)
    expect(findSegment(s, 'v')!.versions).toHaveLength(3)
    s = undo(s, REF, T0 + 4)
    let v = findSegment(s, 'v')!
    expect(v.text).toBe('Tasca 5 mm sul 17')
    expect(v.versions.map((x) => [x.text, x.reason])).toEqual([
      ['Tasca 6 mm sul 17', 'creato'],
      ['Tasca 5 mm sul 17', 'modificato'],
      ['Tasca 4 mm sul 17', 'ridettato'],
      ['Tasca 5 mm sul 17', 'annullato'],
    ])
    s = undo(s, REF, T0 + 5)
    v = findSegment(s, 'v')!
    expect(v).toMatchObject({ text: 'Tasca 6 mm sul 17', source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' })
    expect(v.versions).toHaveLength(5)
    s = redo(s, REF, T0 + 6)
    v = findSegment(s, 'v')!
    expect(v.text).toBe('Tasca 5 mm sul 17')
    expect(v.versions.map((x) => x.reason)).toEqual(['creato', 'modificato', 'ridettato', 'annullato', 'annullato', 'ripristinato'])
    // il server usato una volta resta visibile nella cronologia anche dopo l'annullamento
    expect(segmentUsedServer(v)).toBe(true)
  })

  it('sequenza: undo multipli e redo multipli', () => {
    let s: ChairSession = withSegments()
    const snapshots: ChairSession[] = [s]
    s = addSegment(s, REF, manual('a', 'uno'), T0 + 1); snapshots.push(s)
    s = addSegment(s, REF, manual('b', 'due'), T0 + 2); snapshots.push(s)
    s = editSegment(s, REF, 'a', { text: 'uno bis' }, T0 + 3); snapshots.push(s)
    s = reorderSegments(s, REF, ['b', 'a'], T0 + 4); snapshots.push(s)
    s = removeSegment(s, REF, 'b', T0 + 5); snapshots.push(s)
    for (let i = snapshots.length - 2; i >= 0; i--) {
      s = undo(s, REF, T0 + 100)
      expect(view(s)).toEqual(view(snapshots[i]))
    }
    expectCode(() => undo(s, REF, T0), 'niente-da-annullare')
    for (let i = 1; i < snapshots.length; i++) {
      s = redo(s, REF, T0 + 200)
      expect(view(s)).toEqual(view(snapshots[i]))
    }
    expectCode(() => redo(s, REF, T0), 'niente-da-ripristinare')
  })

  it('un nuovo comando svuota redo; un comando senza effetto no', () => {
    const s = withSegments('a', 'b')
    const u = deepFreeze(undo(s, REF, T0 + 5))
    expect(u.redo).toHaveLength(1)
    expect(reorderSegments(u, REF, ['s1'], T0 + 6)).toBe(u)
    expect(u.redo).toHaveLength(1)
    const t = addSegment(u, REF, manual('c', 'c'), T0 + 6)
    expect(t.redo).toEqual([])
  })

  it('undo/redo consentiti in pausa', () => {
    const p = pauseSession(withSegments('a'), REF, T0 + 5)
    const u = undo(p, REF, T0 + 6)
    expect(activeSegments(u)).toHaveLength(0)
    expect(activeSegments(redo(u, REF, T0 + 7))).toHaveLength(1)
  })

  it(`pile limitate a ${UNDO_LIMIT}`, () => {
    let s: ChairSession = withSegments('a')
    for (let i = 0; i < UNDO_LIMIT + 50; i++) s = editSegment(s, REF, 's1', { text: `t${i}` }, T0 + 10 + i)
    expect(s.undo).toHaveLength(UNDO_LIMIT)
    // la cronologia dell'appunto invece non si accorcia
    expect(findSegment(s, 's1')!.versions).toHaveLength(UNDO_LIMIT + 51)
    for (let i = 0; i < UNDO_LIMIT; i++) s = undo(s, REF, T0 + 1000)
    expect(s.redo).toHaveLength(UNDO_LIMIT)
    expectCode(() => undo(s, REF, T0), 'niente-da-annullare')
    // annullate le 200 più recenti, resta il testo dopo le prime 50 modifiche
    expect(findSegment(s, 's1')!.text).toBe('t49')
  })
})

describe('immutabilità', () => {
  it('nessun comando muta lo stato ricevuto (congelato in profondità)', () => {
    const s = deepFreeze(reorderSegments(removeSegment(withSegments('a', 'b', 'c'), REF, 's2', T0 + 5), REF, ['s3', 's1'], T0 + 6))
    const before = JSON.stringify(s)
    const run = [
      () => addSegment(s, REF, manual('n', 'x'), T0 + 9),
      () => editSegment(s, REF, 's1', { text: 'y' }, T0 + 9),
      () => redictateSegment(s, REF, 's1', { text: 'y', source: 'voce-locale' }, T0 + 9),
      () => removeSegment(s, REF, 's1', T0 + 9),
      () => restoreSegment(s, REF, 's2', T0 + 9),
      () => reorderSegments(s, REF, ['s1', 's3'], T0 + 9),
      () => pauseSession(s, REF, T0 + 9),
      () => resumeSession(pauseSession(s, REF, T0 + 9), REF, T0 + 9),
      () => closeSession(s, REF, T0 + 9),
      () => undo(s, REF, T0 + 9),
      () => redo(undo(s, REF, T0 + 9), REF, T0 + 9),
      () => activeSegments(s),
      () => joinedText(s),
    ]
    for (const f of run) f()
    expect(JSON.stringify(s)).toBe(before)
  })
})

describe('carico', () => {
  it('50 appunti nella stessa seduta: ordine, testo, riordino, undo totale', () => {
    let s: ChairSession = withSegments()
    for (let i = 0; i < 50; i++) {
      s = addSegment(s, REF, i % 2 ? manual(`m${i}`, `Appunto ${i}: tasca ${i % 9} mm`) : voice(`m${i}`, `Appunto ${i}: tasca ${i % 9} mm`), T0 + i)
    }
    expect(activeSegments(s)).toHaveLength(50)
    expect(activeSegments(s).map((x) => x.seq)).toEqual([...Array(50).keys()])
    expect(joinedText(s).split('\n')).toHaveLength(50)
    const reversed = ids(s).reverse()
    s = reorderSegments(s, REF, reversed, T0 + 100)
    expect(joinedText(s).split('\n')[0]).toBe('Appunto 49: tasca 4 mm')
    while (canUndo(s)) s = undo(s, REF, T0 + 200)
    // undo totale: nessun appunto attivo, ma i 50 testi restano nel cestino (revisione finale #4)
    expect(activeSegments(s)).toEqual([])
    expect(s.segments).toHaveLength(50)
    expect(s.segments.every((x) => x.deleted)).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------
// Proprietà: sequenze casuali (PRNG con seme, riproducibili) controllando gli invarianti dopo ogni passo.
// ---------------------------------------------------------------------------------------------------

/** mulberry32: PRNG deterministico per test riproducibili. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function checkInvariants(s: ChairSession, initial: ChairSession): void {
  for (const seg of s.segments) {
    expect(seg.visitId).toBe(initial.visitId)
    expect(seg.patientId).toBe(initial.patientId)
    expect(seg.text.trim()).toBe(seg.text)
    expect(seg.text.length).toBeGreaterThan(0)
    expect(seg.versions.length).toBeGreaterThan(0)
    expect(seg.versions[0].reason).toBe('creato')
    expect(seg.versions.at(-1)!.text).toBe(seg.text)
  }
  const act = activeSegments(s)
  expect(act.map((x) => x.seq)).toEqual(act.map((_, i) => i))
  expect(new Set(s.segments.map((x) => x.id)).size).toBe(s.segments.length)
  expect(joinedText(s)).toBe(act.map((x) => x.text).join('\n'))
  expect(s.undo.length).toBeLessThanOrEqual(UNDO_LIMIT)
  expect(s.redo.length).toBeLessThanOrEqual(UNDO_LIMIT)
  expect(s.visitId).toBe(initial.visitId)
  expect(s.patientId).toBe(initial.patientId)
}

describe('proprietà (sequenze casuali con seme)', () => {
  const OTHER: SessionRef = { visitId: 'v-1', patientId: 'p-omonimo' }
  for (const seed of [1, 2, 3, 7, 42, 99, 1234, 2026, 31337, 65535]) {
    it(`seme ${seed}: invarianti, undo totale = stato iniziale, redo totale = stato finale`, () => {
      const rnd = prng(seed)
      const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]
      const initial = deepFreeze(withSegments('Iniziale A', 'Iniziale B'))
      // si parte con pile vuote perché "undo totale" significhi tornare a initial
      let s: ChairSession = deepFreeze({ ...initial, undo: [], redo: [] })
      const start = s
      let now = T0 + 100
      let nextId = 0
      const texts = ['Placca 30%', 'non sanguina', 'forse 4 mm al 26', 'anzi 5 mm', 'BOP 12%', ' spazi ', '36 vestibolare']
      for (let step = 0; step < 150; step++) {
        now += 1 + Math.floor(rnd() * 3)
        const all = s.segments.map((x) => x.id)
        const act = ids(s)
        const del = s.segments.filter((x) => x.deleted).map((x) => x.id)
        const r = rnd()
        let next: ChairSession = s
        try {
          if (r < 0.2) next = addSegment(s, REF, rnd() < 0.5 ? manual(`r${nextId++}`, pick(texts)) : voice(`r${nextId++}`, pick(texts), rnd() < 0.2), now)
          else if (r < 0.27 && all.length) next = addSegment(s, REF, manual(pick(all), 'altro testo'), now) // id-duplicato o no-op
          else if (r < 0.37 && all.length) next = editSegment(s, REF, pick(all), { text: pick(texts) }, now)
          else if (r < 0.45 && all.length) next = redictateSegment(s, REF, pick(all), { text: pick(texts), source: rnd() < 0.5 ? 'voce-locale' : 'voce-online' }, now)
          else if (r < 0.55 && act.length) next = removeSegment(s, REF, pick(act), now)
          else if (r < 0.62 && del.length) next = restoreSegment(s, REF, pick(del), now)
          else if (r < 0.7) {
            const perm = [...act].sort(() => rnd() - 0.5)
            if (rnd() < 0.2) perm.pop()
            next = reorderSegments(s, REF, perm, now)
          } else if (r < 0.75) next = pauseSession(s, REF, now)
          else if (r < 0.8) next = resumeSession(s, REF, now)
          else if (r < 0.9) next = undo(s, REF, now)
          else if (r < 0.97) next = redo(s, REF, now)
          else next = addSegment(s, OTHER, manual(`x${nextId++}`, 'intruso'), now) // deve fallire
        } catch (e) {
          expect(e).toBeInstanceOf(ChairError)
          next = s
        }
        s = deepFreeze(next)
        checkInvariants(s, initial)
      }
      const final = s
      let undos = 0
      while (s.undo.length) {
        s = undo(s, REF, now)
        undos++
        checkInvariants(s, initial)
      }
      // undo totale = stato ATTIVO iniziale (i cancellati possono restare nel cestino, mai testo perso)
      expect(view(s)).toEqual(view(start))
      for (const seg of final.segments) expect(findSegment(s, seg.id), seg.id).toBeDefined()
      for (let i = 0; i < undos; i++) s = redo(s, REF, now)
      expect(view(s)).toEqual(view(final))
    })
  }
})

describe('prestazioni (soglia larga, solo per scoprire regressioni gravi)', () => {
  it('1000 comandi su 50 appunti in meno di 2 s; pile sempre limitate', () => {
    let s: ChairSession = withSegments()
    for (let i = 0; i < 50; i++) s = addSegment(s, REF, manual(`p${i}`, `Appunto ${i}`), T0 + i)
    const t = performance.now()
    for (let i = 0; i < 1000; i++) {
      const act = ids(s)
      if (i % 4 === 0) s = reorderSegments(s, REF, [...act.slice(1), act[0]], T0 + 100 + i)
      else if (i % 4 === 1) s = editSegment(s, REF, act[i % act.length], { text: `Modifica ${i}` }, T0 + 100 + i)
      else if (i % 4 === 2) s = undo(s, REF, T0 + 100 + i)
      else s = redo(s, REF, T0 + 100 + i)
    }
    expect(performance.now() - t).toBeLessThan(2000)
    expect(s.undo.length).toBeLessThanOrEqual(UNDO_LIMIT)
    expect(activeSegments(s)).toHaveLength(50)
  })
})
