// @vitest-environment node
/**
 * QA Fase 2 — autosalvataggio, chiusura accidentale (ricarica), recupero delle sedute incompiute, pausa/ripresa,
 * scarto esplicito, promemoria di età, volume (50 appunti × 20 sedute).
 * Contratto: FASI2-3-CONTRATTO.md, Fase 2 punti 3 e 5.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Qa, live, openEnv, type QaEnv, type QaSess, type Ref } from './adapter'
import { seedRef } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const DAY = 24 * 3600 * 1000

/** Stato osservabile completo di una seduta: appunti (anche nel cestino, con cronologia), pile, stato. */
function observable(s: QaSess | undefined) {
  if (!s) return undefined
  return JSON.parse(JSON.stringify({ status: s.status, segments: s.raw.segments, undo: s.undo, redo: s.redo, visitId: s.visitId, patientId: s.patientId }))
}

async function expectSameAfterReload(env: QaEnv, ref: Ref): Promise<QaEnv> {
  const before = observable(await env.m.get(ref.visitId))
  const env2 = await env.reload()
  expect(observable(await env2.m.get(ref.visitId))).toEqual(before)
  return env2
}

describe('Fase 2 · autosalvataggio a ogni comando', () => {
  it('dopo OGNI comando una ricarica restituisce lo stato identico (appunti, cestino, cronologia, pile, pausa)', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await expectSameAfterReload(env, ref)
    const a = await env.m.add(ref, { id: 'a', text: 'Detartrasi sopragengivale' })
    await expectSameAfterReload(env, ref)
    await env.m.add(ref, { id: 'b', text: 'Sanguinamento sul 16' })
    await env.m.add(ref, { id: 'c', text: 'Ricordarmi le punte', visibility: 'personale' })
    await expectSameAfterReload(env, ref)
    await env.m.update(ref, a.id, 'Detartrasi sopra e sottogengivale')
    await expectSameAfterReload(env, ref)
    await env.m.setVisibility(ref, 'b', 'personale')
    await expectSameAfterReload(env, ref)
    await env.m.remove(ref, 'c')
    await expectSameAfterReload(env, ref)
    await env.m.reorder(ref, ['b', 'a'])
    await expectSameAfterReload(env, ref)
    await env.m.undo(ref)
    await env.m.undo(ref)
    await expectSameAfterReload(env, ref) // con la pila "ripristina" piena
    await env.m.redo(ref)
    await expectSameAfterReload(env, ref)
    await env.m.pause(ref)
    const env2 = await expectSameAfterReload(env, ref)
    expect((await env2.m.get(ref.visitId))?.status).toBe('in-pausa')
    // Dopo la ricarica annulla/ripristina continuano dalla stessa pila.
    const s = await env2.m.get(ref.visitId)
    expect(s!.undo.length).toBeGreaterThan(0)
    await env2.m.undo(ref)
    await env2.m.redo(ref)
    await expectSameAfterReload(env2, ref)
  })

  it('niente si salva per comandi senza effetto (testo identico): updatedAt invariato sul disco', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    const a = await env.m.add(ref, { text: 'Lucidatura' })
    const before = (await env.rows('chairSessions'))[0]
    env.clock.advance(5000)
    await env.m.update(ref, a.id, 'Lucidatura')
    const after = (await env.rows('chairSessions'))[0]
    expect(after.updatedAt).toBe(before.updatedAt)
    expect(after.payload).toBe(before.payload)
  })

  it('ricarica a metà comando (il salvataggio non è ancora finito): stato prima o dopo, mai una via di mezzo', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Primo appunto' })
    const inFlight = env.m.add(ref, { text: 'Secondo appunto' })
    const env2 = await env.reload() // seconda scheda/app riaperta mentre la prima salva
    const seen = live(await env2.m.get(ref.visitId)).map((s) => s.text)
    expect([['Primo appunto'], ['Primo appunto', 'Secondo appunto']]).toContainEqual(seen)
    await inFlight
    const env3 = await env.reload()
    expect(live(await env3.m.get(ref.visitId)).map((s) => s.text)).toEqual(['Primo appunto', 'Secondo appunto'])
  })
})

