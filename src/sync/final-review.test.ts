// @vitest-environment node
/**
 * Revisione finale trasversale P1-P5: difetti che nascono dall'incontro tra le parti.
 * Ogni test falliva prima della correzione. Dati inventati, cloud in memoria.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

const GRACE = 60_000
let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
const engineFor = (store: AgendaStore) => createSyncEngine(store, { allowTestKdf: true, blobGraceMs: GRACE })
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `rvf-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = engineFor(store)
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
const names = async (s: AgendaStore) => (await s.patients.list()).map((x) => x.firstName).sort()
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function setup() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: engineFor(store) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  await a.engine.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await sync(b, cloud)
  return { cloud, passphrase, a, b, p }
}

describe('revisione finale P1-P5', () => {
  it('R1 (GDPR): un paziente cancellato su un altro telefono sparisce anche dalle istantanee locali', async () => {
    const { cloud, passphrase, a, b, p } = await setup()
    const backup = JSON.parse(JSON.stringify(await b.store.backup.exportAll()))
    await tick()
    await b.store.backup.importAll(backup, { passphrase }) // istantanea "import" con Lia
    await b.engine.resolveRestore(cloud.remote(), 'cloud') // istantanea "cloud" con Lia
    await tick()
    await a.store.patients.remove(p.id)
    await sync(a, cloud)
    await sync(b, cloud)
    expect(await names(b.store)).toEqual([])
    const snap = (await b.store.backup.snapshots()).find((s) => s.reason === 'import')!
    await b.store.backup.undoRestore(snap.id)
    await b.store.vault.unlock(passphrase)
    // Prima: Lia tornava qui e, con "backup", su tutti i telefoni.
    expect(await names(b.store)).toEqual([])
    const left = await b.store.db.recoveryRows.filter((r) => r.tbl === 'patients' && (r.row as { id?: string }).id === p.id).count()
    expect(left).toBe(0)
  })

  it('R2: annullamenti ripetuti non accumulano copie intere del database', async () => {
    const { passphrase, a } = await setup()
    const backup = JSON.parse(JSON.stringify(await a.store.backup.exportAll()))
    await a.store.backup.importAll(backup, { passphrase })
    for (let i = 0; i < 5; i++) {
      const last = (await a.store.backup.snapshots())[0]
      await a.store.backup.undoRestore(last.id)
      await a.store.vault.unlock(passphrase)
    }
    // Al massimo MAX_SNAPSHOTS (2) + 1 durante un annullamento. Prima: 6.
    expect((await a.store.backup.snapshots()).length).toBeLessThanOrEqual(3)
    expect(await names(a.store)).toEqual(['Lia'])
  })

  it('R3: "vince il backup" rimanda con l’ora del ripristino un conflitto che il cloud ha cancellato', async () => {
    const { cloud, passphrase, a, b, p } = await setup()
    await tick()
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '000 111' })
    await tick()
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, phone: '000 222' })
    await sync(a, cloud)
    await sync(b, cloud)
    await sync(a, cloud)
    await sync(b, cloud)
    expect(await a.store.conflicts.count()).toBe(1)
    expect(await b.store.conflicts.count()).toBe(1)
    const backup = JSON.parse(JSON.stringify(await a.store.backup.exportAll()))
    await tick()
    await b.store.patients.remove(p.id) // cancella anche il conflitto nel cloud
    await sync(b, cloud)
    expect([...cloud.records.values()].filter((r) => r.tbl === 'conflicts' && !r.deleted)).toHaveLength(0)
    await tick()
    await a.store.backup.importAll(backup, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    await sync(a, cloud)
    await sync(b, cloud)
    // Il paziente torna dal backup e il suo conflitto aperto con lui, su entrambi i telefoni.
    expect(await names(b.store)).toEqual(['Lia'])
    // Prima: il conflitto 'edit' restava solo su A (il server teneva la sua lapide più recente).
    // 'deleted-here': B aveva cancellato il paziente e il backup l'ha riportato: B lo deve sapere.
    expect((await b.store.conflicts.list()).map((c) => c.kind).sort()).toEqual(['deleted-here', 'edit'])
    expect([...cloud.records.values()].filter((r) => r.tbl === 'conflicts' && !r.deleted).length).toBeGreaterThanOrEqual(1)
  })

  it('R4: un file che non si riesce a reinviare non sparisce in silenzio dai controlli', async () => {
    let now = Date.parse('2026-12-19T09:00:00.000Z')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const { cloud, a } = await setup()
    const doc = await a.store.docs.save({ title: 'Referto', category: 'altro' as never, date: '2026-12-14', file: new Blob([new Uint8Array([1])], { type: 'application/pdf' }), fileName: 'x.pdf' })
    await sync(a, cloud)
    expect((await a.engine.getMeta())!.blobCheck?.map((c) => c.id)).toContain(doc.id)
    const broken = () => {
      const r = cloud.remote()
      r.listBlobs = async () => {
        throw new Error('storage non raggiungibile')
      }
      return r
    }
    let res
    for (let i = 0; i < 20; i++) {
      now += Math.ceil(GRACE / 7) + 1000
      vi.setSystemTime(new Date(now))
      res = await a.engine.sync(broken())
    }
    expect((await a.engine.getMeta())!.blobCheck ?? []).toHaveLength(0)
    expect((await a.engine.getMeta())!.healFailed).toEqual([{ tbl: 'docs', id: doc.id }])
    expect(res!.filesNotResent).toBe(1)
  })

  it('R5: voci "conflicts" lasciate in coda dal ripristino di un\u2019app senza P1 non cancellano i conflitti aperti nel cloud', async () => {
    const { cloud, a, b, p } = await setup()
    await tick()
    await a.store.patients.save({ ...(await a.store.patients.get(p.id))!, phone: '000 111' })
    await tick()
    await b.store.patients.save({ ...(await b.store.patients.get(p.id))!, phone: '000 222' })
    await sync(a, cloud)
    await sync(b, cloud)
    await sync(a, cloud)
    await sync(b, cloud)
    const [c] = await b.store.conflicts.list()
    expect(c).toBeDefined()
    // Come lascia le cose "vince il backup" di un'app vecchia: conflitto non presente in locale
    // (tabella sconosciuta), voce in coda senza versione, cursore oltre e nessuna tabella saltata.
    await b.store.db.conflicts.delete(c.id)
    await b.store.db.outbox.put({ tbl: 'conflicts', id: c.id, at: new Date().toISOString() } as never)
    const meta = (await b.engine.getMeta())!
    await b.store.db.syncMeta.put({ ...meta, skipped: undefined } as never)
    await sync(b, cloud)
    await sync(a, cloud)
    // Prima: lapide inviata, la versione persa spariva da tutti i telefoni.
    expect(cloud.records.get(`conflicts:${c.id}`)?.deleted).toBe(false)
    expect(await a.store.conflicts.count()).toBe(1)
    expect(await b.store.conflicts.count()).toBe(1) // riscaricato
  })
})
