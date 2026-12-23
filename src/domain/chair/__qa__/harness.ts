/**
 * QA Fase 1: piccole utilità comuni agli scenari (manager + orologio + invarianti).
 */
import { expect } from 'vitest'
import { active, createQaManager, type QaManager, type QaSession, type Ref } from './adapter'
import { FakeClock, fakeVisitId, type FakePatient } from './fakes'

export interface Harness {
  m: QaManager
  clock: FakeClock
  /** Apre una seduta nuova per il paziente e restituisce il riferimento { visitId, patientId }. */
  open(p: FakePatient, label?: string): Promise<Ref>
  /** Testi degli appunti attivi in ordine. */
  texts(ref: Ref): Promise<string[]>
  session(ref: Ref): Promise<QaSession>
}

export async function harness(): Promise<Harness> {
  const clock = new FakeClock()
  const m = await createQaManager({ now: clock.now })
  const session = async (ref: Ref) => {
    const s = await m.get(ref.visitId)
    if (!s) throw new Error(`seduta ${ref.visitId} assente`)
    return s
  }
  return {
    m,
    clock,
    open: async (p, label) => {
      const ref = { visitId: fakeVisitId(label), patientId: p.id }
      await m.start(ref)
      clock.advance(1000)
      return ref
    },
    texts: async (ref) => active(await session(ref)).map((s) => s.text),
    session,
  }
}

/**
 * Invarianti che devono valere dopo QUALSIASI comando (contratto, regole 1-6):
 * - ogni appunto appartiene alla seduta e al paziente della seduta;
 * - seq degli attivi = 0..n-1 senza buchi né doppioni;
 * - nessun testo vuoto; la prima versione è 'creato'; rawText = testo della prima versione;
 * - pile di annullamento ≤ 200;
 * - id univoci.
 */
export function expectInvariants(s: QaSession): void {
  const ids = new Set<string>()
  for (const seg of s.segments) {
    expect(seg.visitId, `appunto ${seg.id} in seduta sbagliata`).toBe(s.visitId)
    expect(seg.patientId, `appunto ${seg.id} con paziente sbagliato`).toBe(s.patientId)
    expect(ids.has(seg.id), `id doppio ${seg.id}`).toBe(false)
    ids.add(seg.id)
    expect(seg.text.trim().length, `appunto ${seg.id} vuoto`).toBeGreaterThan(0)
    expect(seg.versions.length).toBeGreaterThanOrEqual(1)
    expect(seg.versions[0].reason).toBe('creato')
    expect(seg.rawText).toBe(seg.versions[0].text)
  }
  const seqs = active(s).map((x) => x.seq)
  expect(seqs).toEqual(seqs.map((_, i) => i))
  expect(s.undo.length).toBeLessThanOrEqual(200)
  expect(s.redo.length).toBeLessThanOrEqual(200)
}
