/**
 * QA Fase 1 — instradamento dei risultati vocali ricevuti in ritardo (contratto, "Instradamento dettatura"):
 * dopo l'arresto, dopo il cambio di paziente, dopo la pausa, dopo la chiusura; corsa sconosciuta;
 * una sola corsa attiva per volta. Il risultato non deve MAI andare perso in silenzio.
 */
import { describe, expect, it } from 'vitest'
import { active, codeOf, dictationResult } from './adapter'
import { expectInvariants, harness } from './harness'
import { PATIENTS, fakeSegmentId } from './fakes'

describe('QA risultati in ritardo', () => {
  it('dopo endDictation (stop) un definitivo in ritardo della stessa corsa entra nella sua seduta (C9)', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    await h.m.endDictation(run)
    const out = await h.m.deliver(dictationResult(run, 'Ultima frase detta prima dello stop'))
    expect(out.accepted).toBe(true)
    expect(await h.texts(ref)).toEqual(['Ultima frase detta prima dello stop'])
  })

  it('intermedio salvato all’uscita (incomplete: true) diventa un appunto "da controllare" con il testo intatto', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    await h.m.deliver(dictationResult(run, 'Tasca 4,5 mm distale del', { incomplete: true }))
    const [seg] = active(await h.session(ref))
    expect(seg.incomplete).toBe(true)
    expect(seg.text).toBe('Tasca 4,5 mm distale del')
    expect(seg.rawText).toBe('Tasca 4,5 mm distale del')
  })

  it('dopo la pausa: rifiuto seduta-in-pausa CON il testo (non perso), nessun appunto creato', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    await h.m.pause(ref)
    const out = await h.m.deliver(dictationResult(run, 'Non sanguinamento al sondaggio in sestante 3'))
    expect(out).toEqual({ accepted: false, code: 'seduta-in-pausa', text: 'Non sanguinamento al sondaggio in sestante 3' })
    expect(await h.texts(ref)).toEqual([])
    // In pausa si può comunque scrivere a mano (regola 4): la UI può riproporre il testo rifiutato.
    if (!out.accepted) await h.m.add(ref, { id: fakeSegmentId(), text: out.text, source: 'tastiera' })
    expect(await h.texts(ref)).toEqual(['Non sanguinamento al sondaggio in sestante 3'])
  })

  it('in pausa si scrive, modifica, cancella e riordina a mano (regola 4)', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const a = fakeSegmentId()
    const b = fakeSegmentId()
    await h.m.add(ref, { id: a, text: 'Placca 1', source: 'tastiera' })
    await h.m.pause(ref)
    await h.m.add(ref, { id: b, text: 'Placca 18', source: 'tastiera' })
    await h.m.update(ref, a, 'Placca 10')
    await h.m.reorder(ref, [b, a])
    await h.m.remove(ref, b)
    await h.m.undo(ref)
    expect(await h.texts(ref)).toEqual(['Placca 18', 'Placca 10'])
    expect((await h.session(ref)).status).toBe('in-pausa')
  })

  it('dopo la chiusura: rifiuto seduta-chiusa con il testo; nessun comando modifica una seduta chiusa', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    const id = fakeSegmentId()
    await h.m.add(ref, { id, text: 'Richiamo tra 4 mesi', source: 'tastiera' })
    await h.m.close(ref)
    const out = await h.m.deliver(dictationResult(run, 'Frase arrivata dopo la chiusura'))
    expect(out).toEqual({ accepted: false, code: 'seduta-chiusa', text: 'Frase arrivata dopo la chiusura' })
    const snapshot = JSON.stringify(await h.session(ref))
    expect(await codeOf(() => h.m.add(ref, { id: fakeSegmentId(), text: 'X', source: 'tastiera' }))).toBe('seduta-chiusa')
    expect(await codeOf(() => h.m.update(ref, id, 'X'))).toBe('seduta-chiusa')
    expect(await codeOf(() => h.m.redictate(ref, id, { text: 'X', source: 'tastiera' }))).toBe('seduta-chiusa')
    expect(await codeOf(() => h.m.remove(ref, id))).toBe('seduta-chiusa')
    expect(await codeOf(() => h.m.reorder(ref, [id]))).toBe('seduta-chiusa')
    expect(await codeOf(() => h.m.undo(ref))).toBe('seduta-chiusa')
    expect(await codeOf(() => h.m.pause(ref))).toBe('seduta-chiusa')
    expect(await codeOf(() => h.m.resume(ref))).toBe('seduta-chiusa')
    expect(JSON.stringify(await h.session(ref))).toBe(snapshot)
  })

  it('runId sconosciuto → corsa-sconosciuta, nessuna seduta toccata', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    await h.m.beginDictation(ref)
    const out = await h.m.deliver(dictationResult('qa-run-inventato', 'Testo orfano'))
    expect(out.accepted).toBe(false)
    if (!out.accepted) {
      expect(out.code).toBe('corsa-sconosciuta')
      expect(out.text).toBe('Testo orfano')
    }
    expect(await h.texts(ref)).toEqual([])
  })

  it('una sola corsa attiva: beginDictation su un’altra seduta chiude la precedente, i ritardatari vanno alla vecchia seduta', async () => {
    const h = await harness()
    const a = await h.open(PATIENTS.a)
    const b = await h.open(PATIENTS.b)
    const c = await h.open(PATIENTS.c)
    const ra = await h.m.beginDictation(a)
    const rb = await h.m.beginDictation(b)
    const rc = await h.m.beginDictation(c)
    expect(new Set([ra, rb, rc]).size).toBe(3)
    // Ordine di arrivo mescolato: ogni risultato segue SOLO il suo runId.
    await h.m.deliver(dictationResult(rc, 'C1'))
    await h.m.deliver(dictationResult(ra, 'A1'))
    await h.m.deliver(dictationResult(rb, 'B1'))
    await h.m.deliver(dictationResult(ra, 'A2'))
    expect(await h.texts(a)).toEqual(['A1', 'A2'])
    expect(await h.texts(b)).toEqual(['B1'])
    expect(await h.texts(c)).toEqual(['C1'])
  })

  it('ritardatario della vecchia corsa su seduta messa in pausa: torna come rifiuto, non finisce nella nuova seduta', async () => {
    const h = await harness()
    const a = await h.open(PATIENTS.a)
    const ra = await h.m.beginDictation(a)
    await h.m.pause(a) // l'app chiede di mettere A in pausa prima di aprire B (§6 punto 4)
    const b = await h.open(PATIENTS.b)
    await h.m.beginDictation(b)
    const out = await h.m.deliver(dictationResult(ra, 'Frase di A'))
    expect(out).toEqual({ accepted: false, code: 'seduta-in-pausa', text: 'Frase di A' })
    expect(await h.texts(b)).toEqual([])
    expect(await h.texts(a)).toEqual([])
  })

  it('testo vuoto o di soli spazi dalla dettatura non crea appunti (testo-vuoto) e non entra nella pila', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    for (const t of ['', '   ', '\n\t ']) {
      const out = await h.m.deliver(dictationResult(run, t))
      expect(out.accepted).toBe(false)
      if (!out.accepted) expect(out.code).toBe('testo-vuoto')
    }
    expect(await codeOf(() => h.m.add(ref, { id: fakeSegmentId(), text: '  ', source: 'tastiera' }))).toBe('testo-vuoto')
    const s = await h.session(ref)
    expect(s.segments).toHaveLength(0)
    expect(s.undo).toHaveLength(0)
  })

  it('provenienza della dettatura online di Safari registrata sull’appunto (voce-online, server)', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    await h.m.deliver(dictationResult(run, 'Riferisce dolore al freddo, non al caldo', { engine: 'safari-online', processing: 'server' }))
    const [seg] = active(await h.session(ref))
    expect(seg.source).toBe('voce-online')
    expect(seg.engine).toBe('safari-online')
    expect(seg.processing).toBe('server')
    expect(seg.versions[0]).toMatchObject({ source: 'voce-online', engine: 'safari-online', processing: 'server', reason: 'creato' })
    expectInvariants(await h.session(ref))
  })
})
