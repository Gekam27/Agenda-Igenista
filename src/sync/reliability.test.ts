/**
 * Test di affidabilità della sincronizzazione e del database locale.
 *
 * Ogni test riproduce in modo deterministico un ordine di eventi preciso
 * (scritture locali a metà di un'applicazione, orologi sbagliati, file mancanti,
 * versioni diverse dell'app…). Solo dati inventati, database in memoria.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { createDexieStore, SYNC_TABLES, type AgendaStore } from '../data/dexieStore'
import { aad, decryptJson, encryptJson } from '../data/crypto/crypto'
import { freshStore } from '../test/helpers'
import { createSyncEngine, type RemoteRecord, type SyncRemote } from './engine'
import { FakeCloud } from './fakeRemote'

let n = 0
async function secondDevice(cloud: FakeCloud, passphrase: string) {
  const store = createDexieStore({ dbName: `rel-b-${Date.now()}-${n++}`, fastKdfForTests: true })
  const engine = createSyncEngine(store, { allowTestKdf: true })
  await engine.adoptRemoteVault(cloud.remote())
  await store.vault.unlock(passphrase)
  return { store, engine }
}

async function twoDevices() {
  const { store, passphrase } = await freshStore()
  const cloud = new FakeCloud()
  const a = createSyncEngine(store, { allowTestKdf: true })
  return { store, passphrase, cloud, a }
}

const APPT = {
  date: '2026-12-15',
  time: '09:00',
  durationMin: 45,
  studioId: 's',
  patientId: 'p',
  treatmentTypeId: 't',
  status: 'previsto' as const,
  notes: 'base',
}

const img = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' })
const bytes = async (b: Blob | undefined) => new Uint8Array(await b!.arrayBuffer())

/** Imposta l'orologio di "questo dispositivo" (solo Date: IndexedDB finto continua a funzionare). */
function clock(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('applicazione dei record scaricati e scritture locali concorrenti', () => {
  it('una modifica locale fatta mentre si applica un record del cloud non viene sovrascritta né tolta dalla coda', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    const appt = await store.appointments.save({ ...APPT })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())

    // A modifica e invia.
    await new Promise((r) => setTimeout(r, 5))
    await store.appointments.save({ ...appt, notes: 'da A' })
    await a.sync(cloud.remote())

    // B scarica la modifica di A; proprio mentre la applica, l'utente su B scrive una nota più recente.
    await new Promise((r) => setTimeout(r, 5))
    const remote = cloud.remote()
    let armed = false
    const pull = remote.pull
    remote.pull = async (after, limit) => {
      const recs = await pull(after, limit)
      if (recs.length) armed = true
      return recs
    }
    const db = b.store.db
    const origGet = db.outbox.get.bind(db.outbox)
    vi.spyOn(db.outbox, 'get').mockImplementation((async (key: [string, string]) => {
      const res = await origGet(key)
      if (armed && !Dexie.currentTransaction) {
        armed = false
        await new Promise((r) => setTimeout(r, 2))
        await b.store.appointments.save({ ...appt, notes: 'da B, più recente' })
      }
      return res
    }) as never)

    await b.engine.sync(remote)
    vi.restoreAllMocks()

    expect((await b.store.appointments.get(appt.id))?.notes).toBe('da B, più recente')
    // Non tolta dalla coda senza essere inviata: o è ancora in coda, o il cloud ha proprio questa versione
    // (con un conflitto rilevato, il giro invia subito anche le modifiche nate nel frattempo).
    const localAt = (await b.store.db.appointments.get(appt.id))!.updatedAt
    const queued = await b.store.db.outbox.get(['appointments', appt.id])
    const inCloud = [...cloud.records.values()].find((r) => r.tbl === 'appointments' && r.id === appt.id)
    expect(queued ? queued.at === localAt : inCloud?.updatedAt === localAt).toBe(true)
    // La modifica di A, parallela e superata, non è persa: è conservata come conflitto.
    const [c] = await b.store.conflicts.list()
    expect(c?.lost?.notes).toBe('da A')
    await b.engine.sync(cloud.remote())
    await a.sync(cloud.remote())
    expect((await store.appointments.get(appt.id))?.notes).toBe('da B, più recente')
  })
})

