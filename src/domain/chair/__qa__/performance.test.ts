/**
 * QA Fase 1 — prestazioni, memoria e prova a modello (10.000 operazioni casuali con seme).
 *
 * La prova a modello confronta il ChairSessionManager con un modello di riferimento minimo scritto qui
 * (stato osservabile: appunti attivi in ordine, testi, cestino, stato della seduta, pile annulla/ripristina
 * con il limite di 200). Un fallimento stampa seme, passo e ultime operazioni: si riproduce con QA_SEED=<seme>.
 *
 * Tempi molto larghi per la CI. La crescita della memoria si misura solo se il processo ha `gc`
 * (NODE_OPTIONS=--expose-gc npx vitest run src/domain/chair/__qa__); altrimenti la prova si salta.
 */
import { describe, expect, it } from 'vitest'
import { active, codeOf, dictationResult, type QaManager, type Ref } from './adapter'
import { expectInvariants, harness } from './harness'
import { PATIENTS, Rng, fakeSegmentId } from './fakes'

const proc = (globalThis as unknown as { process?: { env?: Record<string, string | undefined>; memoryUsage?: () => { heapUsed: number } } }).process
const gc = (globalThis as unknown as { gc?: () => void }).gc
const SEED = Number(proc?.env?.QA_SEED ?? 20261222)
/** QA_VERBOSE=1 stampa le misure (per il rapporto), senza cambiare le soglie. */
const report = (msg: string) => {
  if (proc?.env?.QA_VERBOSE) console.info(`[QA misure] ${msg}`)
}

describe('QA prestazioni', () => {
  it('50 appunti × 20 sedute: aggiunte, joinedText e lettura entro tempi larghi', async () => {
    const h = await harness()
    const t0 = performance.now()
    const refs: Ref[] = []
    let slowest = 0
    for (let k = 0; k < 20; k++) {
      const ref = await h.open(k % 2 ? PATIENTS.a : PATIENTS.omonimo1, `perf${k}`)
      refs.push(ref)
      const run = await h.m.beginDictation(ref)
      for (let i = 0; i < 50; i++) {
        const a = performance.now()
        if (i % 2) await h.m.add(ref, { id: fakeSegmentId(), text: `Seduta ${k} appunto ${i}: tasca ${i % 9} mm sul ${11 + (i % 37)}`, source: 'tastiera' })
        else await h.m.deliver(dictationResult(run, `Seduta ${k} appunto ${i}: non sanguinante`))
        slowest = Math.max(slowest, performance.now() - a)
      }
      await h.m.close(ref)
    }
    const tAdd = performance.now() - t0
    const t1 = performance.now()
    for (const ref of refs) {
      const text = await h.m.joinedText(ref.visitId)
      expect(text.length).toBeGreaterThan(1000)
    }
    const tJoin = performance.now() - t1
    report(`1000 appunti in ${tAdd.toFixed(0)} ms, il più lento ${slowest.toFixed(1)} ms, 20 joinedText in ${tJoin.toFixed(1)} ms`)
    expect(tAdd, `1000 appunti in ${tAdd.toFixed(0)} ms`).toBeLessThan(10_000)
    expect(slowest, `appunto più lento ${slowest.toFixed(1)} ms`).toBeLessThan(500)
    expect(tJoin, `20 joinedText in ${tJoin.toFixed(0)} ms`).toBeLessThan(1_000)
  }, 60_000)

  it('una seduta con 50 appunti e 250 modifiche resta piccola (stato serializzato < 2 MB)', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    const ids: string[] = []
    for (let i = 0; i < 50; i++) {
      const id = fakeSegmentId()
      ids.push(id)
      await h.m.add(ref, { id, text: `Appunto ${i} con un testo clinico sintetico di lunghezza media, tasca 4,5 mm`, source: 'tastiera' })
    }
    for (let e = 0; e < 250; e++) await h.m.update(ref, ids[e % 50], `Appunto ${e % 50} versione ${e} con testo clinico sintetico, tasca ${e % 7} mm`)
    const size = JSON.stringify(await h.session(ref)).length
    report(`seduta con 50 appunti e 250 modifiche: ${(size / 1024).toFixed(0)} KiB`)
    expect(size, `stato di ${(size / 1024).toFixed(0)} KiB`).toBeLessThan(2 * 1024 * 1024)
  })

  it.skipIf(!gc || !proc?.memoryUsage)('memoria: 5 giri di 20 sedute × 50 appunti non lasciano crescita oltre 40 MB', async () => {
    const heap = () => {
      gc!()
      gc!()
      return proc!.memoryUsage!().heapUsed
    }
    const round = async () => {
      const h = await harness()
      for (let k = 0; k < 20; k++) {
        const ref = await h.open(PATIENTS.b, `mem${k}`)
        const off = h.m.subscribe(ref.visitId, () => {})
        for (let i = 0; i < 50; i++) await h.m.add(ref, { id: fakeSegmentId(), text: `Giro appunto ${i}`, source: 'tastiera' })
        off()
        await h.m.close(ref)
      }
    }
    await round() // riscaldamento (JIT, cache dei moduli)
    const before = heap()
    for (let r = 0; r < 5; r++) await round()
    const growth = heap() - before
    report(`memoria dopo 5 giri: crescita ${(growth / 1048576).toFixed(2)} MB (heap ${(before / 1048576).toFixed(1)} MB all'inizio)`)
    expect(growth, `crescita ${(growth / 1048576).toFixed(1)} MB`).toBeLessThan(40 * 1024 * 1024)
  }, 120_000)

  it('10.000 iscrizioni/disiscrizioni: nessun listener rimasto attivo', async () => {
    const h = await harness()
    const ref = await h.open(PATIENTS.a)
    let calls = 0
    for (let i = 0; i < 10_000; i++) h.m.subscribe(ref.visitId, () => calls++)()
    await h.m.add(ref, { id: fakeSegmentId(), text: 'Dopo le disiscrizioni', source: 'tastiera' })
    expect(calls).toBe(0)
  })
})

