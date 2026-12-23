/**
 * QA Fase 1 — correzioni successive e contraddizioni: ridettatura ripetuta, catene annulla/ripristina,
 * provenienza conservata, rawText mai modificato, nessuna deduplica di contraddizioni, negazioni, numeri, unità.
 */
import { describe, expect, it } from 'vitest'
import { active, codeOf, dictationResult } from './adapter'
import { expectInvariants, harness } from './harness'
import { CLINICAL_PHRASES, CONTRADICTIONS, PATIENTS, fakeSegmentId } from './fakes'

const LOCAL = { source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' } as const
const ONLINE = { source: 'voce-online', engine: 'safari-online', processing: 'server' } as const

describe('QA correzioni — ridettatura ripetuta', () => {
  it('5 ridettature: rawText intatto, cronologia completa con provenienza di ogni versione', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    const out = await h.m.deliver(dictationResult(run, 'Tasca 6 mm sul 17'))
    const id = out.accepted && out.segment ? out.segment.id : active(await h.session(ref))[0].id
    const steps = [
      { text: 'Tasca 5 mm sul 17', ...LOCAL },
      { text: 'Tasca 5 mm sul 16', source: 'tastiera' as const },
      { text: 'Tasca 5 mm sul 16 mesiale', ...ONLINE },
      { text: 'Tasca 4,5 mm sul 16 mesiale', ...LOCAL },
      { text: 'Tasca 4,5 mm sul 16 mesiale, sanguinante', ...LOCAL },
    ]
    for (const st of steps) {
      h.clock.advance(2000)
      await h.m.redictate(ref, id, st)
    }
    const seg = (await h.session(ref)).segments.find((s) => s.id === id)!
    expect(seg.rawText).toBe('Tasca 6 mm sul 17')
    expect(seg.text).toBe('Tasca 4,5 mm sul 16 mesiale, sanguinante')
    expect(seg.versions.map((v) => v.text)).toEqual(['Tasca 6 mm sul 17', ...steps.map((s) => s.text)])
    expect(seg.versions.map((v) => v.reason)).toEqual(['creato', 'ridettato', 'ridettato', 'ridettato', 'ridettato', 'ridettato'])
    expect(seg.versions.map((v) => v.source)).toEqual(['voce-locale', 'voce-locale', 'tastiera', 'voce-online', 'voce-locale', 'voce-locale'])
    expect(seg.versions[3]).toMatchObject({ engine: 'safari-online', processing: 'server' })
    expect(seg.versions[2].processing).toBe('sconosciuto')
    // Gli istanti crescono.
    const ats = seg.versions.map((v) => v.at)
    expect(ats).toEqual(ats.slice().sort((a, b) => a - b))
    // La provenienza resta, ma joinedText mostra solo il testo corrente.
    const joined = await h.m.joinedText(ref.visitId)
    expect(joined).toContain('Tasca 4,5 mm sul 16 mesiale, sanguinante')
    expect(joined).not.toContain('Tasca 6 mm sul 17')
  })

  it('una sola ridettatura dopo l’altra con undo completo torna al testo originale (catena di 5)', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'V0', source: 'tastiera' })
    for (let i = 1; i <= 5; i++) await h.m.redictate(ref, id, { text: `V${i}`, ...LOCAL })
    const seen: string[] = []
    for (let i = 0; i < 5; i++) {
      await h.m.undo(ref)
      seen.push((await h.texts(ref))[0])
    }
    expect(seen).toEqual(['V4', 'V3', 'V2', 'V1', 'V0'])
    for (let i = 0; i < 5; i++) await h.m.redo(ref)
    expect(await h.texts(ref)).toEqual(['V5'])
    const seg = (await h.session(ref)).segments[0]
    expect(seg.rawText).toBe('V0')
    // Dopo l'annulla la versione di partenza è ancora nella cronologia.
    expect(seg.versions[0]).toMatchObject({ text: 'V0', reason: 'creato', source: 'tastiera' })
  })

  it('un nuovo comando dopo undo svuota redo (regola 5)', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Placca 1', source: 'tastiera' })
    await h.m.update(ref, id, 'Placca 18')
    await h.m.undo(ref)
    expect((await h.session(ref)).redo).toHaveLength(1)
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Altro', source: 'tastiera' })
    expect((await h.session(ref)).redo).toHaveLength(0)
    expect(await codeOf(() => h.m.redo(ref))).toBe('niente-da-ripristinare')
    expect(await h.texts(ref)).toEqual(['Placca 1', 'Altro'])
  })

  it('pila di annullamento al massimo 200: il 201° annulla consecutivo dà niente-da-annullare', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Modifica 0', source: 'tastiera' })
    for (let i = 1; i <= 250; i++) await h.m.update(ref, id, `Modifica ${i}`)
    const s = await h.session(ref)
    expect(s.undo).toHaveLength(200)
    for (let i = 0; i < 200; i++) await h.m.undo(ref)
    expect(await codeOf(() => h.m.undo(ref))).toBe('niente-da-annullare')
    expect(await h.texts(ref)).toEqual(['Modifica 50'])
    expect((await h.session(ref)).redo).toHaveLength(200)
    expectInvariants(await h.session(ref))
  })

  it('annulla/ripristina coprono aggiunta, modifica, ridettatura, cancellazione, ripristino, riordino', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const a = fakeSegmentId()
    const b = fakeSegmentId()
    const states: string[][] = []
    const snap = async () => states.push(await h.texts(ref))
    await snap()
    await h.m.add(ref, { id: a, text: 'A', source: 'tastiera' })
    await snap()
    await h.m.add(ref, { id: b, text: 'B', source: 'tastiera' })
    await snap()
    await h.m.update(ref, a, 'A modificato')
    await snap()
    await h.m.redictate(ref, b, { text: 'B ridettato', ...LOCAL })
    await snap()
    await h.m.remove(ref, a)
    await snap()
    await h.m.restore(ref, a)
    await snap()
    await h.m.reorder(ref, (await h.session(ref)).segments.filter((s) => !s.deleted).sort((x, y) => y.seq - x.seq).map((s) => s.id))
    await snap()
    for (let i = states.length - 2; i >= 0; i--) {
      await h.m.undo(ref)
      expect(await h.texts(ref), `annulla fino allo stato ${i}`).toEqual(states[i])
    }
    for (let i = 1; i < states.length; i++) {
      await h.m.redo(ref)
      expect(await h.texts(ref), `ripristina fino allo stato ${i}`).toEqual(states[i])
    }
  })
})