describe('orologi diversi tra dispositivi', () => {
  it('una modifica fatta dopo aver visto la versione di un telefono con l’orologio avanti vince comunque', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    clock('2026-12-19T12:00:00.000Z')
    const appt = await store.appointments.save({ ...APPT })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())

    // A ha l'orologio un'ora avanti.
    clock('2026-12-19T13:00:00.000Z')
    await store.appointments.save({ ...appt, notes: 'da A (orologio avanti)' })
    await a.sync(cloud.remote())

    // B (orologio giusto) vede la versione di A e la corregge.
    clock('2026-12-19T12:05:00.000Z')
    await b.engine.sync(cloud.remote())
    expect((await b.store.appointments.get(appt.id))?.notes).toBe('da A (orologio avanti)')
    await b.store.appointments.save({ ...appt, notes: 'correzione di B' })
    await b.engine.sync(cloud.remote())
    await a.sync(cloud.remote())

    expect((await b.store.appointments.get(appt.id))?.notes).toBe('correzione di B')
    expect((await store.appointments.get(appt.id))?.notes).toBe('correzione di B')
    expect(await b.engine.pendingCount()).toBe(0)
  })

  it('una cancellazione fatta dopo aver visto una versione “dal futuro” non viene rifiutata (niente resurrezioni)', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    clock('2026-12-19T12:00:00.000Z')
    const appt = await store.appointments.save({ ...APPT })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)

    clock('2026-12-19T13:00:00.000Z')
    await store.appointments.save({ ...appt, notes: 'orologio avanti' })
    await a.sync(cloud.remote())

    clock('2026-12-19T12:05:00.000Z')
    await b.engine.sync(cloud.remote())
    await b.store.appointments.remove(appt.id)
    await b.engine.sync(cloud.remote())
    await a.sync(cloud.remote())

    expect(cloud.records.get(`appointments:${appt.id}`)?.deleted).toBe(true)
    expect(await store.appointments.get(appt.id)).toBeUndefined()
    // Un telefono nuovo non vede tornare l'appuntamento cancellato.
    const c = await secondDevice(cloud, passphrase)
    await c.engine.sync(cloud.remote())
    expect(await c.store.appointments.get(appt.id)).toBeUndefined()
  })

  it('a parità di ora tutti i dispositivi convergono sulla versione tenuta dal server', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    clock('2026-12-19T12:00:00.000Z')
    const appt = await store.appointments.save({ ...APPT })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())

    // Stesso millisecondo su due telefoni.
    clock('2026-12-19T12:10:00.000Z')
    await store.appointments.save({ ...appt, notes: 'X da A' })
    await b.store.appointments.save({ ...appt, notes: 'Y da B' })
    await a.sync(cloud.remote())
    await b.engine.sync(cloud.remote())
    await a.sync(cloud.remote())

    const onA = (await store.appointments.get(appt.id))?.notes
    const onB = (await b.store.appointments.get(appt.id))?.notes
    expect(onA).toBe(onB)
  })
})

describe('stato della sincronizzazione e cambi di account', () => {
  it('se l’app si blocca a metà giro i record non vengono scambiati per illeggibili', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    for (let i = 0; i < 3; i++) await store.appointments.save({ ...APPT, notes: `n${i}` })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    const remote = cloud.remote()
    const pull = remote.pull
    remote.pull = async (after, limit) => {
      const recs = await pull(after, limit)
      b.store.vault.lock()
      return recs
    }
    await expect(b.engine.sync(remote)).rejects.toThrow()
    expect((await b.engine.getMeta())?.deferred ?? []).toHaveLength(0)
    expect((await b.engine.getMeta())?.cursor).toBe(0)
    await b.store.vault.unlock(passphrase)
    await b.engine.sync(cloud.remote())
    expect(await b.store.appointments.range('2026-12-15', '2026-12-15')).toHaveLength(3)
  })

  it('scollegare durante una sincronizzazione non lascia uno stato a metà (cursore di un altro account)', async () => {
    const { store, cloud, a } = await twoDevices()
    await store.appointments.save({ ...APPT })
    await a.link(cloud.remote())
    await store.appointments.save({ ...APPT, notes: 'altra' })

    const remote = cloud.remote()
    const pull = remote.pull
    remote.pull = async (after, limit) => {
      const recs = await pull(after, limit)
      await a.unlink()
      return recs
    }
    await expect(a.sync(remote)).rejects.toThrow()
    expect(await a.getMeta()).toBeUndefined()
  })
})

