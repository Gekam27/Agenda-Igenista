import { describe, expect, it } from 'vitest'
import { freshStore } from '../../test/helpers'
import { randomBytes, toB64Url } from './crypto'
import { WrongSecretError } from './vault'

/** Finta passkey: nei test l'uscita PRF è solo un array di byte casuali. */
function fakePasskey() {
  return { credentialId: toB64Url(randomBytes(16)), prfSalt: toB64Url(randomBytes(32)), prfOutput: randomBytes(32), label: 'iPhone' }
}

describe('sblocco con passkey (Face ID)', () => {
  it('attiva la passkey con la frase segreta e sblocca senza frase', async () => {
    const { store, passphrase } = await freshStore()
    await store.studios.save({ name: 'Studio Face', color: '#0f766e', weekdays: [1] })
    const pk = fakePasskey()
    await expect(store.vault.addPasskey('frase sbagliata!!', pk)).rejects.toBeInstanceOf(WrongSecretError)
    await store.vault.addPasskey(passphrase, pk)
    expect((await store.vault.passkeys()).map((k) => k.label)).toEqual(['iPhone'])
    store.vault.lock()
    await store.vault.unlockWithPasskey({ credentialId: pk.credentialId, prfOutput: pk.prfOutput })
    expect((await store.studios.list())[0].name).toBe('Studio Face')
  })

  it('rifiuta un segreto PRF sbagliato e una passkey rimossa', async () => {
    const { store, passphrase } = await freshStore()
    const pk = fakePasskey()
    await store.vault.addPasskey(passphrase, pk)
    store.vault.lock()
    await expect(store.vault.unlockWithPasskey({ credentialId: pk.credentialId, prfOutput: randomBytes(32) })).rejects.toBeInstanceOf(
      WrongSecretError,
    )
    await store.vault.unlock(passphrase)
    await store.vault.removePasskey(pk.credentialId)
    store.vault.lock()
    await expect(store.vault.unlockWithPasskey({ credentialId: pk.credentialId, prfOutput: pk.prfOutput })).rejects.toThrow(
      /non è più attiva/,
    )
  })

  it("l'incarto non si sposta su un'altra credenziale", async () => {
    const { store, passphrase } = await freshStore()
    const pk = fakePasskey()
    await store.vault.addPasskey(passphrase, pk)
    const other = fakePasskey()
    await store.vault.addPasskey(passphrase, other)
    // Si scambiano gli incarti: la AAD lega ciascuno alla sua credenziale.
    const rec = await store.db.vault.get('vault')
    const [a, b] = rec!.passkeys!
    await store.db.vault.put({ ...rec!, passkeys: [{ ...a, dekByPasskey: b.dekByPasskey, prfSalt: b.prfSalt }, b] })
    store.vault.lock()
    await expect(
      store.vault.unlockWithPasskey({ credentialId: pk.credentialId, prfOutput: other.prfOutput }),
    ).rejects.toBeInstanceOf(WrongSecretError)
  })

  it('cambiare frase segreta non disattiva Face ID', async () => {
    const { store, passphrase } = await freshStore()
    const pk = fakePasskey()
    await store.vault.addPasskey(passphrase, pk)
    await store.vault.changePassphrase(passphrase, 'una frase nuova e lunga')
    store.vault.lock()
    await store.vault.unlockWithPasskey(pk)
    expect(store.vault.unlocked).toBe(true)
  })

  it('il backup non contiene le passkey e il ripristino le azzera', async () => {
    const { store, passphrase } = await freshStore()
    await store.vault.addPasskey(passphrase, fakePasskey())
    const file = await store.backup.exportAll()
    expect('passkeys' in (file.vault as object)).toBe(false)
    expect(JSON.stringify(file)).not.toContain('dekByPasskey')
    await store.backup.importAll(file, { passphrase })
    expect(await store.vault.passkeys()).toEqual([])
  })
})