describe('Fase 2 · sedute incompiute', () => {
  it('unfinished: solo attive e in pausa dell\'owner corrente, con paziente e numero di appunti; mai le chiuse', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 1) // omonima
    const c = await seedRef(env.store, 2)
    for (const x of [a, b, c]) await env.m.start(x.ref)
    await env.m.add(a.ref, { text: 'Uno' })
    await env.m.add(a.ref, { text: 'Due' })
    await env.m.add(b.ref, { text: 'Tre' })
    await env.m.pause(b.ref)
    await env.m.add(c.ref, { text: 'Quattro' })
    await env.m.close(c.ref)
    const env2 = await env.reload()
    const u = await env2.m.unfinished()
    expect(u.map((x) => x.visitId).sort()).toEqual([a.ref.visitId, b.ref.visitId].sort())
    const ua = u.find((x) => x.visitId === a.ref.visitId)!
    const ub = u.find((x) => x.visitId === b.ref.visitId)!
    expect(ua.patientId).toBe(a.ref.patientId)
    expect(ub.patientId).toBe(b.ref.patientId) // omonimi: distinti per id, mai per nome
    expect(ua.count).toBe(2)
    expect(ub.count).toBe(1)
    expect(ub.status).toBe('in-pausa')
  })

  it('il conteggio esclude il cestino; una seduta vuota è comunque recuperabile', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 2)
    await env.m.start(a.ref)
    await env.m.start(b.ref)
    const x = await env.m.add(a.ref, { text: 'Da togliere' })
    await env.m.add(a.ref, { text: 'Da tenere' })
    await env.m.remove(a.ref, x.id)
    const u = await (await env.reload()).m.unfinished()
    expect(u.find((y) => y.visitId === a.ref.visitId)?.count).toBe(1)
    expect(u.map((y) => y.visitId)).toContain(b.ref.visitId)
  })

  it('pausa e ripresa dopo una ricarica: lo stato torna attivo e si continua a scrivere', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Prima della pausa' })
    await env.m.pause(ref)
    const env2 = await env.reload()
    await env2.m.resume(ref)
    await env2.m.add(ref, { text: 'Dopo la ripresa' })
    const env3 = await env2.reload()
    const s = await env3.m.get(ref.visitId)
    expect(s?.status).toBe('attiva')
    expect(live(s).map((x) => x.text)).toEqual(['Prima della pausa', 'Dopo la ripresa'])
  })

  it('promemoria di età: < 7 giorni niente, ≥ 7 avviso, ≥ 30 proposta di eliminazione; mai cancellazione automatica', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const t0 = Date.UTC(2026, 11, 1, 9)
    vi.setSystemTime(t0)
    const env = await openEnv(qa)
    env.clock.set(t0)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Seduta dimenticata' })
    const at = async (days: number) => {
      vi.setSystemTime(t0 + days * DAY)
      env.clock.set(t0 + days * DAY)
      const u = await (await env.reload()).m.unfinished()
      return u.find((x) => x.visitId === ref.visitId)
    }
    expect((await at(2))?.level).toBe('nessuno')
    expect((await at(8))?.level).toBe('avviso')
    expect((await at(31))?.level).toBe('eliminazione')
    const old = await at(120)
    expect(old, 'una seduta vecchia resta finché non la si scarta').toBeTruthy()
    expect(await env.store.db.table('chairSessions').count()).toBe(1)
  })

  it('discard esplicito: tutto nel cestino, seduta chiusa, non più tra le incompiute, nessun testo per Visit.notes', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Uno' })
    await env.m.add(ref, { text: 'Due', visibility: 'personale' })
    await env.m.discard(ref)
    const env2 = await env.reload()
    expect((await env2.m.unfinished()).map((u) => u.visitId)).not.toContain(ref.visitId)
    const s = await env2.m.get(ref.visitId)
    if (s) {
      expect(s.status).toBe('chiusa')
      expect(live(s)).toEqual([])
    }
    expect(await env2.m.notesForVisit(ref.visitId)).toBe('')
  })

  it('discard con il paziente sbagliato: rifiutato, niente scartato', async () => {
    const env = await openEnv(qa)
    const a = await seedRef(env.store, 0)
    const b = await seedRef(env.store, 1)
    await env.m.start(a.ref)
    await env.m.add(a.ref, { text: 'Uno' })
    await expect(env.m.discard({ visitId: a.ref.visitId, patientId: b.ref.patientId })).rejects.toBeTruthy()
    expect((await env.m.unfinished()).map((u) => u.visitId)).toContain(a.ref.visitId)
  })

  it('nessuna approvazione automatica: la ricarica e il recupero non scrivono Visit.notes', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store, 0, '2026-12-22', 'Note scritte a mano prima')
    await env.m.start(ref)
    await env.m.add(ref, { text: 'Appunto in poltrona' })
    await env.m.pause(ref)
    const env2 = await env.reload()
    await env2.m.unfinished()
    await env2.m.resume(ref)
    expect((await env2.store.visits.get(ref.visitId))?.notes).toBe('Note scritte a mano prima')
  })
})

describe('Fase 2 · volume', () => {
  it('50 appunti × 20 sedute persistiti: dopo la ricarica tutto identico, unfinished le elenca tutte', async () => {
    const env = await openEnv(qa)
    const refs: Ref[] = []
    for (let i = 0; i < 20; i++) {
      const { ref } = await seedRef(env.store, i, `2026-12-${String(1 + (i % 28)).padStart(2, '0')}`)
      refs.push(ref)
      await env.m.start(ref)
    }
    // Comandi intrecciati fra le sedute, come una giornata vera (più tab aperti no: una sola app).
    for (let k = 0; k < 50; k++) {
      await Promise.all(
        refs.map((ref, i) =>
          env.m.add(ref, { id: `s${i}-${k}`, text: `Appunto ${k} della seduta ${i}`, visibility: k % 7 === 3 ? 'personale' : 'clinico' }),
        ),
      )
    }
    for (const [i, ref] of refs.entries()) if (i % 4 === 0) await env.m.pause(ref)
    const snapshot = new Map<string, unknown>()
    for (const ref of refs) snapshot.set(ref.visitId, observable(await env.m.get(ref.visitId)))
    const t = Date.now()
    const env2 = await env.reload()
    for (const ref of refs) expect(observable(await env2.m.get(ref.visitId))).toEqual(snapshot.get(ref.visitId))
    const u = await env2.m.unfinished()
    expect(u).toHaveLength(20)
    for (const x of u) expect(x.count).toBe(50)
    expect(Date.now() - t, 'ricarica + lettura di 20 sedute da 50 appunti').toBeLessThan(15000)
  }, 120_000)

  it('una seduta con 300 appunti e 200 operazioni nella pila: salvataggio e ricarica corretti', async () => {
    const env = await openEnv(qa)
    const { ref } = await seedRef(env.store)
    await env.m.start(ref)
    for (let k = 0; k < 300; k++) await env.m.add(ref, { id: `x${k}`, text: `Appunto lungo numero ${k} `.repeat(4).trim() })
    const before = observable(await env.m.get(ref.visitId))
    expect((before as { undo: unknown[] }).undo.length).toBe(200)
    const env2 = await env.reload()
    expect(observable(await env2.m.get(ref.visitId))).toEqual(before)
  }, 120_000)
})