describe('foto e documenti', () => {
  it('un documento a cui è stato sostituito il file arriva con il file nuovo, leggibile', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    const doc = await store.docs.save({ title: 'Assicurazione', category: 'assicurazione', date: '2026-01-01', file: img(1, 1, 1), fileName: 'a.pdf' })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())
    expect(await bytes(await b.store.docs.file(doc.id))).toEqual(new Uint8Array([1, 1, 1]))

    await new Promise((r) => setTimeout(r, 5))
    await store.docs.save({ id: doc.id, title: 'Assicurazione 2027', category: 'assicurazione', date: '2027-01-01', file: img(2, 2, 2, 2), fileName: 'b.pdf' })
    await a.sync(cloud.remote())
    await b.engine.sync(cloud.remote())

    expect((await b.store.docs.get(doc.id))?.title).toBe('Assicurazione 2027')
    expect(await bytes(await b.store.docs.file(doc.id))).toEqual(new Uint8Array([2, 2, 2, 2]))
  })

  it('la modifica della didascalia di una foto arriva sull’altro telefono (file locali riusati)', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    const p = await store.patients.save({ firstName: 'Gaia', lastName: 'Prova', studioIds: [] })
    const photo = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(7, 7), thumb: img(3) })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())
    await new Promise((r) => setTimeout(r, 5))
    await store.photos.update({ ...photo, caption: 'arcata superiore' })
    await a.sync(cloud.remote())
    const res = await b.engine.sync(cloud.remote())
    expect(res.deferred).toBe(0)
    expect((await b.store.photos.get(photo.id))?.caption).toBe('arcata superiore')
    expect(await bytes(await b.store.photos.image(photo.id))).toEqual(new Uint8Array([7, 7]))
  })

  it('la modifica dei dati di un documento senza cambiare il file arriva sull’altro telefono (file locale riusato)', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    const doc = await store.docs.save({ title: 'Polizza', category: 'assicurazione', date: '2026-01-01', expires: '2026-12-31', file: img(4, 4, 4), fileName: 'p.pdf' })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())
    await new Promise((r) => setTimeout(r, 5))
    // Solo titolo e scadenza: nessun file nuovo.
    await store.docs.save({ id: doc.id, title: 'Polizza RC rinnovata', category: 'assicurazione', date: '2026-01-01', expires: '2027-12-31' })
    await a.sync(cloud.remote())
    const res = await b.engine.sync(cloud.remote())
    expect(res.deferred).toBe(0)
    const got = await b.store.docs.get(doc.id)
    expect(got?.title).toBe('Polizza RC rinnovata')
    expect(got?.expires).toBe('2027-12-31')
    expect(got?.fileName).toBe('p.pdf')
    expect(await bytes(await b.store.docs.file(doc.id))).toEqual(new Uint8Array([4, 4, 4]))
  })

  it('una foto cancellata qui ma modificata dopo su un altro telefono non perde i file nel cloud', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    const p = await store.patients.save({ firstName: 'Anna', lastName: 'Prova', studioIds: [] })
    const photo = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(9, 9), thumb: img(8) })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    await b.engine.sync(cloud.remote())

    // A cancella (offline); dopo, B cambia la didascalia e sincronizza per primo.
    await store.photos.remove(photo.id)
    await new Promise((r) => setTimeout(r, 5))
    await b.store.photos.update({ ...photo, caption: 'da tenere' })
    await b.engine.sync(cloud.remote())

    // A sincronizza: la sua cancellazione è più vecchia e perde.
    await a.sync(cloud.remote())
    expect((await store.photos.get(photo.id))?.caption).toBe('da tenere')
    expect(await bytes(await store.photos.image(photo.id))).toEqual(new Uint8Array([9, 9]))
    const c = await secondDevice(cloud, passphrase)
    await c.engine.sync(cloud.remote())
    expect(await bytes(await c.store.photos.thumb(photo.id))).toEqual(new Uint8Array([8]))
  })

  it('un file che manca nel cloud non blocca il resto: il record resta in attesa e arriva quando il file c’è', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    const p = await store.patients.save({ firstName: 'Bea', lastName: 'Prova', studioIds: [] })
    const photo = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: img(5), thumb: img(6) })
    await a.link(cloud.remote())
    const saved = new Map(cloud.blobs)
    cloud.blobs.clear()
    await store.appointments.save({ ...APPT, patientId: p.id })
    await a.sync(cloud.remote())

    const b = await secondDevice(cloud, passphrase)
    const res = await b.engine.sync(cloud.remote())
    expect(res.deferred).toBe(1)
    expect((await b.store.patients.get(p.id))?.firstName).toBe('Bea')
    expect(await b.store.appointments.byPatient(p.id)).toHaveLength(1)
    expect(await b.store.photos.get(photo.id)).toBeUndefined()

    for (const [k, v] of saved) cloud.blobs.set(k, v)
    const res2 = await b.engine.sync(cloud.remote())
    expect(res2.deferred).toBe(0)
    expect(await bytes(await b.store.photos.image(photo.id))).toEqual(new Uint8Array([5]))
  })
})

