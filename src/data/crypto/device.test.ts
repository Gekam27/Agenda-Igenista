import { describe, expect, it } from 'vitest'
import { createDexieStore } from '../dexieStore'
import { freshStore } from '../../test/helpers'

/** Stesso database, nuova "apertura dell'app": un secondo store sullo stesso nome. */
function reopen(dbName: string) {
  return createDexieStore({ dbName, fastKdfForTests: true })
}

describe("apertura senza frase (blocco all'apertura facoltativo)", () => {
  it('di default si apre senza frase, i dati restano cifrati sul disco', async () => {
    const { store } = await freshStore()
    await store.studios.save({ name: 'Studio Segreto', color: '#0f766e', weekdays: [1] })
    expect(await store.vault.lockOnOpen()).toBe(false)
    const raw = JSON.stringify(await store.db.studios.toArray())
    expect(raw).not.toContain('Studio Segreto')
    const again = reopen(store.db.name)
    expect(await again.vault.openFromDevice()).toBe(true)
    expect((await again.studios.list())[0].name).toBe('Studio Segreto')
  })

  it('con il blocco attivo serve la frase, e la chiave non resta sul dispositivo', async () => {
    const { store, passphrase } = await freshStore()
    await store.vault.setLockOnOpen(true)
    const row = await store.db.table('vault').get('device')
    expect(row.key).toBeUndefined()
    const again = reopen(store.db.name)
    expect(await again.vault.openFromDevice()).toBe(false)
    await again.vault.unlock(passphrase)
    // Dopo lo sblocco la chiave NON viene salvata: la scelta resta.
    expect((await again.db.table('vault').get('device')).key).toBeUndefined()
    await again.vault.setLockOnOpen(false)
    expect(await reopen(store.db.name).vault.openFromDevice()).toBe(true)
  })

  it('il backup non contiene la chiave del dispositivo e il ripristino tiene la scelta', async () => {
    const { store, passphrase } = await freshStore()
    await store.vault.setLockOnOpen(true)
    const file = await store.backup.exportAll()
    expect(JSON.stringify(file)).not.toContain('requireUnlock')
    await store.backup.importAll(file, { passphrase })
    expect(await store.vault.lockOnOpen()).toBe(true)
  })

  it('frase segreta: bastano 8 caratteri', async () => {
    const { store, passphrase } = await freshStore()
    await expect(store.vault.changePassphrase(passphrase, 'corta')).rejects.toThrow(/8 caratteri/)
    await store.vault.changePassphrase(passphrase, 'otto car')
  })
})
