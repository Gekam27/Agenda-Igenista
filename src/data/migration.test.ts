/**
 * Un telefono con la v1 dello schema (prima di sync e condivisioni) deve
 * aggiornarsi alla versione attuale senza perdere niente.
 */
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { createDexieStore } from './dexieStore'
import { lockedSource } from '../notifications/sources'

const V1_SCHEMA = {
  studios: 'id',
  treatmentTypes: 'id',
  patients: 'id, *studioIds',
  appointments: 'id, date, [studioId+date], [patientId+date]',
  visits: 'id, date, [patientId+date], appointmentId',
  photos: 'id, [patientId+date]',
  settings: 'id',
  vault: 'id',
}

describe('aggiornamento del database', () => {
  it('dalla v1 alla versione attuale con dati veri dentro', async () => {
    // 1. Dati veri, cifrati, scritti dall'app.
    const { store, passphrase } = await freshStore()
    const st = await store.studios.save({ name: 'Studio Centro', color: 's1', weekdays: [1] })
    const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: 'neutral', prepare: 'Kit' })
    const p = await store.patients.save({ firstName: 'Giulia', lastName: 'Bianchi', studioIds: [st.id], allergies: 'lattice' })
    const a = await store.appointments.save({
      date: '2026-12-14', time: '09:00', durationMin: 40, studioId: st.id, patientId: p.id, treatmentTypeId: t.id, status: 'previsto',
    })
    await store.visits.save({ patientId: p.id, appointmentId: a.id, date: '2026-06-12', notes: 'tasche 4 mm' })
    const ph = await store.photos.add({
      patientId: p.id, kind: 'intraorale', date: '2026-06-12',
      image: new Blob([new Uint8Array([1, 2, 3])]), thumb: new Blob([new Uint8Array([4])]),
    })
    const raw: Record<string, unknown[]> = {}
    for (const name of Object.keys(V1_SCHEMA)) raw[name] = await store.db.table(name).toArray()
    raw.vault = raw.vault.filter((r) => (r as { id: string }).id === 'vault')

    // 2. Un database come quello di un telefono rimasto alla v1.
    const name = `migr-${Date.now()}`
    const old = new Dexie(name)
    old.version(1).stores(V1_SCHEMA)
    await old.open()
    for (const [tb, rows] of Object.entries(raw)) await old.table(tb).bulkPut(rows)
    old.close()

    // 3. L'app nuova lo apre: aggiornamento automatico.
    const next = createDexieStore({ dbName: name, fastKdfForTests: true })
    await next.vault.unlock(passphrase)
    expect(next.db.verno).toBeGreaterThanOrEqual(3)
    expect((await next.patients.get(p.id))?.allergies).toBe('lattice')
    expect((await next.visits.byPatient(p.id))[0].notes).toBe('tasche 4 mm')
    expect((await next.appointments.range('2026-12-14', '2026-12-14'))[0].patientId).toBe(p.id)
    expect(new Uint8Array(await (await next.photos.image(ph.id))!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    // Le tabelle nuove esistono e funzionano.
    expect(await next.db.outbox.count()).toBeGreaterThanOrEqual(0)
    expect(await next.db.shares.count()).toBe(0)
    await next.patients.save({ ...(await next.patients.get(p.id))!, phone: '333' })
    expect((await next.patients.get(p.id))?.phone).toBe('333')
    // Il service worker (cassaforte bloccata) legge ancora le colonne in chiaro.
    next.vault.lock()
    const day = await lockedSource(next.db).day('2026-12-14')
    expect(day?.count).toBe(1)
  })

  it('dalla v7 (PR 44) alla v8 (In poltrona, Fase 2): dati intatti, tabelle delle sedute nuove e vuote', async () => {
    const { store, passphrase } = await freshStore()
    const p = await store.patients.save({ firstName: 'Giulia', lastName: 'Bianchi', studioIds: [] })
    await store.visits.save({ patientId: p.id, date: '2026-06-12', notes: 'tasche 4 mm' })
    const V7 = Object.fromEntries(
      store.db.tables.filter((t) => t.name !== 'chairSessions' && t.name !== 'chairDrafts').map((t) => [
        t.name,
        [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', '),
      ]),
    )
    const raw: Record<string, unknown[]> = {}
    for (const name of Object.keys(V7)) raw[name] = await store.db.table(name).toArray()
    const name = `migr7-${Date.now()}`
    const old = new Dexie(name)
    old.version(7).stores(V7)
    await old.open()
    for (const [tb, rows] of Object.entries(raw)) await old.table(tb).bulkPut(rows)
    old.close()
    const next = createDexieStore({ dbName: name, fastKdfForTests: true })
    await next.vault.unlock(passphrase)
    expect(next.db.verno).toBe(9)
    expect((await next.visits.byPatient(p.id))[0].notes).toBe('tasche 4 mm')
    expect(await next.chairLocal.count()).toEqual({ sessions: 0, drafts: 0 })
    await next.chairLocal.putSession({ visitId: 'v', patientId: p.id, status: 'attiva', createdAt: 1, updatedAt: 1, data: { x: 1 } })
    expect((await next.chairLocal.getSession('v'))?.data).toEqual({ x: 1 })
  })
})
