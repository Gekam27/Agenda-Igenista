// @vitest-environment node
/** Revisione indipendente area 2 (parte b): spazio pieno, annullamento esatto. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InsufficientSpaceError } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

const img = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' })
const json = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
afterEach(() => vi.restoreAllMocks())

async function setup() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const engine = createSyncEngine(store, { allowTestKdf: true })
  const p = await store.patients.save({ firstName: 'Anna', lastName: 'Prova', studioIds: [] })
  await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(9, 9), thumb: img(8) })
  await engine.link(cloud.remote())
  return { store, passphrase, cloud, engine, p }
}
const dump = async (db: { tables: { name: string; toArray(): Promise<unknown[]> }[] }) => {
  const out: Record<string, unknown> = {}
  for (const t of db.tables) {
    if (['recovery', 'recoveryRows'].includes(t.name)) continue
    out[t.name] = (await t.toArray()).map((r) => {
      const x = { ...(r as Record<string, unknown>) }
      if (t.name === 'syncMeta') delete x.linkId
      for (const k of ['image', 'thumb']) if (ArrayBuffer.isView(x[k])) x[k] = [...(x[k] as Uint8Array)]
      return x
    })
  }
  return out
}

describe('revisione 2 (b)', () => {
  it('Q1 QuotaExceededError during the snapshot of resolveRestore("cloud") surfaces as InsufficientSpaceError (documented contract)', async () => {
    const { store, passphrase, cloud, engine } = await setup()
    const bk = json(await store.backup.exportAll())
    await store.backup.importAll(bk, { passphrase })
    vi.spyOn(store.db.recoveryRows, 'bulkAdd').mockImplementation((async () => {
      throw new DOMException('quota', 'QuotaExceededError')
    }) as never)
    const err = await engine.resolveRestore(cloud.remote(), 'cloud').catch((e) => e)
    // nothing changed (atomic) ...
    expect((await store.db.syncMeta.get('sync')) as { restorePending?: boolean }).toMatchObject({ restorePending: true })
    // ... and the error is the one the UI knows how to show
    expect(err).toBeInstanceOf(InsufficientSpaceError)
  })

  it('Q2 QuotaExceededError during undoRestore: InsufficientSpaceError, nothing changed', async () => {
    const { store, passphrase } = await setup()
    const bk = json(await store.backup.exportAll())
    await store.backup.importAll(bk, { passphrase })
    const before = await dump(store.db)
    const id = (await store.backup.snapshots())[0].id
    vi.spyOn(store.db.recoveryRows, 'bulkAdd').mockImplementation((async () => {
      throw new DOMException('quota', 'QuotaExceededError')
    }) as never)
    await expect(store.backup.undoRestore(id)).rejects.toBeInstanceOf(InsufficientSpaceError)
    expect(await dump(store.db)).toEqual(before)
  })

  it('U1 undo of a pending import returns the exact previous state (rows, outbox, graves, conflicts, settings, photo bytes)', async () => {
    const { store, passphrase, p } = await setup()
    const bk = json(await store.backup.exportAll())
    await sleep(5)
    await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-15', image: img(1, 2, 3), thumb: img(4) })
    await store.patients.save({ ...(await store.patients.get(p.id))!, firstName: 'Annina' })
    const before = await dump(store.db)
    await sleep(5)
    await store.backup.importAll(bk, { passphrase })
    const id = (await store.backup.snapshots()).find((s) => s.reason === 'import')!.id
    await store.backup.undoRestore(id)
    expect(await dump(store.db)).toEqual(before)
  })
})
