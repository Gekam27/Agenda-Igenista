// @vitest-environment node
/** Operazioni remote già in corso durante ripristino / scollega / riscarica (revisione indipendente della PR 39). Dati inventati. */
import { describe, expect, it } from 'vitest'
import { createDexieStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type SyncRemote } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function device(cloud: FakeCloud, passphrase: string, uid = 'user-1') {
  const store = createDexieStore({ dbName: `rv39-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote(uid))
  await store.vault.unlock(passphrase)
  return { store, engine }
}
const live = (cloud: FakeCloud, tbl: string) => [...cloud.records.values()].filter((r) => r.tbl === tbl && !r.deleted)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const studio = (name: string): any => ({ name, color: '#336699', weekdays: [1] })

describe('PR39 review: scritture remote di un giro vecchio', () => {
  it('B1: un giro partito prima del ripristino invia lapidi per i record assenti dal backup (poi "cloud" li ha persi)', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
    await a.link(cloud.remote())
    const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
    await sleep(5)
    const s = await store.studios.save(studio('Studio Nord'))
    await a.sync(cloud.remote())
    expect(live(cloud, 'studios')).toHaveLength(1)

    // Modifiche locali in coda: un paziente (tabella "patients") e lo studio ("studios", gruppo dopo).
    await sleep(5)
    await store.patients.save({ ...p, notes: 'x' } as never)
    await store.studios.save({ ...s, name: 'Studio Nord 2' })
    const r: SyncRemote = cloud.remote()
    const push = r.push
    let once = true
    r.push = async (recs) => {
      await push(recs)
      if (once) {
        once = false
        // Mentre il giro è in volo l'utente ripristina il backup (che non ha lo studio).
        await store.backup.importAll(backup, { passphrase })
      }
    }
    const err = await a.sync(r).catch((e) => e)
    expect(err?.name).toBe('SyncAbortedError')
    // L'utente sceglie "riscarica dal cloud": lo studio che era nel cloud deve tornare.
    await a.resolveRestore(cloud.remote(), 'cloud').catch(() => undefined)
    expect(live(cloud, 'studios')).toHaveLength(1)
    expect(await store.studios.get(s.id)).toBeTruthy()
  })

  it('B2: putVault di un giro vecchio carica la cassaforte di un altro backup (altra agenda) nel cloud', async () => {
    const one = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(one.store, { allowTestKdf: true })
    await one.store.patients.save({ firstName: 'Ugo', lastName: 'Prova', studioIds: [] })
    await a.link(cloud.remote())
    const b = await device(cloud, one.passphrase)
    await b.engine.sync(cloud.remote())

    const other = await freshStore()
    await other.store.patients.save({ firstName: 'Altro', lastName: 'Archivio', studioIds: [] })
    const otherBackup = JSON.parse(JSON.stringify(await other.store.backup.exportAll()))

    await sleep(5)
    await one.store.vault.changePassphrase(one.passphrase, 'frase nuova uno') // cassaforte in coda
    const r: SyncRemote = cloud.remote()
    const getVault = r.getVault
    r.getVault = async () => {
      const v = await getVault()
      await one.store.backup.importAll(otherBackup, { passphrase: other.passphrase })
      return v
    }
    const before = cloud.vault?.record.dekByPassphrase
    const e0 = await a.sync(r).catch((e) => e)
    console.log('B2 sync:', e0?.message ?? e0, 'vault changed:', before !== cloud.vault?.record.dekByPassphrase, 'otherVault:', cloud.vault?.record.dekByPassphrase === otherBackup.vault.dekByPassphrase)
    // Il cloud deve avere ancora la cassaforte dell'agenda dell'account: B continua a sincronizzare.
    const err = await b.engine.sync(cloud.remote()).catch((e) => e)
    expect(err).not.toBeInstanceOf(Error)
  })

  it('B3: doppio tocco "backup" poi "cloud": resolveRestore("backup") scrive meta vecchio e lapidi per tutto il cloud', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    for (let i = 0; i < 3; i++) await store.patients.save({ firstName: `P${i}`, lastName: 'Prova', studioIds: [] })
    await a.link(cloud.remote())
    const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
    await sleep(5)
    await store.backup.importAll(backup, { passphrase })

    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const rC: SyncRemote = cloud.remote()
    const pullC = rC.pull
    rC.pull = async (after, limit) => {
      await gate
      return pullC(after, limit)
    }
    const rB: SyncRemote = cloud.remote()
    const pullB = rB.pull
    let once = true
    let pC: Promise<unknown> = Promise.resolve()
    rB.pull = async (after, limit) => {
      if (once) {
        once = false
        pC = a.resolveRestore(rC, 'cloud').catch((e) => e)
        while ((await a.getMeta())?.restorePending) await sleep(1)
      }
      return pullB(after, limit)
    }
    let settled = false
    const pB = a.resolveRestore(rB, 'backup').catch((e) => e).finally(() => (settled = true))
    while (!settled && (await store.db.outbox.count()) === 0) await sleep(1)
    release()
    await Promise.all([pB, pC])
    await a.sync(cloud.remote()).catch(() => undefined)
    expect(live(cloud, 'patients')).toHaveLength(3)
  })

  it('B4: "Scollega" durante la scansione di resolveRestore("backup") viene annullato (collegamento risorto)', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    await store.patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [] })
    await a.link(cloud.remote())
    const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
    await sleep(5)
    await store.backup.importAll(backup, { passphrase })
    const r: SyncRemote = cloud.remote()
    const pull = r.pull
    let once = true
    r.pull = async (after, limit) => {
      if (once) {
        once = false
        await a.unlink()
      }
      return pull(after, limit)
    }
    await a.resolveRestore(r, 'backup').catch(() => undefined)
    expect(await a.getMeta()).toBeUndefined()
  })

  it('N1: resolveRestore con un giro vecchio ancora in volo restituisce SyncAbortedError (condivide `running`)', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    await store.patients.save({ firstName: 'Eva', lastName: 'Prova', studioIds: [] })
    await a.link(cloud.remote())
    const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const r: SyncRemote = cloud.remote()
    const getVault = r.getVault
    r.getVault = async () => {
      await gate
      return getVault()
    }
    const old = a.sync(r).catch((e) => e)
    await sleep(5)
    await store.backup.importAll(backup, { passphrase })
    const res = a.resolveRestore(cloud.remote(), 'backup').catch((e) => e)
    await sleep(5)
    release()
    await old
    const out = await res
    expect(out).not.toBeInstanceOf(Error)
  })

  it('B5: un giro partito prima del ripristino sovrascrive nel cloud il file di un documento con quello (vecchio) del backup', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    const file = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'application/pdf' })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = await store.docs.save({ title: 'Contratto', category: 'altro', date: '2026-12-01', file: file(1, 1, 1), fileName: 'v1.pdf' } as any)
    await a.link(cloud.remote())
    const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
    await sleep(5)
    // File sostituito (chiave nuova) e sincronizzato.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await store.docs.save({ id: d.id, title: 'Contratto', category: 'altro', date: '2026-12-01', file: file(2, 2, 2, 2), fileName: 'v2.pdf' } as any)
    await a.sync(cloud.remote())
    // Modifiche in coda: una scadenza (gruppo "deadlines", prima di "docs") e il documento.
    await sleep(5)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await store.deadlines.save({ title: 'Assicurazione', category: 'altro', due: '2027-01-10', repeat: 'nessuna' } as any)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await store.docs.save({ id: d.id, title: 'Contratto firmato', category: 'altro', date: '2026-12-01' } as any)
    const r: SyncRemote = cloud.remote()
    const push = r.push
    let once = true
    r.push = async (recs) => {
      await push(recs)
      if (once) {
        once = false
        await store.backup.importAll(backup, { passphrase })
      }
    }
    await a.sync(r).catch(() => undefined)
    await a.resolveRestore(cloud.remote(), 'cloud').catch(() => undefined)
    const res = await a.sync(cloud.remote())
    expect(res.deferred).toBe(0)
    expect((await store.docs.file(d.id))?.size).toBe(4)
  })

  it('B2b: importAll di un\'altra agenda tra sameDek e putVault: il cloud riceve la cassaforte dell\'altra agenda', async () => {
    const one = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(one.store, { allowTestKdf: true })
    await one.store.patients.save({ firstName: 'Ugo', lastName: 'Prova', studioIds: [] })
    await a.link(cloud.remote())
    const b = await device(cloud, one.passphrase)
    await b.engine.sync(cloud.remote())
    const other = await freshStore()
    const otherBackup = JSON.parse(JSON.stringify(await other.store.backup.exportAll()))
    await sleep(5)
    await one.store.vault.changePassphrase(one.passphrase, 'frase nuova uno')
    const v = one.store.vault as unknown as { record: () => Promise<unknown> }
    const rec = v.record.bind(v)
    let once = true
    v.record = async () => {
      if (once) {
        once = false
        await one.store.backup.importAll(otherBackup, { passphrase: other.passphrase })
      }
      return rec()
    }
    await a.sync(cloud.remote()).catch(() => undefined)
    const err = await b.engine.sync(cloud.remote()).catch((e) => e)
    expect(err?.message ?? 'ok').toBe('ok')
  })

  it('X1: un invio ancora in volo arriva durante la scansione di "backup": il backup resta comunque la verità', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [] })
    await a.link(cloud.remote())
    const backup = JSON.parse(JSON.stringify(await store.backup.exportAll()))
    await sleep(5)
    const x = await store.patients.save({ firstName: 'Xeno', lastName: 'DopoBackup', studioIds: [] })

    // Un giro parte e il suo invio resta "in volo" (rete lenta).
    const r: SyncRemote = cloud.remote()
    const push = r.push
    let release!: () => void
    const gate = new Promise<void>((res) => (release = res))
    r.push = async (recs) => {
      await gate
      return push(recs)
    }
    const inflight = a.sync(r).catch((e) => e)
    await sleep(20)
    // Intanto l'utente ripristina il backup (senza X) e sceglie "il backup vince".
    await store.backup.importAll(backup, { passphrase })
    const resolving = a.resolveRestore(cloud.remote(), 'backup')
    await sleep(20)
    release() // l'invio vecchio (con X) arriva adesso
    await inflight
    await resolving
    await a.sync(cloud.remote())
    expect(live(cloud, 'patients').map((r) => r.id)).not.toContain(x.id)
    expect(await store.patients.get(x.id)).toBeUndefined()
  })
})
