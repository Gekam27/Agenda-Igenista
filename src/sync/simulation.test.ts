// @vitest-environment node
/**
 * Simulazione casuale (ripetibile dal seme): tre dispositivi con orologi diversi, rete che cade a metà,
 * moduli aperti, cancellazioni e scelte sui conflitti. Alla fine: tutti uguali tra loro e al cloud,
 * nessun testo scritto sparito senza che qualcuno l'avesse visto, nessuna seduta senza paziente.
 * Dati inventati. Più semi: SIM_SEEDS=da-a (es. SIM_SEEDS=1-500).
 */
import { describe, expect, it } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import type { Patient, Visit } from '../data/types'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine, type SyncRemote } from './engine'
import { FakeCloud } from './fakeRemote'

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const [FROM, TO] = (env.SIM_SEEDS ?? '1-25').split('-').map(Number)

function rng(seed: number) {
  let a = seed * 2654435761
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const RealDate = Date
async function at<T>(clock: { now: number; skew: number }, fn: () => Promise<T>): Promise<T> {
  const now = () => (clock.now += 1) + clock.skew
  class D extends RealDate {
    constructor(...x: unknown[]) {
      super(...((x.length ? x : [now()]) as [number]))
    }
    static now() {
      return now()
    }
  }
  globalThis.Date = D as DateConstructor
  try {
    return await fn()
  } finally {
    globalThis.Date = RealDate
  }
}

/** Rete che cade: prima dell'effetto (richiesta persa) o dopo (risposta persa). */
function flaky(remote: SyncRemote, rand: () => number, p: number): SyncRemote {
  const out = { ...remote } as Record<string, unknown>
  for (const [k, f] of Object.entries(remote)) {
    if (k === 'userId' || typeof f !== 'function') continue
    out[k] = async (...args: unknown[]) => {
      if (rand() < p / 2) throw new Error('rete')
      const res = await (f as (...a: unknown[]) => Promise<unknown>)(...args)
      if (rand() < p / 2) throw new Error('rete')
      return res
    }
  }
  return out as unknown as SyncRemote
}

interface Dev {
  store: AgendaStore
  engine: SyncEngine
  skew: number
  own: Set<string>
  forms: { tbl: 'visits' | 'patients'; rec: Visit | Patient; token: string }[]
}

async function simulate(seed: number, steps: number) {
  const rand = rng(seed)
  const pick = <T,>(xs: T[]): T | undefined => xs[Math.floor(rand() * xs.length)]
  const clock = { now: RealDate.now(), skew: 0 }
  const cloud = new FakeCloud()
  const { store, passphrase } = await freshStore()
  const devs: Dev[] = [{ store, engine: createSyncEngine(store, { allowTestKdf: true }), skew: 0, own: new Set(), forms: [] }]
  const on = <T,>(d: Dev, fn: () => Promise<T>) => at(Object.assign(clock, { skew: d.skew }), fn)
  await on(devs[0], () => devs[0].engine.link(cloud.remote()))
  for (const i of [1, 2]) {
    const s = createDexieStore({ dbName: `sim-${seed}-${i}-${Math.random()}`, fastKdfForTests: true })
    const d: Dev = { store: s, engine: createSyncEngine(s, { allowTestKdf: true }), skew: 0, own: new Set(), forms: [] }
    d.skew = Math.floor((rand() - 0.5) * 200)
    await on(d, () => d.engine.adoptRemoteVault(cloud.remote()))
    await s.vault.unlock(passphrase)
    devs.push(d)
  }

  /** Testi scritti e non ancora sostituiti o cancellati da chi li ha visti. */
  const live = new Set<string>()
  const log: string[] = []
  let n = 0
  const tokenOf = (r: Partial<Visit & Patient>, tbl: string) => (tbl === 'visits' ? r.notes : r.medicalNotes) ?? ''
  const patients = (d: Dev) => d.store.patients.list({ includeArchived: true })
  const visits = (d: Dev) => d.store.visits.range('0000-01-01', '9999-01-01')

  async function write(d: Dev, tbl: 'visits' | 'patients', rec: Partial<Visit & Patient>, seen: string[]) {
    const tok = `${tbl[0]}${++n}`
    // Una versione scritta da questa stessa scheda dell'app è vista per definizione (un modulo alla volta).
    if (rec.id) {
      const cur = tokenOf((await (tbl === 'visits' ? d.store.visits.get(rec.id) : d.store.patients.get(rec.id))) ?? {}, tbl)
      if (d.own.has(cur)) seen = [...seen, cur]
    }
    if (tbl === 'visits') await d.store.visits.save({ ...(rec as Visit), notes: tok })
    else await d.store.patients.save({ ...(rec as Patient), medicalNotes: tok })
    seen.forEach((s) => live.delete(s))
    live.add(tok)
    d.own.add(tok)
    log.push(`${devs.indexOf(d)} scrive ${tok} visti:${seen}`)
    return tok
  }

  async function step(d: Dev) {
    const x = rand()
    const i = devs.indexOf(d)
    if (x < 0.1) return void (await write(d, 'patients', { firstName: 'P', lastName: String(n), studioIds: [] }, []))
    if (x < 0.13) {
      // Appuntamenti: creati, spostati o cancellati.
      const a = pick(await d.store.appointments.range('0000-01-01', '9999-01-01'))
      if (a && rand() < 0.3) return void (await d.store.appointments.remove(a.id))
      const p = pick(await patients(d))
      const time = `${10 + Math.floor(rand() * 9)}:00`
      if (a && rand() < 0.6) await d.store.appointments.save({ ...a, time })
      else if (p) await d.store.appointments.save({ patientId: p.id, date: '2026-12-01', time, durationMin: 30, studioId: 's', treatmentTypeId: 't', status: 'previsto' })
      return
    }
    if (x < 0.25) {
      const p = pick(await patients(d))
      if (p) await write(d, 'visits', { patientId: p.id, date: '2026-12-01', studioId: 's', treatmentTypeId: 't' } as never, [])
      return
    }
    if (x < 0.4) {
      const tbl = rand() < 0.7 ? 'visits' : 'patients'
      const r = pick<Visit | Patient>(tbl === 'visits' ? await visits(d) : await patients(d))
      if (r) await write(d, tbl, r as never, [tokenOf(r, tbl)])
      return
    }
    if (x < 0.48) {
      const tbl = rand() < 0.7 ? 'visits' : 'patients'
      const r = pick<Visit | Patient>(tbl === 'visits' ? await visits(d) : await patients(d))
      if (r) d.forms.push({ tbl, rec: r, token: tokenOf(r, tbl) })
      return
    }
    if (x < 0.58) {
      // Salva un modulo rimasto aperto (a volte più volte, come il salvataggio automatico).
      const f = pick(d.forms)
      if (!f) return
      try {
        f.token = await write(d, f.tbl, f.rec as never, [f.token])
      } catch (e) {
        if (!/cancellato/.test(String(e))) throw e
      }
      return
    }
    if (x < 0.63) {
      const v = pick(await visits(d))
      if (!v) return
      await d.store.visits.remove(v.id)
      live.delete(v.notes)
      d.forms = d.forms.filter((f) => f.rec.id !== v.id)
      log.push(`${i} cancella ${v.notes}`)
      return
    }
    if (x < 0.66) {
      const p = pick(await patients(d))
      if (!p) return
      const gone = [tokenOf(p, 'patients'), ...(await d.store.visits.byPatient(p.id)).map((v) => v.notes)]
      const known = new Set([p.id, ...(await d.store.visits.byPatient(p.id)).map((v) => v.id)])
      for (const r of await d.store.db.conflicts.toArray()) if (r.patientId === p.id) known.add(r.recordId as string)
      for (const c of await d.store.conflicts.list()) if (known.has(c.recordId) && c.lost) gone.push(tokenOf(c.lost as never, c.tbl))
      await d.store.patients.remove(p.id)
      gone.forEach((t) => live.delete(t))
      d.forms = d.forms.filter((f) => !known.has(f.rec.id))
      log.push(`${i} cancella paziente ${gone}`)
      return
    }
    if (x < 0.72) {
      const c = pick(await d.store.conflicts.list())
      if (!c || c.tbl === 'patients' && c.kind !== 'edit') return
      const choice = rand() < 0.5 ? 'keep-current' : 'apply-lost'
      const lost = c.lost ? tokenOf(c.lost as never, c.tbl) : undefined
      const cur = c.tbl === 'visits' ? await d.store.visits.get(c.recordId) : await d.store.patients.get(c.recordId)
      if (choice === 'apply-lost' && c.kind !== 'edit' && !cur) return
      try {
        await d.store.conflicts.resolve(c.id, choice)
      } catch (e) {
        if (!/cancellato/.test(String(e))) throw e
        return
      }
      if (choice === 'keep-current') {
        if (lost) live.delete(lost)
      } else if (cur) live.delete(tokenOf(cur as never, c.tbl))
      log.push(`${i} ${choice} ${c.tbl} ${c.kind} perso:${lost} attuale:${cur && tokenOf(cur as never, c.tbl)}`)
      return
    }
    const p = rand() < 0.4 ? 0.25 : 0
    const ok = await d.engine.sync(flaky(cloud.remote(), rand, p)).then(() => 'ok', (e) => String(e))
    if (ok !== 'ok' && !/rete/.test(ok)) throw new Error(ok)
    log.push(`${i} sync ${ok}`)
  }

  for (let i = 0; i < steps; i++) {
    const d = pick(devs)!
    clock.now += Math.floor(rand() * 100)
    // Dati di un paziente cancellato altrove: il salvataggio si rifiuta con un errore chiaro.
    await on(d, () => step(d)).catch((e) => {
      if (!/cancellato/.test(String(e))) throw e
    })
  }
  for (let r = 0; r < 5; r++) for (const d of devs) await on(d, () => d.engine.sync(cloud.remote()))

  const state = async (d: Dev) => ({
    patients: (await patients(d)).map((p) => `${p.id}:${p.medicalNotes}`).sort(),
    visits: (await visits(d)).map((v) => `${v.id}:${v.notes}`).sort(),
    appointments: (await d.store.appointments.range('0000-01-01', '9999-01-01')).map((a) => `${a.id}:${a.time}`).sort(),
    conflicts: (await d.store.conflicts.list({ includeResolved: true })).map((c) => `${c.id}:${c.status}`).sort(),
  })
  const states = await Promise.all(devs.map(state))
  const ctx = `seme ${seed}\n${log.join('\n')}`
  expect(states[1], ctx).toEqual(states[0])
  expect(states[2], ctx).toEqual(states[0])
  const alive = [...cloud.records.values()].filter((r) => !r.deleted && ['patients', 'visits', 'appointments', 'conflicts'].includes(r.tbl)).map((r) => r.id).sort()
  expect(alive, ctx).toEqual([...states[0].patients, ...states[0].visits, ...states[0].appointments, ...states[0].conflicts].map((s) => s.slice(0, 36)).sort())
  for (const d of devs) expect(await d.engine.pendingCount(), ctx).toBe(0)

  const found = new Set<string>()
  const ids = new Set((await patients(devs[0])).map((p) => p.id))
  for (const p of await patients(devs[0])) found.add(p.medicalNotes ?? '')
  for (const v of await visits(devs[0])) {
    found.add(v.notes)
    expect(ids.has(v.patientId), `seduta ${v.notes} senza paziente, ${ctx}`).toBe(true)
  }
  // Paziente cancellato: il suo id non resta in nessuna riga (GDPR). Unica eccezione voluta: una modifica della
  // scheda fatta senza aver visto la cancellazione, finché l'utente non sceglie se ripristinarla.
  for (const d of devs) {
    for (const t of ['appointments', 'visits', 'conflicts'])
      for (const row of await d.store.db.table(t).toArray()) {
        const pid = row.patientId ?? (row.tbl === 'patients' ? row.recordId : undefined)
        if (!pid || ids.has(pid) || (row.tbl === 'patients' && row.status === 'open')) continue
        expect.fail(`resto di un paziente cancellato: ${t} ${row.tbl ?? ''} ${row.status ?? ''} ${row.id}, ${ctx}`)
      }
  }
  for (const c of await devs[0].store.conflicts.list()) if (c.lost) found.add(tokenOf(c.lost as never, c.tbl))
  expect([...live].filter((t) => !found.has(t)), `testi spariti, ${ctx}`).toEqual([])
}

describe('simulazione con tre dispositivi', () => {
  for (let s = FROM; s <= TO; s++) it(`seme ${s}`, () => simulate(s, 60), 30_000)
})
