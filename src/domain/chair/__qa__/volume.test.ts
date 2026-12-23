/**
 * QA Fase 1 — volume: 50 appunti nella stessa seduta, 20 sedute consecutive.
 * Dati esclusivamente sintetici.
 */
import { describe, expect, it } from 'vitest'
import { active, dictationResult } from './adapter'
import { expectInvariants, harness } from './harness'
import { CLINICAL_PHRASES, PATIENTS, fakeSegmentId } from './fakes'

describe('QA volume — 50 appunti nella stessa seduta', () => {
  it('50 appunti misti (voce, tastiera, frase rapida) restano tutti, in ordine, con provenienza', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const run = await h.m.beginDictation(ref)
    const expected: string[] = []
    for (let i = 0; i < 50; i++) {
      const text = `${CLINICAL_PHRASES[i % CLINICAL_PHRASES.length]} (n. ${i + 1})`
      expected.push(text)
      h.clock.advance(1500)
      if (i % 3 === 0) {
        const out = await h.m.deliver(dictationResult(run, text, { at: h.clock.t }))
        expect(out.accepted).toBe(true)
      } else {
        await h.m.add(ref, { id: fakeSegmentId(), text, source: i % 3 === 1 ? 'tastiera' : 'frase-rapida' })
      }
    }
    const s = await h.session(ref)
    expectInvariants(s)
    const segs = active(s)
    expect(segs.map((x) => x.text)).toEqual(expected)
    expect(segs.filter((x) => x.source === 'voce-locale')).toHaveLength(17)
    expect(segs.filter((x) => x.source === 'tastiera')).toHaveLength(17)
    expect(segs.filter((x) => x.source === 'frase-rapida')).toHaveLength(16)
    for (const v of segs.filter((x) => x.source === 'voce-locale')) {
      expect(v.engine).toBe('webspeech-local')
      expect(v.processing).toBe('dichiarato-dal-browser')
    }
    for (const k of segs.filter((x) => x.source !== 'voce-locale')) {
      expect(k.engine).toBeUndefined()
      expect(k.processing).toBe('sconosciuto')
    }
    // joinedText: ogni appunto, nell'ordine, senza perdere numeri, unità e negazioni.
    const joined = await h.m.joinedText(ref.visitId)
    let from = 0
    for (const t of expected) {
      const at = joined.indexOf(t, from)
      expect(at, `"${t}" assente o fuori ordine in joinedText`).toBeGreaterThanOrEqual(from)
      from = at + t.length
    }
    // joinedText non mostra la provenienza.
    expect(joined).not.toMatch(/voce-locale|tastiera|frase-rapida|webspeech|dichiarato|sconosciuto/)
  })

  it('cancellare metà dei 50 appunti e annullare tutto riporta i 50 nello stesso ordine', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.b)
    const ids: string[] = []
    for (let i = 0; i < 50; i++) {
      const id = fakeSegmentId()
      ids.push(id)
      await h.m.add(ref, { id, text: `Appunto sintetico ${i + 1}`, source: 'tastiera' })
    }
    const before = await h.texts(ref)
    for (let i = 0; i < 50; i += 2) await h.m.remove(ref, ids[i])
    expect(await h.texts(ref)).toHaveLength(25)
    for (let i = 0; i < 25; i++) await h.m.undo(ref)
    expect(await h.texts(ref)).toEqual(before)
    expectInvariants(await h.session(ref))
  })

  it('riordino completo di 50 appunti (inversione) e ritorno con annulla', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.c)
    const ids: string[] = []
    for (let i = 0; i < 50; i++) {
      const id = fakeSegmentId()
      ids.push(id)
      await h.m.add(ref, { id, text: `Riga ${i + 1}`, source: 'tastiera' })
    }
    await h.m.reorder(ref, ids.slice().reverse())
    expect((await h.texts(ref))[0]).toBe('Riga 50')
    expectInvariants(await h.session(ref))
    await h.m.undo(ref)
    expect(await h.texts(ref)).toEqual(ids.map((_, i) => `Riga ${i + 1}`))
    await h.m.redo(ref)
    expect((await h.texts(ref))[49]).toBe('Riga 1')
  })
})

describe('QA volume — 20 sedute consecutive', () => {
  it('20 sedute di fila (pazienti alternati, omonimi compresi): nessun appunto passa da una seduta all’altra', async () => {
    const h = await harness()
    const patients = [PATIENTS.a, PATIENTS.b, PATIENTS.omonimo1, PATIENTS.omonimo2, PATIENTS.c]
    const refs = []
    for (let k = 0; k < 20; k++) {
      const p = patients[k % patients.length]
      const ref = await h.open(p, `consec${k}`)
      refs.push(ref)
      const run = await h.m.beginDictation(ref)
      for (let i = 0; i < 10; i++) {
        h.clock.advance(800)
        if (i % 2) await h.m.add(ref, { id: fakeSegmentId(), text: `Seduta ${k + 1} appunto ${i + 1}`, source: 'tastiera' })
        else expect((await h.m.deliver(dictationResult(run, `Seduta ${k + 1} appunto ${i + 1}`))).accepted).toBe(true)
      }
      await h.m.endDictation(run)
      await h.m.close(ref)
      h.clock.advance(15 * 60_000)
    }
    for (let k = 0; k < 20; k++) {
      const s = await h.session(refs[k])
      expectInvariants(s)
      expect(s.status).toBe('chiusa')
      expect(s.patientId).toBe(patients[k % patients.length].id)
      const texts = active(s).map((x) => x.text)
      expect(texts).toEqual(Array.from({ length: 10 }, (_, i) => `Seduta ${k + 1} appunto ${i + 1}`))
    }
  })

  it('una seduta chiusa è di sola lettura e "start" la riprende senza cambiarla', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Non presenta tartaro', source: 'tastiera' })
    await h.m.close(ref)
    const again = await h.m.start(ref)
    expect(again.status).toBe('chiusa')
    expect(active(again).map((x) => x.text)).toEqual(['Non presenta tartaro'])
  })

  it('start sulla stessa visita due volte riprende la stessa seduta (nessun duplicato, nessuna perdita)', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Placca 18', source: 'tastiera' })
    const s1 = await h.m.start(ref)
    const s2 = await h.m.start(ref)
    expect(active(s1).map((x) => x.text)).toEqual(['Placca 18'])
    expect(active(s2).map((x) => x.text)).toEqual(['Placca 18'])
    expect(s2.createdAt).toBe(s1.createdAt)
  })
})