describe('record non validi o di versioni più nuove', () => {
  it('un record illeggibile non blocca per sempre la sincronizzazione e non viene ignorato in silenzio', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    const p = await store.patients.save({ firstName: 'Carla', lastName: 'Prova', studioIds: [] })
    await a.link(cloud.remote())
    // Un record corrotto (payload non decifrabile) arriva prima di uno valido.
    const bad: Omit<RemoteRecord, 'rev'> = { tbl: 'patients', id: 'aaaaaaaa-0000-4000-8000-000000000000', updatedAt: new Date().toISOString(), deleted: false, payload: 'v1.AAAA' }
    await cloud.remote().push([bad])
    await store.patients.save({ ...p, phone: '3330000000' })
    await a.sync(cloud.remote())

    const b = await secondDevice(cloud, passphrase)
    const res = await b.engine.sync(cloud.remote())
    expect((await b.store.patients.get(p.id))?.phone).toBe('3330000000')
    expect(res.deferred).toBe(1)
    expect((await b.engine.getMeta())?.deferred?.map((d) => d.id)).toEqual([bad.id])
  })

  it('i record di una tabella che questa versione non conosce vengono recuperati dopo l’aggiornamento', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    const i = SYNC_TABLES.indexOf('ecm')
    // B è una versione vecchia che non conosce ancora la tabella 'ecm'.
    SYNC_TABLES.splice(i, 1)
    try {
      await store.ecm.save({ title: 'Corso parodontologia', date: '2026-05-10', credits: 12 } as never)
      await store.patients.save({ firstName: 'Dora', lastName: 'Prova', studioIds: [] })
      SYNC_TABLES.splice(i, 0, 'ecm')
      await a.sync(cloud.remote())
      SYNC_TABLES.splice(i, 1)
      await b.engine.sync(cloud.remote())
    } finally {
      if (!SYNC_TABLES.includes('ecm')) SYNC_TABLES.splice(i, 0, 'ecm')
    }
    // B si aggiorna: ora conosce 'ecm'.
    await b.engine.sync(cloud.remote())
    expect((await b.store.ecm.list()).map((e) => e.title)).toEqual(['Corso parodontologia'])
  })
})

