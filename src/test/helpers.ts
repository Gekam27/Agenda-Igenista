import { createDexieStore } from '../data/dexieStore'

let n = 0
/** Store su un database nuovo e vuoto, già sbloccato, con Argon2id leggero. */
export async function freshStore() {
  const store = createDexieStore({ dbName: `test-${Date.now()}-${n++}`, fastKdfForTests: true })
  const { recoveryKey } = await store.vault.setUp('frase segreta di prova')
  return { store, recoveryKey, passphrase: 'frase segreta di prova' }
}
