/**
 * QA Fase 1 — doppia pressione di ogni comando (regola 2 del contratto: idempotenza, nessuna
 * operazione nulla nella pila di annullamento). Anche in parallelo (due tocchi nello stesso frame).
 */
import { describe, expect, it } from 'vitest'
import { active, codeOf, dictationResult } from './adapter'
import { expectInvariants, harness } from './harness'
import { PATIENTS, fakeSegmentId } from './fakes'

describe('QA doppia pressione — motore degli appunti', () => {
  it('add con lo stesso id e lo stesso contenuto, due volte di fila: un solo appunto, un solo annulla', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Sanguinamento al sondaggio 18%', source: 'tastiera' })
    await h.m.add(ref, { id, text: 'Sanguinamento al sondaggio 18%', source: 'tastiera' })
    const s = await h.session(ref)
    expect(active(s)).toHaveLength(1)
    expect(s.undo).toHaveLength(1)
    await h.m.undo(ref)
    expect(active(await h.session(ref))).toHaveLength(0)
    expect(await codeOf(() => h.m.undo(ref))).toBe('niente-da-annullare')
  })

  it('add doppio in parallelo (stesso id): un solo appunto', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await Promise.allSettled([
      h.m.add(ref, { id, text: 'Placca 1', source: 'tastiera' }),
      h.m.add(ref, { id, text: 'Placca 1', source: 'tastiera' }),
    ])
    const s = await h.session(ref)
    expect(active(s).map((x) => x.text)).toEqual(['Placca 1'])
    expect(s.undo).toHaveLength(1)
    expectInvariants(s)
  })

  it('add con lo stesso id ma contenuto diverso non sovrascrive in silenzio il primo', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Placca 1', source: 'tastiera' })
    await codeOf(() => h.m.add(ref, { id, text: 'Placca 18', source: 'tastiera' })).catch(() => undefined)
    const s = await h.session(ref)
    const seg = s.segments.find((x) => x.id === id)!
    // Il contratto non dice se è un errore o un nuovo appunto: in nessun caso "Placca 1" deve sparire.
    expect(seg.rawText).toBe('Placca 1')
    expect(s.segments.filter((x) => x.id === id)).toHaveLength(1)
  })

  it('remove due volte: secondo senza effetto e fuori dalla pila', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Non utilizza il filo interdentale', source: 'tastiera' })
    await h.m.remove(ref, id)
    await h.m.remove(ref, id)
    const s = await h.session(ref)
    expect(s.undo).toHaveLength(2)
    expect(s.segments.find((x) => x.id === id)?.deleted).toBe(true)
  })

  it('restore due volte: secondo senza effetto', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Recessione di 2 mm sul 31', source: 'tastiera' })
    await h.m.remove(ref, id)
    await h.m.restore(ref, id)
    await h.m.restore(ref, id)
    const s = await h.session(ref)
    expect(s.undo).toHaveLength(3)
    expect(active(s).map((x) => x.id)).toEqual([id])
  })

  it('pausa due volte e ripresa due volte: nessun effetto in più, nessuna voce nella pila', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    await h.m.pause(ref)
    await h.m.pause(ref)
    expect((await h.session(ref)).status).toBe('in-pausa')
    await h.m.resume(ref)
    await h.m.resume(ref)
    const s = await h.session(ref)
    expect(s.status).toBe('attiva')
    expect(s.undo).toHaveLength(0)
  })

  it('chiudi due volte: resta chiusa, nessun errore che perda dati', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Richiamo tra 4 mesi', source: 'tastiera' })
    await h.m.close(ref)
    await codeOf(() => h.m.close(ref)) // può essere no-op o 'seduta-chiusa'
    const s = await h.session(ref)
    expect(s.status).toBe('chiusa')
    expect(active(s).map((x) => x.text)).toEqual(['Richiamo tra 4 mesi'])
  })

  it('undo doppio con un solo comando: il secondo dà niente-da-annullare e non tocca nulla', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const a = fakeSegmentId()
    await h.m.add(ref, { id: a, text: 'Primo', source: 'tastiera' })
    const b = fakeSegmentId()
    await h.m.add(ref, { id: b, text: 'Secondo', source: 'tastiera' })
    await h.m.undo(ref)
    expect(await h.texts(ref)).toEqual(['Primo'])
    await h.m.undo(ref)
    expect(await h.texts(ref)).toEqual([])
    expect(await codeOf(() => h.m.undo(ref))).toBe('niente-da-annullare')
    expect(await h.texts(ref)).toEqual([])
  })

  it('redo doppio: il secondo dà niente-da-ripristinare', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Primo', source: 'tastiera' })
    await h.m.undo(ref)
    await h.m.redo(ref)
    expect(await codeOf(() => h.m.redo(ref))).toBe('niente-da-ripristinare')
    expect(await h.texts(ref)).toEqual(['Primo'])
  })

  it('update con lo stesso testo due volte: una sola versione "modificato" in più', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Tasca 6 mm sul 17', source: 'tastiera' })
    await h.m.update(ref, id, 'Tasca 5 mm sul 17')
    await h.m.update(ref, id, 'Tasca 5 mm sul 17')
    const s = await h.session(ref)
    const seg = s.segments.find((x) => x.id === id)!
    expect(seg.versions.map((v) => v.text)).toEqual(['Tasca 6 mm sul 17', 'Tasca 5 mm sul 17'])
    expect(s.undo).toHaveLength(2)
  })

  it('beginDictation due volte sulla stessa seduta: i risultati di entrambe le corse vanno lì', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const r1 = await h.m.beginDictation(ref)
    const r2 = await h.m.beginDictation(ref)
    expect((await h.m.deliver(dictationResult(r1, 'Dalla prima corsa'))).accepted).toBe(true)
    expect((await h.m.deliver(dictationResult(r2, 'Dalla seconda corsa'))).accepted).toBe(true)
    expect(await h.texts(ref)).toEqual(['Dalla prima corsa', 'Dalla seconda corsa'])
  })
})
