import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { createDexieStore } from './dexieStore'

async function base() {
  const ctx = await freshStore()
  const { store } = ctx
  const s1 = await store.studios.save({ name: 'Studio 1', color: '#0f766e', weekdays: [1, 3] })
  const s2 = await store.studios.save({ name: 'Studio 2', color: '#ea7a2e', weekdays: [2] })
  const igiene = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: '#166534', prepare: '' })
  const p = await store.patients.save({
    firstName: 'Marco',
    lastName: 'Rossi',
    birthDate: '1979-03-04',
    studioIds: [s1.id],
    allergies: 'lattice',
  })
  return { ...ctx, s1, s2, igiene, p }
}

describe('dexieStore', () => {
  it('salva i dati sensibili solo cifrati', async () => {
    const { store, p } = await base()
    await store.appointments.save({
      date: '2026-12-14', time: '09:00', durationMin: 45, studioId: 'x', patientId: p.id,
      treatmentTypeId: 'y', status: 'previsto', notes: 'portare sonda',
    })
    await store.visits.save({ patientId: p.id, date: '2026-06-12', notes: 'tasche 5 mm zona 36' })
    const dump = JSON.stringify({
      patients: await store.db.patients.toArray(),
      appointments: await store.db.appointments.toArray(),
      visits: await store.db.visits.toArray(),
      studios: await store.db.studios.toArray(),
    })
    for (const secret of ['Marco', 'Rossi', 'lattice', '1979', 'portare sonda', 'tasche', 'Studio 1']) {
      expect(dump).not.toContain(secret)
    }
    // Restano in chiaro solo le colonne che servono agli indici e alle notifiche.
    const row = (await store.db.appointments.toArray())[0]
    expect(row).toMatchObject({ date: '2026-12-14', time: '09:00', status: 'previsto' })
    expect(row.payload).toMatch(/^v1\./)
  })

  it('aggiorna mantenendo createdAt e legge per studio e per data', async () => {
    const { store, s1, s2, igiene, p } = await base()
    const mk = (date: string, time: string, studioId: string) =>
      store.appointments.save({ date, time, durationMin: 40, studioId, patientId: p.id, treatmentTypeId: igiene.id, status: 'previsto' })
    const a = await mk('2026-12-14', '10:00', s1.id)
    await mk('2026-12-14', '09:00', s1.id)
    await mk('2026-12-15', '09:00', s2.id)
    await mk('2025-01-10', '09:00', s1.id)
    expect((await store.appointments.range('2026-12-14', '2026-12-14')).map((x) => x.time)).toEqual(['09:00', '10:00'])
    expect(await store.appointments.range('2026-12-01', '2026-12-31', { studioId: s2.id })).toHaveLength(1)
    expect((await store.appointments.byPatient(p.id)).map((x) => x.date)).toEqual([
      '2025-01-10', '2026-12-14', '2026-12-14', '2026-12-15',
    ])
    const updated = await store.appointments.save({ ...a, time: '11:00' })
    expect(updated.createdAt).toBe(a.createdAt)
    await store.appointments.setStatus(a.id, 'fatto')
    expect((await store.appointments.get(a.id))?.status).toBe('fatto')
    await store.appointments.remove(a.id)
    expect(await store.appointments.get(a.id)).toBeUndefined()
  })

  it('cerca pazienti senza accenti e per studio', async () => {
    const { store, s1, s2 } = await base()
    await store.patients.save({ firstName: 'Niccolò', lastName: 'Bianchi', studioIds: [s2.id] })
    expect((await store.patients.search('niccolo')).map((p) => p.lastName)).toEqual(['Bianchi'])
    expect(await store.patients.search('rossi marco')).toHaveLength(1)
    expect(await store.patients.list({ studioId: s1.id })).toHaveLength(1)
    expect(await store.patients.search('1979')).toHaveLength(1)
  })

  it('ultima visita prima di una data e storico dal più recente', async () => {
    const { store, p } = await base()
    for (const d of ['2024-05-01', '2026-06-12', '2026-01-10', '2026-12-14']) {
      await store.visits.save({ patientId: p.id, date: d, notes: d })
    }
    expect((await store.visits.byPatient(p.id)).map((v) => v.date)).toEqual(['2026-12-14', '2026-06-12', '2026-01-10', '2024-05-01'])
    expect((await store.visits.lastBefore(p.id, '2026-12-14'))?.date).toBe('2026-06-12')
  })

  it('cifra le foto con una chiave per file e le rilegge', async () => {
    const { store, p } = await base()
    const image = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'image/jpeg' })
    const thumb = new Blob([new Uint8Array([9, 9])], { type: 'image/jpeg' })
    const ph = await store.photos.add({ patientId: p.id, kind: 'intraorale', date: '2026-06-12', image, thumb, caption: 'zona 36' })
    const row = (await store.db.photos.toArray())[0]
    expect(JSON.stringify(row.payload)).not.toContain('zona 36')
    expect(row.image.length).toBeGreaterThan(5) // IV + tag
    const back = await store.photos.image(ph.id)
    expect(new Uint8Array(await back!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4, 5]))
    expect((await store.photos.byPatient(p.id))[0]).toMatchObject({ kind: 'intraorale', caption: 'zona 36' })
    await store.photos.update({ ...ph, caption: 'zona 37' })
    expect((await store.photos.get(ph.id))?.caption).toBe('zona 37')
    expect(new Uint8Array(await (await store.photos.thumb(ph.id))!.arrayBuffer())).toEqual(new Uint8Array([9, 9]))
  })

  it('backup cifrato: esporta e ripristina su un altro dispositivo con frase o chiave di recupero', async () => {
    const { store, p, passphrase, recoveryKey } = await base()
    await store.photos.add({
      patientId: p.id, kind: 'profilo', date: '2026-01-01',
      image: new Blob([new Uint8Array([7, 7, 7])], { type: 'image/jpeg' }), thumb: new Blob([new Uint8Array([7])]),
    })
    const file = await store.backup.exportAll()
    const text = JSON.stringify(file)
    expect(text).not.toContain('Rossi')
    expect(text).not.toContain('Studio 1')
    expect((await store.settings.get()).lastBackupAt).toBe(file.exportedAt)

    const other = createDexieStore({ dbName: `restore-${Date.now()}`, fastKdfForTests: true })
    await expect(other.backup.importAll(file, { passphrase: 'sbagliata sbagliata' })).rejects.toThrow()
    await other.backup.importAll(JSON.parse(text), { passphrase })
    expect((await other.patients.list())[0].lastName).toBe('Rossi')
    const photo = (await other.photos.byPatient(p.id))[0]
    expect(new Uint8Array(await (await other.photos.image(photo.id))!.arrayBuffer())).toEqual(new Uint8Array([7, 7, 7]))

    const third = createDexieStore({ dbName: `restore2-${Date.now()}`, fastKdfForTests: true })
    await third.backup.importAll(JSON.parse(text), { recoveryKey, newPassphrase: 'nuova frase lunga' })
    expect(await third.studios.list()).toHaveLength(2)
    third.vault.lock()
    await third.vault.unlock('nuova frase lunga')
  })

  it('wipe cancella tutto, compresa la cassaforte', async () => {
    const { store } = await base()
    await store.backup.wipe()
    expect(await store.backup.isEmpty()).toBe(true)
    expect(await store.vault.isSetUp()).toBe(false)
  })

  it('avvisa chi ascolta dopo ogni modifica', async () => {
    const { store } = await base()
    let calls = 0
    const off = store.subscribe(() => calls++)
    await store.studios.save({ name: 'Studio 3', color: '#4f46e5', weekdays: [4] })
    off()
    await store.studios.save({ name: 'Studio 4', color: '#4f46e5', weekdays: [5] })
    expect(calls).toBe(1)
  })
})

