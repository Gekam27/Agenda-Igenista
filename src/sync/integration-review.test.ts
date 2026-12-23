// @vitest-environment node
/** Verifica di integrazione (dic. 2026): moduli aperti durante la sincronizzazione, orologi, file rifiutati. Dati inventati. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `int-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
async function syncAll(cloud: FakeCloud, devs: Dev[], rounds = 2) {
  for (let i = 0; i < rounds; i++) for (const d of devs) await sync(d, cloud)
}
const VISIT = { date: '2026-12-19', studioId: 's', treatmentTypeId: 't' }
async function setup() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  const v = await store.visits.save({ ...VISIT, patientId: p.id, notes: 'base' } as never)
  await a.engine.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await sync(b, cloud)
  return { cloud, a, b, p, v, passphrase }
}
/** Esegue fn con l'orologio di quel telefono spostato. */
async function skewed<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const real = Date
  class D extends real {
    constructor(...x: unknown[]) {
      if (x.length) super(...(x as [number]))
      else super(real.now() + ms)
    }
    static now() {
      return real.now() + ms
    }
  }
  globalThis.Date = D as DateConstructor
  try {
    return await fn()
  } finally {
    globalThis.Date = real
  }
}
const openLost = async (d: Dev) => (await d.store.conflicts.list()).map((c) => c.lost?.notes)
afterEach(() => vi.restoreAllMocks())

describe('modulo aperto mentre arriva una versione nuova', () => {
  it('M1: il salvataggio non cancella in silenzio la modifica arrivata dall altro telefono', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B: allergia al lattice' })
    await syncAll(cloud, [b, a], 1)
    await tick()
    await a.store.visits.save({ ...form, notes: 'A: scritto nel modulo aperto' })
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) {
      expect((await d.store.visits.get(v.id))!.notes).toBe('A: scritto nel modulo aperto')
      expect(await openLost(d)).toEqual(['B: allergia al lattice'])
    }
  })

  it('M2: salvataggi automatici ripetuti dallo stesso modulo, già inviati: nessun conflitto finto', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    for (const t of ['uno', 'due', 'tre']) {
      await tick()
      await a.store.visits.save({ ...form, notes: t })
      await syncAll(cloud, [a, b], 1)
    }
    for (const d of [a, b]) {
      expect((await d.store.visits.get(v.id))!.notes).toBe('tre')
      expect(await d.store.conflicts.count()).toBe(0)
    }
  })

  it('M3: salvataggi automatici dopo la versione arrivata: un solo conflitto', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await a.store.visits.save({ ...form, notes: 'uno' })
    await syncAll(cloud, [a, b])
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B' })
    await syncAll(cloud, [b, a], 1)
    for (const t of ['due', 'tre']) {
      await tick()
      await a.store.visits.save({ ...form, notes: t })
      await syncAll(cloud, [a, b])
    }
    for (const d of [a, b]) {
      expect((await d.store.visits.get(v.id))!.notes).toBe('tre')
      expect(await openLost(d)).toEqual(['B'])
    }
  })

  it('M4: modulo del paziente, stesso caso', async () => {
    const { cloud, a, b, p } = await setup()
    const form = (await a.store.patients.get(p.id))!
    await tick()
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, allergies: 'lattice' })
    await syncAll(cloud, [b, a], 1)
    await tick()
    await a.store.patients.save({ ...form, phone: '1' })
    await syncAll(cloud, [a, b])
    for (const d of [a, b]) expect((await d.store.conflicts.list()).map((c) => c.lost?.allergies)).toEqual(['lattice'])
  })

  it('M5: versione arrivata con lo stesso contenuto che si salva: nessun conflitto', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await tick()
    await b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'uguale' })
    await syncAll(cloud, [b, a], 1)
    await a.store.visits.save({ ...form, notes: 'uguale' })
    await syncAll(cloud, [a, b])
    expect(await a.store.conflicts.count()).toBe(0)
  })

  it('M6: la versione arriva tra la lettura e la scrittura, da un telefono con l orologio avanti: nessuna divergenza', async () => {
    const { cloud, a, b, v } = await setup()
    await skewed(3_600_000, async () => b.store.visits.save({ ...(await b.store.visits.get(v.id))!, notes: 'B avanti' }))
    await sync(b, cloud)
    const form = (await a.store.visits.get(v.id))!
    const get = a.store.db.visits.get.bind(a.store.db.visits)
    let once = true
    vi.spyOn(a.store.db.visits, 'get').mockImplementation((async (id: string) => {
      const r = await get(id)
      if (once && id === v.id) {
        once = false
        await sync(a, cloud)
      }
      return r
    }) as never)
    await a.store.visits.save({ ...form, notes: 'A' })
    vi.restoreAllMocks()
    await syncAll(cloud, [a, b])
    expect((await a.store.visits.get(v.id))!.notes).toBe('A')
    expect((await b.store.visits.get(v.id))!.notes).toBe('A')
    expect(await openLost(b)).toEqual(['B avanti'])
  })
})