// ---------------------------------------------------------------------------------------------
// Prova a modello
// ---------------------------------------------------------------------------------------------

interface ModelState {
  order: string[] // attivi in ordine
  text: Record<string, string>
  trash: string[] // cancellati con remove (ripristinabili)
}
interface ModelSession {
  ref: Ref
  run: string
  status: 'attiva' | 'in-pausa' | 'chiusa'
  st: ModelState
  undo: ModelState[]
  redo: ModelState[]
  uncertain: Set<string>
  raw: Map<string, string>
  manual: Set<string>
}

const clone = (s: ModelState): ModelState => ({ order: s.order.slice(), text: { ...s.text }, trash: s.trash.slice() })

type OpKind = 'add' | 'add-dup' | 'deliver' | 'update' | 'redictate' | 'remove' | 'remove-again' | 'restore' | 'restore-active' | 'reorder' | 'undo' | 'redo' | 'pause' | 'resume' | 'empty'

async function modelRun(m: QaManager, sessions: ModelSession[], rng: Rng, steps: number) {
  const history: string[] = []
  let uniq = 0
  const fail = (step: number, msg: string): never => {
    throw new Error(`QA modello — seme ${rng.seed}, passo ${step}: ${msg}\nUltime operazioni:\n${history.slice(-15).join('\n')}`)
  }
  const commit = (s: ModelSession, next: ModelState) => {
    s.undo.push(s.st)
    if (s.undo.length > 200) s.undo.shift()
    s.redo = []
    s.st = next
  }

  for (let step = 0; step < steps; step++) {
    const s = rng.pick(sessions)
    const n = s.st.order.length
    const kind = rng.weighted<OpKind>([
      ['add', n > 60 ? 2 : 10],
      ['add-dup', 1],
      ['deliver', n > 60 ? 2 : 8],
      ['update', n ? 6 : 0],
      ['redictate', n ? 4 : 0],
      ['remove', n ? (n > 60 ? 12 : 4) : 0],
      ['remove-again', s.st.trash.length ? 1 : 0],
      ['restore', s.st.trash.length ? 2 : 0],
      ['restore-active', n ? 1 : 0],
      ['reorder', n >= 2 ? 2 : 0],
      ['undo', 5],
      ['redo', 3],
      ['pause', 1],
      ['resume', 1],
      ['empty', 0.5],
    ])
    history.push(`${step}: ${kind} @ ${s.ref.visitId} (${s.status}, ${n} attivi)`)
    let expectedCode: string | undefined
    try {
      switch (kind) {
        case 'add': {
          const id = fakeSegmentId('m')
          const text = `Appunto modello ${++uniq}`
          await m.add(s.ref, { id, text, source: 'tastiera' })
          const next = clone(s.st)
          next.order.push(id)
          next.text[id] = text
          commit(s, next)
          s.raw.set(id, text)
          s.manual.add(id)
          break
        }
        case 'add-dup': {
          // Doppia pressione di "aggiungi": stesso id e stesso contenuto di un appunto scritto a mano e mai modificato.
          const same = s.st.order.filter((id) => s.manual.has(id) && s.raw.get(id) === s.st.text[id])
          if (!same.length) break
          const id = rng.pick(same)
          await m.add(s.ref, { id, text: s.st.text[id], source: 'tastiera' })
          break
        }
        case 'deliver': {
          const text = `Dettato modello ${++uniq}`
          const out = await m.deliver(dictationResult(s.run, text))
          if (s.status === 'in-pausa') {
            if (out.accepted || out.code !== 'seduta-in-pausa' || out.text !== text) fail(step, `in pausa atteso rifiuto con testo, avuto ${JSON.stringify(out)}`)
            break
          }
          if (!out.accepted) fail(step, `consegna rifiutata: ${JSON.stringify(out)}`)
          const after = active(await m.get(s.ref.visitId))
          const seg = after[after.length - 1]
          if (seg?.text !== text) fail(step, `il dettato non è in fondo: ${seg?.text}`)
          const next = clone(s.st)
          next.order.push(seg.id)
          next.text[seg.id] = text
          commit(s, next)
          s.raw.set(seg.id, text)
          break
        }
        case 'update':
        case 'redictate': {
          const id = s.st.order[rng.int(0, n - 1)]
          const text = `${kind === 'update' ? 'Modificato' : 'Ridettato'} ${++uniq}`
          if (kind === 'update') await m.update(s.ref, id, text)
          else if (s.status === 'in-pausa') {
            // Giro 2: la ridettatura è dettatura, rifiutata in pausa (contratto, "Agente 1" punto 8).
            expectedCode = 'seduta-in-pausa'
            await m.redictate(s.ref, id, { text, source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' })
            fail(step, 'ridettatura accettata in pausa')
          } else await m.redictate(s.ref, id, { text, source: 'voce-locale', engine: 'webspeech-local', processing: 'dichiarato-dal-browser' })
          const next = clone(s.st)
          next.text[id] = text
          commit(s, next)
          break
        }
        case 'remove': {
          const id = s.st.order[rng.int(0, n - 1)]
          await m.remove(s.ref, id)
          const next = clone(s.st)
          next.order = next.order.filter((x) => x !== id)
          next.trash.push(id)
          commit(s, next)
          break
        }
        case 'remove-again': {
          await m.remove(s.ref, rng.pick(s.st.trash))
          break
        }
        case 'restore': {
          const id = rng.pick(s.st.trash)
          await m.restore(s.ref, id)
          const next = clone(s.st)
          next.trash = next.trash.filter((x) => x !== id)
          next.order.push(id) // posizione non fissata dal contratto: la si legge dall'implementazione (A7)
          commit(s, next)
          s.uncertain.add(id)
          break
        }
        case 'restore-active': {
          await m.restore(s.ref, s.st.order[rng.int(0, n - 1)])
          break
        }
        case 'reorder': {
          const ids = rng.derangedShuffle(s.st.order)
          await m.reorder(s.ref, ids)
          const next = clone(s.st)
          next.order = ids
          commit(s, next)
          break
        }
        case 'undo': {
          if (!s.undo.length) {
            expectedCode = 'niente-da-annullare'
            await m.undo(s.ref)
            fail(step, 'undo a pila vuota non ha dato errore')
          }
          await m.undo(s.ref)
          s.redo.push(s.st)
          s.st = s.undo.pop()!
          break
        }
        case 'redo': {
          if (!s.redo.length) {
            expectedCode = 'niente-da-ripristinare'
            await m.redo(s.ref)
            fail(step, 'redo a pila vuota non ha dato errore')
          }
          await m.redo(s.ref)
          s.undo.push(s.st)
          if (s.undo.length > 200) s.undo.shift()
          s.st = s.redo.pop()!
          break
        }
        case 'pause': {
          await m.pause(s.ref)
          s.status = 'in-pausa'
          break
        }
        case 'resume': {
          await m.resume(s.ref)
          s.status = 'attiva'
          break
        }
        case 'empty': {
          expectedCode = 'testo-vuoto'
          await m.add(s.ref, { id: fakeSegmentId('m'), text: '   ', source: 'tastiera' })
          fail(step, 'testo vuoto accettato')
        }
      }
    } catch (e) {
      const code = (e as { code?: string }).code
      if (!expectedCode || code !== expectedCode) {
        if (e instanceof Error && e.message.startsWith('QA modello')) throw e
        fail(step, `eccezione inattesa ${code ?? ''} ${(e as Error).message}`)
      }
    }

    // Confronto con l'implementazione.
    const real = await m.get(s.ref.visitId)
    if (!real) fail(step, 'seduta sparita')
    if (real!.status !== s.status) fail(step, `stato ${real!.status} ≠ ${s.status}`)
    const act = active(real)
    const realIds = act.map((x) => x.id)
    if (realIds.length !== s.st.order.length) fail(step, `attivi ${realIds.length} ≠ modello ${s.st.order.length}`)
    const sure = (ids: string[]) => ids.filter((x) => !s.uncertain.has(x))
    if (sure(realIds).join('|') !== sure(s.st.order).join('|')) fail(step, `ordine diverso\n reale  ${realIds.join(',')}\n modello ${s.st.order.join(',')}`)
    if ([...realIds].sort().join('|') !== [...s.st.order].sort().join('|')) fail(step, 'insiemi di attivi diversi')
    for (const seg of act) {
      if (seg.text !== s.st.text[seg.id]) fail(step, `testo di ${seg.id}: "${seg.text}" ≠ "${s.st.text[seg.id]}"`)
      if (seg.visitId !== s.ref.visitId || seg.patientId !== s.ref.patientId) fail(step, `appunto ${seg.id} fuori seduta`)
      const raw = s.raw.get(seg.id)
      if (raw !== undefined && seg.rawText !== raw) fail(step, `rawText di ${seg.id} modificato`)
    }
    if (real!.undo.length !== s.undo.length) fail(step, `pila annulla ${real!.undo.length} ≠ modello ${s.undo.length}`)
    if (real!.redo.length !== s.redo.length) fail(step, `pila ripristina ${real!.redo.length} ≠ modello ${s.redo.length}`)
    if (s.uncertain.size) {
      // Si adotta l'ordine reale: da qui in poi annulla deve ritrovarlo esattamente.
      s.st = { ...s.st, order: realIds }
      s.uncertain.clear()
    }
    if (step % 250 === 0) expectInvariants(real!)
  }
}

describe('QA prova a modello — 10.000 operazioni casuali con seme', () => {
  it(`4 sedute (omonimi compresi), seme ${SEED}: l’implementazione coincide sempre con il modello`, async () => {
    const h = await harness()
    const rng = new Rng(SEED)
    const sessions: ModelSession[] = []
    for (const p of [PATIENTS.a, PATIENTS.b, PATIENTS.omonimo1, PATIENTS.omonimo2]) {
      const ref = await h.open(p, 'modello')
      sessions.push({ ref, run: '', status: 'attiva', st: { order: [], text: {}, trash: [] }, undo: [], redo: [], uncertain: new Set(), raw: new Map(), manual: new Set() })
    }
    // Una corsa di dettatura per seduta, aperte in sequenza: le vecchie restano valide per i ritardatari.
    for (const s of sessions) s.run = await h.m.beginDictation(s.ref)
    const t0 = performance.now()
    await modelRun(h.m, sessions, rng, 10_000)
    const ms = performance.now() - t0
    report(`prova a modello: 10.000 operazioni in ${ms.toFixed(0)} ms`)
    expect(ms, `10.000 operazioni in ${ms.toFixed(0)} ms`).toBeLessThan(60_000)
    // Chiusura finale: tutto in sola lettura, contenuto invariato.
    for (const s of sessions) {
      const before = await h.m.joinedText(s.ref.visitId)
      await h.m.close(s.ref)
      expect(await codeOf(() => h.m.add(s.ref, { id: fakeSegmentId(), text: 'Dopo la chiusura', source: 'tastiera' }))).toBe('seduta-chiusa')
      expect(await h.m.joinedText(s.ref.visitId)).toBe(before)
      expectInvariants((await h.m.get(s.ref.visitId))!)
    }
  }, 180_000)

  it('altri 3 semi brevi (1.000 operazioni ciascuno)', async () => {
    for (const seed of [1, 42, 7_777]) {
      const h = await harness()
      const rng = new Rng(seed)
      const ref = await h.open(PATIENTS.c, `seme${seed}`)
      const s: ModelSession = { ref, run: await h.m.beginDictation(ref), status: 'attiva', st: { order: [], text: {}, trash: [] }, undo: [], redo: [], uncertain: new Set(), raw: new Map(), manual: new Set() }
      await modelRun(h.m, [s], rng, 1_000)
    }
  }, 120_000)
})
