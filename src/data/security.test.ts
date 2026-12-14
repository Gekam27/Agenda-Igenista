/**
 * Test chiesti dalla revisione di sicurezza (PR 1).
 */
import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { type VaultRecord, TooManyAttemptsError, WrongSecretError, validateKdf, waitAfterFailures } from './crypto/vault'
import { createDexieStore } from './dexieStore'
import { DEFAULT_KDF } from './crypto/crypto'

const NAMES = ['Giulia', 'Bianchi', 'Studio Centro', 'penicillina', 'RSSMRC79C04H501X']

describe('sicurezza', () => {
  it('nessun nome o dato clinico in chiaro in nessuna tabella', async () => {
    const { store } = await freshStore()
    const st = await store.studios.save({ name: 'Studio Centro', color: 's1', weekdays: [1] })
    const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: 'neutral', prepare: 'Kit' })
    const p = await store.patients.save({
      firstName: 'Giulia', lastName: 'Bianchi', taxCode: 'RSSMRC79C04H501X', allergies: 'penicillina', studioIds: [st.id],
    })
    const a = await store.appointments.save({
      date: '2026-12-14', time: '09:00', durationMin: 40, studioId: st.id, patientId: p.id, treatmentTypeId: t.id,
      status: 'previsto', notes: 'Giulia preferisce mattina',
    })
    await store.visits.save({ patientId: p.id, appointmentId: a.id, date: '2026-12-14', notes: 'Bianchi ok' })
    await store.photos.add({
      patientId: p.id, kind: 'profilo', date: '2026-12-14', caption: 'Giulia',
      image: new Blob([new TextEncoder().encode('Giulia Bianchi')]), thumb: new Blob([new TextEncoder().encode('Giulia')]),
    })
    const dec = new TextDecoder()
    for (const table of store.db.tables) {
      const rows = await table.toArray()
      const dump = JSON.stringify(rows, (_k, v) => (v instanceof Uint8Array ? dec.decode(v) : v))
      for (const n of NAMES) expect(dump, `${table.name} contiene ${n}`).not.toContain(n)
    }
  })

  it('le foto salvate non contengono metadati Exif in chiaro', async () => {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'A', lastName: 'B', studioIds: [] })
    const exif = new TextEncoder().encode('\xff\xd8\xff\xe1..Exif\0\0GPS')
    await store.photos.add({ patientId: p.id, kind: 'intraorale', date: '2026-12-14', image: new Blob([exif]), thumb: new Blob([exif]) })
    const row = (await store.db.photos.toArray())[0]
    expect(new TextDecoder('latin1').decode(row.image)).not.toContain('Exif')
    expect(new TextDecoder('latin1').decode(row.thumb)).not.toContain('Exif')
  })

  it('photos.update non restituisce la chiave del file', async () => {
    const { store } = await freshStore()
    const p = await store.patients.save({ firstName: 'A', lastName: 'B', studioIds: [] })
    const ph = await store.photos.add({ patientId: p.id, kind: 'profilo', date: '2026-12-14', image: new Blob([new Uint8Array([1])]), thumb: new Blob([new Uint8Array([1])]) })
    const out = await store.photos.update({ ...ph, caption: 'x' })
    expect(out).not.toHaveProperty('fileKey')
    expect(await store.photos.get(ph.id)).not.toHaveProperty('fileKey')
  })

  it('rifiuta parametri KDF fuori dai limiti', () => {
    const salt = 'AAAAAAAAAAAAAAAAAAAAAA' // 16 byte
    expect(() => validateKdf({ ...DEFAULT_KDF, salt })).not.toThrow()
    for (const bad of [
      { memorySize: 8 * 1024 },
      { memorySize: 4 * 1024 * 1024 },
      { iterations: 0 },
      { iterations: 1000 },
      { parallelism: 16 },
      { salt: 'AAAA' },
    ]) expect(() => validateKdf({ ...DEFAULT_KDF, salt, ...bad })).toThrow()
  })

  it('un backup .agenda con KDF fuori limite viene rifiutato', async () => {
    const { store, passphrase } = await freshStore()
    const file = await store.backup.exportAll()
    const v = file.vault as VaultRecord
    file.vault = { ...v, kdf: { ...v.kdf, memorySize: 4 * 1024 * 1024 } }
    const other = createDexieStore({ dbName: `kdf-${Date.now()}`, fastKdfForTests: true })
    await expect(other.backup.importAll(file, { passphrase })).rejects.toThrow(/non validi/)
  })

  it('dopo 5 frasi sbagliate impone un’attesa crescente, che resta anche ricaricando', async () => {
    expect([4, 5, 6, 7, 9].map(waitAfterFailures)).toEqual([0, 30_000, 60_000, 300_000, 300_000])
    const { store, passphrase } = await freshStore()
    store.vault.lock()
    for (let i = 0; i < 5; i++) await expect(store.vault.unlock('sbagliata sbagliata')).rejects.toBeInstanceOf(WrongSecretError)
    await expect(store.vault.unlock(passphrase)).rejects.toBeInstanceOf(TooManyAttemptsError)
    expect(await store.vault.waitMs()).toBeGreaterThan(25_000)
    // Stesso database, nuova istanza (pagina ricaricata): l'attesa resta.
    const again = createDexieStore({ dbName: store.db.name, fastKdfForTests: true })
    await expect(again.vault.unlock(passphrase)).rejects.toBeInstanceOf(TooManyAttemptsError)
    await store.db.table('vault').put({ id: 'attempts', failures: 5, waitUntil: 0 })
    await store.vault.unlock(passphrase)
    expect((await store.db.table('vault').get('attempts')).failures).toBe(0)
  })

  it('la frase segreta deve avere almeno 8 caratteri (scelta di Mario)', async () => {
    const s = createDexieStore({ dbName: `min-${Date.now()}`, fastKdfForTests: true })
    await expect(s.vault.setUp('sette c')).rejects.toThrow(/8/)
  })
})