describe('record cancellato altrove con il modulo aperto', () => {
  it('T1: visita cancellata da un telefono con l orologio avanti, poi salvata qui: resta uguale ovunque', async () => {
    const { cloud, a, b, v } = await setup()
    const form = (await a.store.visits.get(v.id))!
    await skewed(3_600_000, () => b.store.visits.remove(v.id))
    await syncAll(cloud, [b, a], 1)
    await a.store.visits.save({ ...form, notes: 'scritta dopo' })
    await syncAll(cloud, [a, b])
    expect((await a.store.visits.get(v.id))?.notes).toBe('scritta dopo')
    expect((await b.store.visits.get(v.id))?.notes).toBe('scritta dopo')
  })

  it('T2: seduta nuova per un paziente cancellato altrove: errore chiaro, mai una seduta invisibile', async () => {
    const { cloud, a, b, p } = await setup()
    await b.store.patients.remove(p.id)
    await syncAll(cloud, [b, a])
    await expect(a.store.visits.save({ ...VISIT, patientId: p.id, notes: 'nuova' } as never)).rejects.toThrow(/cancellato/)
    expect(await a.store.db.visits.count()).toBe(0)
  })
})

describe('invio', () => {
  it('I1: un file che il cloud rifiuta (troppo grande) non blocca il resto della sincronizzazione', async () => {
    const { cloud, a, b, p } = await setup()
    const doc = await a.store.docs.save({ title: 'Grande', category: 'altro', date: '2026-12-01', file: new Blob([new Uint8Array(2000)]), fileName: 'g.pdf' } as never)
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '333' })
    await b.store.visits.save({ ...VISIT, patientId: p.id, notes: 'da B' } as never)
    await sync(b, cloud)
    const r = cloud.remote()
    const put = r.putBlob
    r.putBlob = async (path, bytes) => {
      if (bytes.length > 1000) throw new Error('The object exceeded the maximum allowed size')
      return put(path, bytes)
    }
    const res = await a.engine.sync(r)
    await sync(b, cloud)
    expect((await b.store.patients.get(p.id))!.phone).toBe('333')
    expect((await a.store.visits.byPatient(p.id)).map((x) => x.notes)).toContain('da B')
    // Il documento resta qui e in coda, ed è segnalato.
    expect(await a.store.docs.get(doc.id)).toBeTruthy()
    expect(await a.store.db.outbox.get(['docs', doc.id])).toBeTruthy()
    expect(res.rejected).toBe(1)
  })

  it('I2: ricollegare e modificare prima dell invio: nessun conflitto finto sugli altri telefoni', async () => {
    const { cloud, a, b, v } = await setup()
    await syncAll(cloud, [a, b])
    await a.engine.unlink()
    const r = cloud.remote()
    // Cade la rete dopo il collegamento, prima che parta qualsiasi riga.
    const getVault = r.getVault
    let calls = 0
    r.getVault = async () => {
      if (calls++) throw new Error('rete')
      return getVault()
    }
    await a.engine.link(r).catch(() => undefined)
    await tick()
    await a.store.visits.save({ ...(await a.store.visits.get(v.id))!, notes: 'dopo' })
    await syncAll(cloud, [a, b])
    expect((await b.store.visits.get(v.id))!.notes).toBe('dopo')
    expect(await b.store.conflicts.count()).toBe(0)
  })
})