describe('GDPR', () => {
  it('registro condivisioni e consensi cifrati; la cancellazione toglie tutto', async () => {
    const { store, p } = await base()
    await store.visits.save({ patientId: p.id, date: '2026-06-12', notes: 'x' })
    await store.shares.add({
      patientId: p.id, date: '2026-12-14', recipient: 'Dott. Bianchi', recipientRole: 'dentista',
      fields: ['visite'], photoIds: [], visitCount: 1, method: 'pdf', fileName: 'Scheda-Rossi-M-2026-12-14.pdf',
    })
    await store.consents.save({
      patientId: p.id, date: '2026-12-14', textVersion: '1', text: 'informativa', controller: 'Anna',
      signerName: 'Marco Rossi', signerRole: 'paziente',
      choices: { cura: true, foto: true, condivisione: false, promemoria: true }, signature: 'data:image/png;base64,AA',
    })
    const dump = JSON.stringify([await store.db.shares.toArray(), await store.db.consents.toArray()])
    for (const s of ['Bianchi', 'Rossi', 'informativa']) expect(dump).not.toContain(s)
    expect((await store.shares.byPatient(p.id))[0].recipient).toBe('Dott. Bianchi')
    expect((await store.consents.byPatient(p.id))[0].choices.condivisione).toBe(false)
    // Finiscono anche nel backup.
    const other = await freshStore()
    await other.store.backup.importAll(await store.backup.exportAll(), { passphrase: 'frase segreta di prova' })
    expect(await other.store.shares.list()).toHaveLength(1)

    await store.patients.remove(p.id)
    expect(await store.patients.get(p.id)).toBeUndefined()
    expect(await store.visits.byPatient(p.id)).toHaveLength(0)
    expect(await store.shares.list()).toHaveLength(0)
    expect(await store.consents.list()).toHaveLength(0)
    // Le cancellazioni sono in coda per gli altri telefoni.
    const queued = (await store.db.outbox.toArray()).map((e) => e.tbl)
    for (const t of ['patients', 'visits', 'shares', 'consents']) expect(queued).toContain(t)
  })
})
