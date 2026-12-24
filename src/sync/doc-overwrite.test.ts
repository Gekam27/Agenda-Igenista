// @vitest-environment node
/** Un documento di Lavoro salvato da un modulo aperto prima che arrivasse la versione di un altro dispositivo. */
import { expect, it } from 'vitest'
import { createDexieStore, type AgendaStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

type Dev = { store: AgendaStore; engine: SyncEngine }
const text = async (b: Blob | undefined) => b && new TextDecoder().decode(await b.arrayBuffer())
const pdf = (s: string) => new Blob([s], { type: 'application/pdf' })
const META = { title: 'Polizza', category: 'assicurazione' as const, date: '2026-12-01' }

it('il file sostituito arriva come versione da rivedere su ogni dispositivo, e si può riprendere', async () => {
  const cloud = new FakeCloud()
  const { store, passphrase } = await freshStore()
  const a: Dev = { store, engine: createSyncEngine(store, { allowTestKdf: true }) }
  const seen = await a.store.docs.save({ ...META, file: pdf('uno'), fileName: '1.pdf' })
  await a.engine.link(cloud.remote())
  await a.engine.sync(cloud.remote())
  const bs = createDexieStore({ dbName: `doc-${Date.now()}`, fastKdfForTests: true })
  const b: Dev = { store: bs, engine: createSyncEngine(bs, { allowTestKdf: true }) }
  await b.engine.adoptRemoteVault(cloud.remote())
  await bs.vault.unlock(passphrase)
  const all = async () => {
    for (let i = 0; i < 3; i++) for (const d of [a, b]) await d.engine.sync(cloud.remote())
  }
  await all()
  await b.store.docs.save({ ...META, id: seen.id, file: pdf('due'), fileName: '2.pdf' })
  await all()
  // A salva dal modulo aperto prima: non ha mai visto "due".
  await a.store.docs.save({ ...META, id: seen.id, updatedAt: seen.updatedAt, file: pdf('tre'), fileName: '3.pdf' })
  await all()
  for (const d of [a, b]) {
    expect(await text(await d.store.docs.file(seen.id))).toBe('tre')
    expect(await d.store.conflicts.list()).toMatchObject([{ tbl: 'docs', hasFile: true, lost: { fileName: '2.pdf' } }])
  }
  const [c] = await b.store.conflicts.list()
  await b.store.conflicts.resolve(c.id, 'apply-lost')
  await all()
  for (const d of [a, b]) {
    expect(await text(await d.store.docs.file(seen.id))).toBe('due')
    expect((await d.store.docs.get(seen.id))!.fileName).toBe('2.pdf')
    expect(await d.store.conflicts.count()).toBe(0)
  }
})
