import { createDexieStore, type AgendaStore } from './dexieStore'

export type { DataStore, Draft } from './store'
export * from './types'
export { LockedError, WrongSecretError, TooManyAttemptsError, MIN_PASSPHRASE_LENGTH } from './crypto/vault'

/**
 * Lo store usato dall'app. Unico punto da cambiare per passare a un
 * backend diverso (cloud, ecc.). `store.vault` gestisce blocco e sblocco.
 */
export const store: AgendaStore = createDexieStore()
export const vault = store.vault