describe('backup e ripristino', () => {
  async function decryptBackup(store: AgendaStore, file: Awaited<ReturnType<AgendaStore['backup']['exportAll']>>) {
    return decryptJson<Record<string, { id: string; patientId?: string }[]>>(store.vault.key(), file.data, aad('backup', file.exportedAt))
  }

  it('il backup è una fotografia coerente anche se i dati cambiano durante l’esportazione', async () => {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'Elsa', lastName: 'Prova', studioIds: [] })
    await store.appointments.save({ ...APPT, patientId: p.id })
    let removal: Promise<void> | undefined
    const patients = store.db.table('patients')
    const orig = patients.toArray.bind(patients)
    vi.spyOn(patients, 'toArray').mockImplementation((async () => {
      const rows = await orig()
      if (!removal) {
        // Mentre il backup legge, il paziente viene cancellato (con i suoi appuntamenti).
        removal = Dexie.ignoreTransaction(() => store.patients.remove(p.id))
        if (!Dexie.currentTransaction) await removal
      }
      return rows
    }) as never)
    const file = await store.backup.exportAll()
    vi.restoreAllMocks()
    await removal
    const data = await decryptBackup(store, file)
    const hasPatient = data.patients.some((r) => r.id === p.id)
    const appts = data.appointments.filter((r) => r.patientId === p.id)
    expect(hasPatient ? appts.length : 0).toBe(appts.length)
    expect(hasPatient).toBe(appts.length === 1)
  })

  it('un backup di una versione più nuova con tabelle sconosciute viene rifiutato senza toccare i dati', async () => {
    const { store, passphrase } = await freshStore()
    await store.patients.save({ firstName: 'Fede', lastName: 'Prova', studioIds: [] })
    const file = await store.backup.exportAll()
    const data = await decryptBackup(store, file)
    const newer = { ...file, data: await encryptJson(store.vault.key(), { ...data, tabellaFutura: [{ id: 'x' }] }, aad('backup', file.exportedAt)) }

    const other = await freshStore()
    await other.store.patients.save({ firstName: 'Locale', lastName: 'Esistente', studioIds: [] })
    await expect(other.store.backup.importAll(newer, { passphrase })).rejects.toThrow(/versione più recente/)
    expect((await other.store.patients.list()).map((x) => x.firstName)).toEqual(['Locale'])
  })
})

describe('più schede sullo stesso telefono', () => {
  it('due schede che sincronizzano insieme convergono senza errori né doppioni in coda', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    const name = store.db.name
    for (let i = 0; i < 30; i++) await store.appointments.save({ ...APPT, notes: `n${i}` })
    await a.link(cloud.remote())
    const b = await secondDevice(cloud, passphrase)
    for (let i = 0; i < 20; i++) await b.store.appointments.save({ ...APPT, notes: `b${i}` })
    // Seconda scheda di A: stesso database.
    const tab2 = createDexieStore({ dbName: name, fastKdfForTests: true })
    await tab2.vault.unlock(passphrase)
    const a2 = createSyncEngine(tab2, { allowTestKdf: true })
    await b.engine.sync(cloud.remote())
    await Promise.all([a.sync(cloud.remote()), a2.sync(cloud.remote()), store.appointments.save({ ...APPT, notes: 'durante' })])
    await a.sync(cloud.remote())
    await b.engine.sync(cloud.remote())
    const all = await store.appointments.range('2026-12-15', '2026-12-15')
    expect(all).toHaveLength(51)
    expect((await b.store.appointments.range('2026-12-15', '2026-12-15')).length).toBe(51)
    expect(await a.pendingCount()).toBe(0)
  })
})

describe('molti record in più blocchi', () => {
  it('più di un blocco di invio e di download: nessun record perso o doppio', async () => {
    const { store, passphrase, cloud, a } = await twoDevices()
    await store.db.transaction('rw', store.db.appointments, store.db.outbox, async () => {})
    for (let i = 0; i < 620; i++) await store.appointments.save({ ...APPT, time: `${String(8 + (i % 10)).padStart(2, '0')}:00`, notes: `n${i}` })
    await a.link(cloud.remote())
    expect(cloud.records.size).toBe(620)
    const b = await secondDevice(cloud, passphrase)
    const remote: SyncRemote = cloud.remote()
    let fail = 1
    const pull = remote.pull
    // La prima pagina va, la seconda cade per un errore di rete: poi si riprova.
    let calls = 0
    remote.pull = async (after, limit) => {
      if (++calls === 2 && fail-- > 0) throw new Error('fetch failed')
      return pull(after, limit)
    }
    await expect(b.engine.sync(remote)).rejects.toThrow(/fetch/)
    const res = await b.engine.sync(remote)
    expect(res.pulled).toBe(120)
    expect(await b.store.appointments.range('2026-12-15', '2026-12-15')).toHaveLength(620)
  }, 60_000)
})
