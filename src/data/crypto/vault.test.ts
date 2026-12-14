import { describe, expect, it } from 'vitest'
import { freshStore } from '../../test/helpers'
import { LockedError, WrongSecretError } from './vault'

describe('vault', () => {
  it('blocca e sblocca con la frase segreta', async () => {
    const { store, passphrase } = await freshStore()
    expect(store.vault.unlocked).toBe(true)
    store.vault.lock()
    expect(store.vault.unlocked).toBe(false)
    await expect(store.studios.list()).rejects.toBeInstanceOf(LockedError)
    await expect(store.vault.unlock('sbagliata sbagliata')).rejects.toBeInstanceOf(WrongSecretError)
    await store.vault.unlock(passphrase)
    expect(store.vault.unlocked).toBe(true)
  })

  it('recupera con la chiave di recupero e imposta una nuova frase', async () => {
    const { store, recoveryKey } = await freshStore()
    await store.studios.save({ name: 'Studio 1', color: '#0f766e', weekdays: [1] })
    store.vault.lock()
    await expect(store.vault.recover('AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', 'nuova frase lunga')).rejects.toBeInstanceOf(
      WrongSecretError,
    )
    await store.vault.recover(recoveryKey, 'nuova frase lunga')
    expect((await store.studios.list())[0].name).toBe('Studio 1')
    store.vault.lock()
    await store.vault.unlock('nuova frase lunga')
    expect((await store.studios.list()).length).toBe(1)
  })

  it('cambia la frase segreta senza ricifrare i dati', async () => {
    const { store, passphrase } = await freshStore()
    await store.studios.save({ name: 'Studio 2', color: '#ea7a2e', weekdays: [2] })
    await expect(store.vault.changePassphrase('sbagliata!!', 'altra frase lunga')).rejects.toBeInstanceOf(WrongSecretError)
    await store.vault.changePassphrase(passphrase, 'altra frase lunga')
    store.vault.lock()
    await expect(store.vault.unlock(passphrase)).rejects.toBeInstanceOf(WrongSecretError)
    await store.vault.unlock('altra frase lunga')
    expect((await store.studios.list())[0].name).toBe('Studio 2')
  })

  it('rifiuta frasi troppo corte', async () => {
    const { store, passphrase } = await freshStore()
    await expect(store.vault.changePassphrase(passphrase, 'corta')).rejects.toThrow(/almeno/)
  })
})
