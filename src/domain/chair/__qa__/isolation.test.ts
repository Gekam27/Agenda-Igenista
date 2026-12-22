/**
 * QA Fase 1 — isolamento tra pazienti e sedute (regola 1): pazienti omonimi, paziente sbagliato,
 * cambio paziente durante la dettatura, notifiche solo alla seduta giusta.
 */
import { describe, expect, it } from 'vitest'
import { active, codeOf, dictationResult, type QaSession } from './adapter'
import { expectInvariants, harness } from './harness'
import { PATIENTS, fakeSegmentId } from './fakes'

describe('QA isolamento — paziente sbagliato', () => {
  it('ogni comando sugli appunti con il patientId sbagliato dà paziente-diverso e non tocca nulla', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Non presenta tartaro', source: 'tastiera' })
    const wrong = { visitId: ref.visitId, patientId: PATIENTS.b.id }
    const before = JSON.stringify(await h.session(ref))
    expect(await codeOf(() => h.m.add(wrong, { id: fakeSegmentId(), text: 'Intruso', source: 'tastiera' }))).toBe('paziente-diverso')
    expect(await codeOf(() => h.m.update(wrong, id, 'Intruso'))).toBe('paziente-diverso')
    expect(await codeOf(() => h.m.redictate(wrong, id, { text: 'Intruso', source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' }))).toBe('paziente-diverso')
    expect(await codeOf(() => h.m.remove(wrong, id))).toBe('paziente-diverso')
    expect(await codeOf(() => h.m.restore(wrong, id))).toBe('paziente-diverso')
    expect(await codeOf(() => h.m.reorder(wrong, [id]))).toBe('paziente-diverso')
    expect(JSON.stringify(await h.session(ref))).toBe(before)
  })

  it('omonimi (stesso nome e data di nascita, id diversi): il comando con l’id dell’altro omonimo è rifiutato', async () => {
    const h = await harness()
    const r1 = await h.open(PATIENTS.omonimo1)
    const r2 = await h.open(PATIENTS.omonimo2)
    expect(PATIENTS.omonimo1.displayName).toBe(PATIENTS.omonimo2.displayName)
    const id = fakeSegmentId()
    await h.m.add(r1, { id, text: 'Tasca 4,5 mm distale del 46', source: 'tastiera' })
    expect(await codeOf(() => h.m.update({ visitId: r1.visitId, patientId: PATIENTS.omonimo2.id }, id, 'Tasca 3 mm'))).toBe('paziente-diverso')
    expect(await codeOf(() => h.m.add({ visitId: r1.visitId, patientId: PATIENTS.omonimo2.id }, { id: fakeSegmentId(), text: 'X', source: 'tastiera' }))).toBe('paziente-diverso')
    expect(await h.texts(r1)).toEqual(['Tasca 4,5 mm distale del 46'])
    expect(await h.texts(r2)).toEqual([])
  })

  it('un appunto di una seduta non è raggiungibile dall’altra seduta (stesso paziente, visite diverse)', async () => {
    const h = await harness()
    const r1 = await h.open(PATIENTS.a, 'mattina')
    const r2 = await h.open(PATIENTS.a, 'pomeriggio')
    const id = fakeSegmentId()
    await h.m.add(r1, { id, text: 'Placca 18', source: 'tastiera' })
    const c1 = await codeOf(() => h.m.update(r2, id, 'Placca 1'))
    expect(['appunto-inesistente', 'paziente-diverso']).toContain(c1)
    const c2 = await codeOf(() => h.m.remove(r2, id))
    expect(['appunto-inesistente', 'paziente-diverso']).toContain(c2)
    expect(await codeOf(() => h.m.reorder(r2, [id]))).toBe('ordine-non-valido')
    expect(await h.texts(r1)).toEqual(['Placca 18'])
  })

  it('start della stessa visita con un altro paziente non “sposta” la seduta', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Indice di placca 35%', source: 'tastiera' })
    const code = await codeOf(() => h.m.start({ visitId: ref.visitId, patientId: PATIENTS.b.id }))
    const s = await h.session(ref)
    expect(s.patientId).toBe(PATIENTS.a.id)
    expect(code).toBe('paziente-diverso')
    expect(active(s).every((x) => x.patientId === PATIENTS.a.id)).toBe(true)
  })

  it('visita inesistente: seduta-inesistente', async () => {
    const h = await harness()
    const ghost = { visitId: 'qa-vis-fantasma', patientId: PATIENTS.a.id }
    expect(await codeOf(() => h.m.add(ghost, { id: fakeSegmentId(), text: 'X', source: 'tastiera' }))).toBe('seduta-inesistente')
    expect(await codeOf(() => h.m.pause(ghost))).toBe('seduta-inesistente')
    expect(await h.m.get(ghost.visitId)).toBeUndefined()
  })
})

describe('QA isolamento — cambio paziente durante la dettatura', () => {
  it('risultati della corsa del paziente A, arrivati dopo l’apertura del paziente B, vanno ad A e mai a B', async () => {
    const h = await harness()
    const a = await h.open(PATIENTS.a)
    const runA = await h.m.beginDictation(a)
    await h.m.deliver(dictationResult(runA, 'Prima frase di A'))
    // L'igienista passa al paziente B mentre il riconoscitore ha ancora frasi in coda.
    const b = await h.open(PATIENTS.b)
    const runB = await h.m.beginDictation(b)
    const late = await h.m.deliver(dictationResult(runA, 'Frase di A arrivata in ritardo'))
    await h.m.deliver(dictationResult(runB, 'Prima frase di B'))
    expect(late.accepted).toBe(true)
    expect(await h.texts(a)).toEqual(['Prima frase di A', 'Frase di A arrivata in ritardo'])
    expect(await h.texts(b)).toEqual(['Prima frase di B'])
    expectInvariants(await h.session(a))
    expectInvariants(await h.session(b))
  })

  it('omonimi: cambio da omonimo 1 a omonimo 2 durante la dettatura, nessuna contaminazione', async () => {
    const h = await harness()
    const o1 = await h.open(PATIENTS.omonimo1)
    const run1 = await h.m.beginDictation(o1)
    const o2 = await h.open(PATIENTS.omonimo2)
    const run2 = await h.m.beginDictation(o2)
    for (let i = 0; i < 10; i++) {
      await h.m.deliver(dictationResult(i % 2 ? run1 : run2, `${i % 2 ? 'Uno' : 'Due'} ${i}`))
    }
    const s1 = await h.session(o1)
    const s2 = await h.session(o2)
    expect(active(s1).map((x) => x.text)).toEqual(['Uno 1', 'Uno 3', 'Uno 5', 'Uno 7', 'Uno 9'])
    expect(active(s2).map((x) => x.text)).toEqual(['Due 0', 'Due 2', 'Due 4', 'Due 6', 'Due 8'])
    expect(active(s1).every((x) => x.patientId === PATIENTS.omonimo1.id)).toBe(true)
    expect(active(s2).every((x) => x.patientId === PATIENTS.omonimo2.id)).toBe(true)
  })

  it('subscribe: il listener della seduta A non riceve modifiche della seduta B (e viceversa)', async () => {
    const h = await harness()
    const a = await h.open(PATIENTS.a)
    const b = await h.open(PATIENTS.b)
    const seenA: QaSession[] = []
    const seenB: QaSession[] = []
    const offA = h.m.subscribe(a.visitId, (s) => seenA.push(s))
    const offB = h.m.subscribe(b.visitId, (s) => seenB.push(s))
    await h.m.add(b, { id: fakeSegmentId(), text: 'Solo B', source: 'tastiera' })
    await h.m.pause(b)
    expect(seenA).toHaveLength(0)
    expect(seenB.length).toBeGreaterThanOrEqual(2)
    expect(seenB.every((s) => s.visitId === b.visitId)).toBe(true)
    await h.m.add(a, { id: fakeSegmentId(), text: 'Solo A', source: 'tastiera' })
    expect(seenA.length).toBeGreaterThanOrEqual(1)
    expect(seenA.every((s) => s.visitId === a.visitId && s.patientId === PATIENTS.a.id)).toBe(true)
    offA()
    offB()
    const n = seenA.length
    await h.m.add(a, { id: fakeSegmentId(), text: 'Dopo la disiscrizione', source: 'tastiera' })
    expect(seenA).toHaveLength(n)
  })

  it('un appunto non cambia mai visitId/patientId, nemmeno dopo undo/redo/riordino/ridettatura', async () => {
    const h = await harness()
    const a = await h.open(PATIENTS.a)
    const ids = [fakeSegmentId(), fakeSegmentId(), fakeSegmentId()]
    for (const [i, id] of ids.entries()) await h.m.add(a, { id, text: `Frase ${i}`, source: 'tastiera' })
    await h.m.reorder(a, [ids[2], ids[0], ids[1]])
    await h.m.redictate(a, ids[0], { text: 'Frase 0 ridettata', source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' })
    await h.m.undo(a)
    await h.m.undo(a)
    await h.m.redo(a)
    const s = await h.session(a)
    expectInvariants(s)
    for (const seg of s.segments) {
      expect(seg.visitId).toBe(a.visitId)
      expect(seg.patientId).toBe(PATIENTS.a.id)
    }
  })
})
