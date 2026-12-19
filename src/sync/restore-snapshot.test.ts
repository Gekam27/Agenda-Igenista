// @vitest-environment node
/**
 * P4: istantanea automatica prima di ogni ripristino, annullabile. Dati inventati, cloud in memoria.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InsufficientSpaceError, SNAPSHOT_DAYS, createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
type Dev = { store: AgendaStore; engine: SyncEngine }
async function device(cloud: FakeCloud, passphrase: string): Promise<Dev> {
  const store = createDexieStore({ dbName: `p4-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const tick = () => new Promise((r) => setTimeout(r, 3))
const sync = (d: Dev, cloud: FakeCloud) => d.engine.sync(cloud.remote())
const img = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function setup() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
  await a.engine.link(cloud.remote())
  const b = await device(cloud, passphrase)
  await sync(b, cloud)
  const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
  return { cloud, passphrase, a, b, p, backup }
}
const names = async (s: AgendaStore) => (await s.patients.list()).map((x) => x.firstName).sort()

describe('P4: ripristino sicuro', () => {
  it('ripristino di un backup e annullamento prima di scegliere: tutto torna com’era, anche ciò che non era ancora inviato', async () => {
    const { cloud, passphrase, a, b, backup } = await setup()
    await tick()
    // Dopo il backup: una paziente nuova, con foto, ancora da inviare.
    const q = await a.store.patients.save({ firstName: 'Nuova', lastName: 'Prova', studioIds: [] })
    const ph = await a.store.photos.add({ patientId: q.id, kind: 'profilo', date: '2026-12-14', image: img(4, 4), thumb: img(1) })
    const cursorBefore = (await a.engine.getMeta())!.cursor
    await a.store.backup.importAll(backup, { passphrase })
    expect(await names(a.store)).toEqual(['Lia'])
    const [snap] = await a.store.backup.snapshots()
    expect(snap.reason).toBe('import')
    await a.store.backup.undoRestore(snap.id)
    expect(a.store.vault.unlocked).toBe(false)
    await a.store.vault.unlock(passphrase)
    expect(await names(a.store)).toEqual(['Lia', 'Nuova'])
    expect([...new Uint8Array(await (await a.store.photos.image(ph.id))!.arrayBuffer())]).toEqual([4, 4])
    // Nessun ripristino era arrivato nel cloud: la sync riparte da dove era, con le modifiche in coda.
    const meta = (await a.engine.getMeta())!
    expect(meta.restorePending).toBeFalsy()
    expect(meta.cursor).toBe(cursorBefore)
    await sync(a, cloud)
    await sync(b, cloud)
    expect(await names(b.store)).toEqual(['Lia', 'Nuova'])
  })

  it('ripristino già arrivato agli altri ("il backup vince") e poi annullato: la sync aspetta una scelta, e "questo telefono vince" rimette tutto ovunque', async () => {
    const { cloud, passphrase, a, b, backup } = await setup()
    await tick()
    await a.store.patients.save({ firstName: 'Nuova', lastName: 'Prova', studioIds: [] })
    await sync(a, cloud)
    await sync(b, cloud)
    await tick()
    await a.store.backup.importAll(backup, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    await sync(b, cloud)
    expect(await names(b.store)).toEqual(['Lia']) // la cancellazione è arrivata a B
    const [snap] = (await a.store.backup.snapshots()).filter((s) => s.reason === 'import')
    await a.store.backup.undoRestore(snap.id)
    await a.store.vault.unlock(passphrase)
    // Il vecchio cursore/collegamento non riparte da solo: il cloud è cambiato nel frattempo.
    expect((await a.engine.getMeta())!.restorePending).toBe(true)
    await expect(a.engine.sync(cloud.remote())).rejects.toThrow()
    await tick()
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    await sync(b, cloud)
    expect(await names(a.store)).toEqual(['Lia', 'Nuova'])
    expect(await names(b.store)).toEqual(['Lia', 'Nuova'])
  })

  it('anche l’annullamento si può annullare', async () => {
    const { passphrase, a, backup } = await setup()
    await tick()
    await a.store.patients.save({ firstName: 'Nuova', lastName: 'Prova', studioIds: [] })
    await a.store.backup.importAll(backup, { passphrase })
    const [imp] = await a.store.backup.snapshots()
    await a.store.backup.undoRestore(imp.id)
    const undo = (await a.store.backup.snapshots()).find((s) => s.reason === 'undo')!
    await a.store.backup.undoRestore(undo.id)
    await a.store.vault.unlock(passphrase)
    expect(await names(a.store)).toEqual(['Lia'])
  })

  it('"riscarica dal cloud" dopo un ripristino: le modifiche fatte nel frattempo restano recuperabili', async () => {
    const { cloud, passphrase, a, backup } = await setup()
    await a.store.backup.importAll(backup, { passphrase })
    await a.store.patients.save({ firstName: 'Scritta dopo', lastName: 'Prova', studioIds: [] })
    await a.engine.resolveRestore(cloud.remote(), 'cloud')
    const snap = (await a.store.backup.snapshots()).find((s) => s.reason === 'cloud')!
    await a.store.backup.undoRestore(snap.id)
    await a.store.vault.unlock(passphrase)
    expect(await names(a.store)).toContain('Scritta dopo')
    expect((await a.engine.getMeta())!.restorePending).toBe(true)
  })

  it('collegare un telefono con dati a un’altra agenda: i suoi dati restano in un’istantanea', async () => {
    const { cloud, passphrase } = await setup()
    const { store: other, passphrase: otherPass } = await freshStore()
    await other.patients.save({ firstName: 'Locale', lastName: 'Prova', studioIds: [] })
    const engine = createSyncEngine(other, { allowTestKdf: true })
    await engine.adoptRemoteVault(cloud.remote())
    await other.vault.unlock(passphrase)
    expect(await names(other)).toEqual([])
    const [snap] = await other.backup.snapshots()
    expect(snap.reason).toBe('adopt')
    await other.backup.undoRestore(snap.id)
    await other.vault.unlock(otherPass)
    expect(await names(other)).toEqual(['Locale'])
  })

  it('spazio insufficiente: il ripristino non parte e nessun dato cambia', async () => {
    const { passphrase, a, backup } = await setup()
    await a.store.patients.save({ firstName: 'Nuova', lastName: 'Prova', studioIds: [] })
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 800, quota: 1000 }) } })
    await expect(a.store.backup.importAll(backup, { passphrase })).rejects.toBeInstanceOf(InsufficientSpaceError)
    expect(await names(a.store)).toEqual(['Lia', 'Nuova'])
    expect(await a.store.backup.snapshots()).toEqual([])
  })

  it('errore di scrittura a metà istantanea: tutto o niente', async () => {
    const { passphrase, a, backup } = await setup()
    await a.store.patients.save({ firstName: 'Nuova', lastName: 'Prova', studioIds: [] })
    const db = a.store.db
    const orig = db.recoveryRows.bulkAdd.bind(db.recoveryRows)
    let calls = 0
    vi.spyOn(db.recoveryRows, 'bulkAdd').mockImplementation(((rows: never) => {
      if (++calls === 3) throw Object.assign(new Error('pieno'), { name: 'QuotaExceededError' })
      return orig(rows)
    }) as never)
    await expect(a.store.backup.importAll(backup, { passphrase })).rejects.toBeInstanceOf(InsufficientSpaceError)
    vi.restoreAllMocks()
    expect(await names(a.store)).toEqual(['Lia', 'Nuova'])
    expect(await a.store.backup.snapshots()).toEqual([])
    expect(await db.recoveryRows.count()).toBe(0)
  })

  it('conservazione: al massimo due istantanee, scadono dopo 30 giorni, "cancella tutto" le toglie', async () => {
    const { passphrase, a, backup } = await setup()
    for (let i = 0; i < 3; i++) await a.store.backup.importAll(backup, { passphrase })
    expect(await a.store.backup.snapshots()).toHaveLength(2)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.now() + (SNAPSHOT_DAYS + 1) * 86_400_000))
    expect(await a.store.backup.snapshots()).toEqual([])
    expect(await a.store.db.recoveryRows.count()).toBe(0)
    vi.useRealTimers()
    await a.store.backup.importAll(backup, { passphrase })
    await a.store.backup.wipe()
    expect(await a.store.db.recoveryRows.count()).toBe(0)
  })

  it('le istantanee non finiscono nei backup né nel cloud', async () => {
    const { cloud, passphrase, a, backup } = await setup()
    await a.store.backup.importAll(backup, { passphrase })
    await a.engine.resolveRestore(cloud.remote(), 'backup')
    expect([...cloud.records.values()].some((r) => r.tbl.startsWith('recovery'))).toBe(false)
    const file = await a.store.backup.exportAll()
    const { decryptJson, aad } = await import('../data/crypto/crypto')
    const tables = await decryptJson<Record<string, unknown>>(a.store.vault.key(), file.data, aad('backup', file.exportedAt))
    expect(Object.keys(tables).some((t) => t.startsWith('recovery'))).toBe(false)
  })
})

describe('P4: istantanee e cancellazione di un paziente', () => {
  it('un paziente cancellato dopo l’istantanea non torna con l’annullamento (GDPR)', async () => {
    const { passphrase, a, backup } = await setup()
    await tick()
    const q = await a.store.patients.save({ firstName: 'Da cancellare', lastName: 'Prova', studioIds: [] })
    await a.store.visits.save({ patientId: q.id, date: '2026-12-19', studioId: 's', treatmentTypeId: 't', notes: 'nota' } as never)
    await a.store.backup.importAll(backup, { passphrase }) // istantanea con il paziente
    const [snap] = await a.store.backup.snapshots()
    // Il paziente non è nel backup; l'utente lo cancella comunque (es. richiesta dell'interessato)
    // dopo aver rimesso la copia: qui lo si cancella sullo stato attuale, che non lo ha più.
    await a.store.patients.remove(q.id)
    await a.store.backup.undoRestore(snap.id)
    await a.store.vault.unlock(passphrase)
    expect(await names(a.store)).toEqual(['Lia'])
    expect(await a.store.visits.byPatient(q.id)).toEqual([])
  })
})