describe('QA contraddizioni, negazioni, numeri e unità (integrità clinica)', () => {
  it('le contraddizioni restano tutte e due, nell’ordine, senza deduplica (C1)', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    for (const [x, y] of CONTRADICTIONS) {
      await h.m.deliver(dictationResult(run, x))
      await h.m.deliver(dictationResult(run, y))
    }
    expect(await h.texts(ref)).toEqual(CONTRADICTIONS.flat())
    const joined = await h.m.joinedText(ref.visitId)
    for (const t of CONTRADICTIONS.flat()) expect(joined).toContain(t)
  })

  it('frasi identiche ripetute volontariamente (id diversi) restano due appunti: niente deduplica silenziosa', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Placca 1', source: 'tastiera' })
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Placca 1', source: 'tastiera' })
    expect(await h.texts(ref)).toEqual(['Placca 1', 'Placca 1'])
  })

  it('il motore degli appunti non riscrive il testo: negazioni, numeri, decimali, unità, denti, incertezze intatti', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    for (const [i, t] of CLINICAL_PHRASES.entries()) {
      if (i % 2) await h.m.add(ref, { id: fakeSegmentId(), text: t, source: 'tastiera' })
      else await h.m.deliver(dictationResult(run, t))
    }
    const segs = active(await h.session(ref))
    expect(segs.map((s) => s.text)).toEqual([...CLINICAL_PHRASES])
    expect(segs.map((s) => s.rawText)).toEqual([...CLINICAL_PHRASES])
    const joined = await h.m.joinedText(ref.visitId)
    for (const needle of ['Non presenta', '18%', '4,5 mm', '46', 'Forse', 'anzi 5 mm', 'No aspetta', 'non al caldo', '0,6 mm', 'Non utilizza', 'Punto di contatto', 'Due punti']) {
      expect(joined).toContain(needle)
    }
  })

  it('correzione a voce ("anzi") resta nello stesso appunto, non viene applicata dal motore', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    await h.m.deliver(dictationResult(run, 'Tasca 6 mm sul 17, anzi 5 mm'))
    expect(await h.texts(ref)).toEqual(['Tasca 6 mm sul 17, anzi 5 mm'])
  })

  it('spazi iniziali/finali: l’appunto non è vuoto ma il testo clinico interno non cambia', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const seg = await h.m.add(ref, { id: fakeSegmentId(), text: '  Indice di placca 35%  ', source: 'tastiera' })
    expect(seg.text.trim()).toBe('Indice di placca 35%')
    expect(seg.rawText).toContain('Indice di placca 35%')
  })

  it('modifica che svuota il testo → testo-vuoto, il testo precedente resta', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Non presenta tartaro', source: 'tastiera' })
    expect(await codeOf(() => h.m.update(ref, id, '   '))).toBe('testo-vuoto')
    expect(await codeOf(() => h.m.redictate(ref, id, { text: '', ...LOCAL }))).toBe('testo-vuoto')
    expect(await h.texts(ref)).toEqual(['Non presenta tartaro'])
  })

  it('appunto inesistente → appunto-inesistente', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    expect(await codeOf(() => h.m.update(ref, 'qa-seg-nessuno', 'X'))).toBe('appunto-inesistente')
    expect(await codeOf(() => h.m.remove(ref, 'qa-seg-nessuno'))).toBe('appunto-inesistente')
    expect(await codeOf(() => h.m.restore(ref, 'qa-seg-nessuno'))).toBe('appunto-inesistente')
  })

  it('riordino non valido (id mancante, in più, doppio, cancellato) → ordine-non-valido, ordine invariato', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const [a, b, c] = [fakeSegmentId(), fakeSegmentId(), fakeSegmentId()]
    for (const id of [a, b, c]) await h.m.add(ref, { id, text: id, source: 'tastiera' })
    await h.m.remove(ref, c)
    for (const bad of [[a], [a, b, c], [a, a], [a, b, 'qa-seg-estraneo'], []]) {
      expect(await codeOf(() => h.m.reorder(ref, bad)), JSON.stringify(bad)).toBe('ordine-non-valido')
    }
    expect(await h.texts(ref)).toEqual([a, b])
  })
})
