import { describe, expect, it } from 'vitest'
import { createDexieStore } from '../data/dexieStore'
import { freshStore } from '../test/helpers'
import { createSyncEngine } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
async function secondDevice(cloud: FakeCloud, passphrase: string) {
  const store = createDexieStore({ dbName: `sync-b-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('sincronizzazione cifrata', () => {
  it('il cloud vede solo testo cifrato', async () => {
    const { store } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    await store.patients.save({ firstName: 'Giulia', lastName: 'Bianchi', studioIds: ['studio-centro'], medicalNotes: 'diabete' })
    expect(await a.link(cloud.remote(), 'x@y.it')).toBe('uploaded')
    const dump = JSON.stringify([...cloud.records.values(), cloud.vault])
    expect(dump).not.toMatch(/Giulia|Bianchi|diabete|studio-centro/)
    expect(cloud.records.size).toBe(1)
    expect(await a.pendingCount()).toBe(0)
  })

  it('un secondo telefono riceve tutto, foto comprese', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    const p = await store.patients.save({ firstName: 'Anna', lastName: 'Verdi', studioIds: [] })
    await store.photos.add({
      patientId: p.id,
      kind: 'profilo',
      date: '2026-12-14',
      image: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
      thumb: new Blob([new Uint8Array([4, 5])], { type: 'image/jpeg' }),
    })
    await a.link(cloud.remote())

    const b = await secondDevice(cloud, passphrase)
    const res = await b.engine.sync(cloud.remote())
    expect(res.pulled).toBe(2)
    expect((await b.store.patients.get(p.id))?.lastName).toBe('Verdi')
    const [photo] = await b.store.photos.byPatient(p.id)
    expect(new Uint8Array(await (await b.store.photos.thumb(photo.id))!.arrayBuffer())).toEqual(new Uint8Array([4, 5]))
  })

  it('conflitti: vince la modifica più recente; le cancellazioni si propagano', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    const appt = await store.appointments.save({
      date: '2026-12-15', time: '09:00', durationMin: 45, studioId: 's', patientId: 'p', treatmentTypeId: 't', status: 'previsto', notes: 'A',
    })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())

    // B modifica prima, A dopo: vince A, anche se B sincronizza per ultimo.
    await b.store.appointments.save({ ...appt, notes: 'da B' })
    await sleep(5)
    await store.appointments.save({ ...appt, notes: 'da A' })
    await a.sync(cloud.remote())
    await b.engine.sync(cloud.remote())
    await a.sync(cloud.remote())
    expect((await b.store.appointments.get(appt.id))?.notes).toBe('da A')
    expect((await store.appointments.get(appt.id))?.notes).toBe('da A')

    await sleep(5)
    await b.store.appointments.remove(appt.id)
    await b.engine.sync(cloud.remote())
    await a.sync(cloud.remote())
    expect(await store.appointments.get(appt.id)).toBeUndefined()
  })

  it('la nuova frase segreta arriva anche sull’altro telefono', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await sleep(5)
    await store.vault.changePassphrase(passphrase, 'una frase nuova e lunga')
    await a.sync(cloud.remote())
    await b.engine.sync(cloud.remote())
    b.store.vault.lock()
    await expect(b.store.vault.unlock(passphrase)).rejects.toThrow()
    await b.store.vault.unlock('una frase nuova e lunga')
  })

  it("non mescola un'agenda diversa già presente sull'account", async () => {
    const cloud = new FakeCloud()
    const one = await freshStore()
    await createSyncEngine(one.store, { allowTestKdf: true }).link(cloud.remote())
    const two = await freshStore()
    await two.store.patients.save({ firstName: 'X', lastName: 'Y', studioIds: [] })
    expect(await createSyncEngine(two.store, { allowTestKdf: true }).link(cloud.remote())).toBe('other-vault')
    expect(cloud.records.size).toBe(0)
  })
})

describe('passkey', () => {
  it('le passkey restano sul telefono che le ha create', async () => {
    const { store, passphrase } = await freshStore()
    const cloud = new FakeCloud()
    const a = createSyncEngine(store, { allowTestKdf: true })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    const fake = { credentialId: 'cred-b', prfSalt: 'x', dekByPasskey: 'y', label: 'iPhone', createdAt: '2026-12-14' }
    const recB = (await b.store.db.vault.get('vault'))!
    await b.store.db.vault.put({ ...recB, passkeys: [fake] } as typeof recB)
    await sleep(5)
    await store.vault.changePassphrase(passphrase, 'una frase nuova e lunga')
    await a.sync(cloud.remote())
    await b.engine.sync(cloud.remote())
    expect(JSON.stringify(cloud.vault)).not.toContain('cred-b')
    expect((await b.store.db.vault.get('vault'))?.passkeys?.[0]?.credentialId).toBe('cred-b')
  })
})
