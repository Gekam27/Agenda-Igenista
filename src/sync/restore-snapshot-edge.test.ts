// @vitest-environment node
/** P4, casi limite trovati dalla revisione indipendente (falliva ognuno prima della correzione). Dati inventati. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `rv5-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
async function setup() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  await a.engine.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await sync(b, cloud)
  const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
  return { cloud, passphrase, a, b, backup }
}
const names = async (s: AgendaStore) => (await s.patients.list()).map((x) => x.firstName).sort()

describe('rv5 P4', () => {
  it('D1: annullare l’istantanea più vecchia mentre un secondo ripristino è in attesa non riattiva il cursore vecchio (il primo ripristino è già nel cloud)', async () => {
    const { cloud, passphrase, a, b, backup } = await setup()
    await tick()
    await a.store.patients.save({ firstName: 'Nuova', lastName: 'Prova', studioIds: [] })
    await sync(a, cloud)
    await sync(b, cloud)
    await tick()
    await a.store.backup.importAll(backup, { passphrase }) // S1 = Lia+Nuova
    await a.engine.resolveRestore(cloud.remote(), 'backup') // Nuova cancellata nel cloud
    await sync(b, cloud)
    expect(await names(b.store)).toEqual(['Lia'])
    await tick()
    await a.store.backup.importAll(backup, { passphrase }) // S2, ripristino in attesa
    const s1 = (await a.store.backup.snapshots()).at(-1)!
    await a.store.backup.undoRestore(s1.id)
    await a.store.vault.unlock(passphrase)
    expect(await names(a.store)).toEqual(['Lia', 'Nuova'])
    const pending = (await a.engine.getMeta())!.restorePending
    if (!pending) await sync(a, cloud)
    // Atteso: la sync aspetta una scelta (il ripristino 1 è già arrivato altrove).
    // Reale: restorePending false, cursore vecchio: la lapide del ripristino 1 cancella "Nuova" in silenzio.
    expect(await names(a.store)).toEqual(['Lia', 'Nuova'])
    expect(pending).toBe(true)
  })

  it('D2: collegare con "Usa i dati del cloud" un telefono senza pazienti non cancella le istantanee esistenti', async () => {
    const { cloud, passphrase } = await setup()
    const { store: other } = await freshStore()
    const p = await other.patients.save({ firstName: 'Locale', lastName: 'Prova', studioIds: [] })
    const bk = JSON.parse(JSON.stringify(await other.backup.exportAll()))
    await other.patients.save({ firstName: 'Dopo il backup', lastName: 'Prova', studioIds: [] })
    await other.backup.importAll(bk, { passphrase: 'frase segreta di prova' }) // istantanea con "Dopo il backup"
    expect(await other.backup.snapshots()).toHaveLength(1)
    await other.patients.remove(p.id) // nessun paziente/studio: isEmpty() === true
    expect(await other.backup.isEmpty()).toBe(true)
    await createSyncEngine(other, { allowTestKdf: true }).adoptRemoteVault(cloud.remote())
    void passphrase
    // L'istantanea di prima del ripristino resta (prima della correzione: cancellata).
    expect((await other.backup.snapshots()).map((x) => x.reason)).toContain('import')
  })

  it('D3: annullare "riscarica dal cloud" non cancella l’istantanea di prima del ripristino (i dati originali)', async () => {
    const { cloud, passphrase, a, backup } = await setup()
    await tick()
    await a.store.patients.save({ firstName: 'Originale', lastName: 'Prova', studioIds: [] })
    await a.store.backup.importAll(backup, { passphrase }) // S1 contiene "Originale" (non ancora inviata)
    await a.engine.resolveRestore(cloud.remote(), 'cloud') // S2
    const s2 = (await a.store.backup.snapshots()).find((s) => s.reason === 'cloud')!
    await a.store.backup.undoRestore(s2.id)
    // Si torna al ripristino in attesa: per tornare ancora indietro serve S1.
    expect((await a.store.backup.snapshots()).map((s) => s.reason)).toContain('import') // reale: ['undo','cloud']
  })

  it('D4: annullare dopo "Scollega" non riattiva il collegamento vecchio', async () => {
    const { passphrase, a, backup } = await setup()
    await a.store.backup.importAll(backup, { passphrase })
    await a.engine.unlink()
    const [s] = await a.store.backup.snapshots()
    await a.store.backup.undoRestore(s.id)
    expect(await a.engine.getMeta()).toBeUndefined() // reale: collegamento a user-1 di nuovo presente
  })

  it('D5: orologio avanti al momento di un’istantanea: si cancella comunque la più vecchia, non la più recente', async () => {
    const { passphrase, a, backup } = await setup()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10 * 86_400_000 })
    await a.store.backup.importAll(backup, { passphrase }) // S1 con ora "nel futuro"
    vi.useRealTimers()
    await a.store.patients.save({ firstName: 'X', lastName: 'Prova', studioIds: [] })
    await a.store.backup.importAll(backup, { passphrase }) // S2 (contiene X)
    await a.store.patients.save({ firstName: 'Y', lastName: 'Prova', studioIds: [] })
    await a.store.backup.importAll(backup, { passphrase }) // S3 (contiene Y): deve restare S2, non S1
    const kept = await a.store.backup.snapshots()
    const rowsOf = async (id: string) => a.store.db.recoveryRows.where('snap').equals(id).filter((r) => r.tbl === 'patients').count()
    expect(await Promise.all(kept.map((k) => rowsOf(k.id)))).toEqual([2, 2]) // reale: S1 (1 paziente) tenuta, S2 cancellata
  })
})
