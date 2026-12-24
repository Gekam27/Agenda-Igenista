import { describe, expect, it, vi } from 'vitest'
import { freshStore } from '../../test/helpers'
import { createDexieStore } from '../dexieStore'
import { WrongSecretError, type VaultRecord, type VaultStorage } from './vault'
import { randomBytes, toB64Url } from './crypto'

const reopen = (dbName: string) => createDexieStore({ dbName, fastKdfForTests: true })
const passkey = () => ({ credentialId: 'cred-1', prfOutput: randomBytes(32), prfSalt: toB64Url(randomBytes(32)), label: 'iPhone' })

/**
 * Ogni cambio di segreto legge la cassaforte, deriva una chiave (lento) e salva. Nel frattempo
 * un'altra operazione, un'altra scheda o la sincronizzazione possono averla cambiata.
 */
describe('cassaforte: cambi contemporanei', () => {
  it('nuova frase in una scheda e nuova chiave di recupero in un’altra: valgono entrambe', async () => {
    const { store, passphrase } = await freshStore()
    const other = reopen(store.db.name)
    await other.vault.unlock(passphrase)
    // L'altra scheda finisce mentre la prima sta ancora derivando la chiave.
    const { recoveryKey } = await duringSave(store, async () => ({ recoveryKey: await other.vault.newRecoveryKey(passphrase) }), () =>
      store.vault.changePassphrase(passphrase, 'frase nuova uno'),
    )
    store.vault.lock()
    await expect(store.vault.unlock(passphrase)).rejects.toBeInstanceOf(WrongSecretError)
    await store.vault.unlock('frase nuova uno')
    store.vault.lock()
    await store.vault.recover(recoveryKey, 'frase nuova due')
    expect(store.vault.unlocked).toBe(true)
  })

  it('frase e chiave di recupero cambiate nello stesso istante da due schede: nessuna delle due va persa', async () => {
    const { store, passphrase } = await freshStore()
    const other = reopen(store.db.name)
    await other.vault.unlock(passphrase)
    let recoveryKey = ''
    // Chi scrive aspetta che anche l'altra scheda sia arrivata a scrivere: se la rilettura sta fuori dalla transazione, una si perde.
    let waiting = 0
    let open!: () => void
    const together = new Promise<void>((r) => (open = r))
    for (const v of [store.vault, other.vault]) {
      const storage = (v as unknown as { storage: VaultStorage }).storage
      const save = storage.save
      storage.save = async (rec) => {
        if (++waiting === 2) open()
        await Promise.race([together, new Promise((r) => setTimeout(r, 200))])
        return save(rec)
      }
    }
    await Promise.all([
      store.vault.changePassphrase(passphrase, 'frase nuova uno'),
      other.vault.newRecoveryKey(passphrase).then((k) => (recoveryKey = k)),
    ])
    const third = reopen(store.db.name)
    await third.vault.unlock('frase nuova uno')
    third.vault.lock()
    await third.vault.recover(recoveryKey, 'frase nuova due')
    expect(third.vault.unlocked).toBe(true)
  })

  it('una passkey tolta mentre si cambia la frase non torna', async () => {
    const { store, passphrase } = await freshStore()
    await store.vault.addPasskey(passphrase, passkey())
    const other = reopen(store.db.name)
    await duringSave(store, () => other.vault.removePasskey('cred-1'), () => store.vault.changePassphrase(passphrase, 'frase nuova uno'))
    expect(await store.vault.passkeys()).toEqual([])
  })

  it('agenda sostituita mentre si cambia la frase: la cassaforte nuova non si tocca', async () => {
    const { store, passphrase } = await freshStore()
    const second = await freshStore()
    const next: VaultRecord = { ...(await second.store.vault.record()), createdAt: '2020-01-01T00:00:00.000Z' }
    await expect(
      duringSave(store, () => store.db.vault.put(next), () => store.vault.changePassphrase(passphrase, 'frase nuova uno')),
    ).rejects.toThrow(/sostituita/)
    expect(await store.db.vault.get('vault')).toEqual(next)
  })

  it('un’attesa scritta con l’orologio avanti di anni non chiude fuori', async () => {
    const { store, passphrase } = await freshStore()
    store.vault.lock()
    await store.db.table('vault').put({ id: 'attempts', failures: 5, waitUntil: Date.now() + 10 * 365 * 86_400_000 })
    const wait = await store.vault.waitMs()
    expect(wait).toBeGreaterThan(0)
    expect(wait).toBeLessThanOrEqual(30_000)
    await expect(store.vault.unlock(passphrase)).rejects.toThrow(/Troppi tentativi/)
    // E l'attesa scorre davvero: passati 30 secondi si entra.
    const later = Date.now() + 31_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    try {
      await store.vault.unlock(passphrase)
    } finally {
      clock.mockRestore()
    }
    expect(store.vault.unlocked).toBe(true)
  })
})

/** Esegue `meanwhile` dopo la prima lettura della cassaforte fatta da `op`, prima che `op` salvi. */
async function duringSave<T>(store: ReturnType<typeof reopen>, meanwhile: () => Promise<T>, op: () => Promise<unknown>): Promise<T> {
  const storage = (store.vault as unknown as { storage: VaultStorage }).storage
  const load = storage.load
  let out!: T
  storage.load = async () => {
    const rec = await load()
    storage.load = load
    out = await meanwhile()
    return rec
  }
  try {
    await op()
  } finally {
    storage.load = load
  }
  return out
}
