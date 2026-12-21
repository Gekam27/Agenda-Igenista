/**
 * P1: modifiche parallele conservate come conflitti. Dati inventati, cloud in memoria.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `confl-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
function clock(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
}
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const VISIT = { patientId: 'p1', date: '2026-12-19', studioId: 's', treatmentTypeId: 't' }

async function setup(count = 2) {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const v = await store.visits.save({ ...VISIT, notes: 'base' } as never)
  await a.engine.link(cloud.remote())
  const others: Dev[] = []
  for (let i = 1; i < count; i++) {
    const d = await device(cloud, passphrase)
    await sync(d, cloud)
    others.push(d)
  }
  return { cloud, passphrase, a, others, v }
}
const notes = async (d: Dev, id: string) => ((await d.store.visits.get(id)) as { notes?: string } | undefined)?.notes
const lostNotes = async (d: Dev) => (await d.store.conflicts.list()).map((c) => c.lost?.notes).sort()
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 2) {
  for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud)
}

describe('conflitti clinici: nessuna modifica parallela persa', () => {
  it('due telefoni offline modificano la stessa seduta: una vince, l’altra è conservata (una sola volta) su entrambi', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await a.store.visits.save({ ...v, notes: 'A: sanguinamento al 16' } as never)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B: tasca 5 mm al 26' } as never)
    await syncAll(cloud, [a, b])

    // Vince la più recente (B); il testo non è mai fuso.
    expect(await notes(a, v.id)).toBe('B: tasca 5 mm al 26')
    expect(await notes(b, v.id)).toBe('B: tasca 5 mm al 26')
    for (const d of [a, b]) {
      expect(await lostNotes(d)).toEqual(['A: sanguinamento al 16'])
      expect(await d.store.conflicts.count()).toBe(1)
    }
    // Un solo conflitto anche nel cloud (stesso id da entrambi i telefoni), e cifrato.
    const inCloud = [...cloud.records.values()].filter((r) => r.tbl === 'conflicts')
    expect(inCloud).toHaveLength(1)
    expect(JSON.stringify(inCloud)).not.toMatch(/sanguinamento|tasca/)
  })

  it('la sola "versione di partenza" non basterebbe: una modifica parallela seguita da altre resta riconosciuta', async () => {
    const { cloud, a, others: [b], v } = await setup()
    // A modifica da "base" (offline). B modifica da "base", sincronizza, e modifica ancora.
    clock('2026-12-19T10:00:00.000Z')
    await a.store.visits.save({ ...v, notes: 'A offline' } as never)
    clock('2026-12-19T10:00:02.000Z')
    await b.store.visits.save({ ...v, notes: 'B uno' } as never)
    await sync(b, cloud)
    clock('2026-12-19T10:00:03.000Z')
    const cur = (await b.store.visits.get(v.id))!
    await b.store.visits.save({ ...cur, notes: 'B due' } as never)
    await sync(b, cloud)
    // Con il solo baseAt: la versione di partenza di "B due" (10:00:02) è dopo "A offline" (10:00:00)
    // → sembrerebbe che "B due" l'abbia vista, e "A offline" sparirebbe in silenzio.
    clock('2026-12-19T10:00:04.000Z')
    await sync(a, cloud)
    expect(await notes(a, v.id)).toBe('B due')
    expect(await lostNotes(a)).toEqual(['A offline'])
  })

  it('tre dispositivi, modifiche ripetute offline e ora identica: nessuna perdita e nessun doppione', async () => {
    // Orologio fermo da prima della creazione: le ore delle modifiche sono quelle scritte qui.
    clock('2026-12-19T09:00:00.000Z')
    const { cloud, a, others: [b, c], v } = await setup(3)
    clock('2026-12-19T11:00:00.000Z')
    // A: tre modifiche di fila offline (catena sua: niente conflitti tra loro).
    await a.store.visits.save({ ...v, notes: 'A1' } as never)
    await a.store.visits.save({ ...(await a.store.visits.get(v.id))!, notes: 'A2' } as never)
    await a.store.visits.save({ ...(await a.store.visits.get(v.id))!, notes: 'A3' } as never)
    // B e C: stessa ora esatta, ognuno la sua.
    clock('2026-12-19T11:00:05.000Z')
    await b.store.visits.save({ ...v, notes: 'B' } as never)
    await c.store.visits.save({ ...v, notes: 'C' } as never)
    vi.useRealTimers()
    await syncAll(cloud, [a, b, c], 3)

    const final = await notes(a, v.id)
    expect(['B', 'C']).toContain(final)
    for (const d of [a, b, c]) {
      expect(await notes(d, v.id)).toBe(final)
      // Le due versioni perse: A3 (ultima della catena di A) e quella tra B e C che non ha vinto.
      expect(await lostNotes(d)).toEqual(['A3', final === 'B' ? 'C' : 'B'].sort())
    }
    expect([...cloud.records.values()].filter((r) => r.tbl === 'conflicts' && !r.deleted)).toHaveLength(2)
  })

  it('modifiche in sequenza tra dispositivi (anche più di 32) non creano conflitti finti', async () => {
    const { cloud, a, others: [b], v } = await setup()
    for (let i = 0; i < 40; i++) {
      const d = i % 2 ? b : a
      await d.store.visits.save({ ...(await d.store.visits.get(v.id))!, notes: `n${i}` } as never)
      await sync(d, cloud)
      await sync(i % 2 ? a : b, cloud)
    }
    expect(await notes(a, v.id)).toBe('n39')
    expect(await a.store.conflicts.count()).toBe(0)
    expect(await b.store.conflicts.count()).toBe(0)
  })

  it('risoluzione esplicita: la versione persa diventa quella attuale ovunque e il conflitto non ricompare', async () => {
    const { cloud, passphrase, a, others: [b], v } = await setup()
    await a.store.visits.save({ ...v, notes: 'A: da tenere' } as never)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B' } as never)
    await syncAll(cloud, [a, b])
    const [c] = await b.store.conflicts.list()
    await b.store.conflicts.resolve(c.id, 'apply-lost')
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) {
      expect(await notes(d, v.id)).toBe('A: da tenere')
      expect(await d.store.conflicts.count()).toBe(0)
      expect((await d.store.conflicts.list({ includeResolved: true }))[0]?.resolution).toBe('apply-lost')
    }
    // Un telefono nuovo scarica tutto: il conflitto risolto non si riapre.
    const c2 = await device(cloud, passphrase)
    await sync(c2, cloud)
    expect(await notes(c2, v.id)).toBe('A: da tenere')
    expect(await c2.store.conflicts.count()).toBe(0)
  })

  it('cancellazione contro modifica: la modifica più recente fa tornare il record e la cancellazione persa si può confermare', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await a.store.visits.remove(v.id)
    await tick()
    await b.store.visits.save({ ...v, notes: 'B dopo' } as never)
    await syncAll(cloud, [a, b])
    expect(await notes(a, v.id)).toBe('B dopo')
    const [c] = await a.store.conflicts.list()
    expect(c.kind).toBe('deleted-here')
    expect((await b.store.conflicts.list())[0]?.kind).toBe('deleted-here')
    await a.store.conflicts.resolve(c.id, 'apply-lost')
    await syncAll(cloud, [a, b])
    expect(await b.store.visits.get(v.id)).toBeUndefined()
    expect(await b.store.conflicts.count()).toBe(0)
  })

  it('modifica contro cancellazione più recente: la modifica persa resta recuperabile', async () => {
    const { cloud, a, others: [b], v } = await setup()
    await b.store.visits.save({ ...v, notes: 'B: nota importante' } as never)
    await tick()
    await a.store.visits.remove(v.id)
    await syncAll(cloud, [a, b])
    expect(await b.store.visits.get(v.id)).toBeUndefined()
    const [c] = await b.store.conflicts.list()
    expect(c.kind).toBe('edit')
    expect(c.lost?.notes).toBe('B: nota importante')
    await b.store.conflicts.resolve(c.id, 'apply-lost')
    await syncAll(cloud, [a, b])
    expect(await notes(a, v.id)).toBe('B: nota importante')
  })
})
