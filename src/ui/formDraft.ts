/**
 * Testo di un modulo che non si è potuto salvare (la stessa scheda è cambiata altrove e deve decidere l'utente).
 * Se intanto l'app si blocca o si ricarica, il modulo sparisce: la bozza resta qui, cifrata con la chiave dei dati,
 * solo in questa scheda del browser. Mai sincronizzata né nei backup; si toglie appena il modulo si salva.
 */
import { aad, decryptJson, encryptJson } from '../data/crypto/crypto'
import type { Vault } from '../data/crypto/vault'

const PREFIX = 'modulo-non-salvato:'

export async function stashForm(vault: Pick<Vault, 'key'>, name: string, value: unknown): Promise<void> {
  const text = await encryptJson(vault.key(), value, aad('formDraft', name))
  sessionStorage.setItem(PREFIX + name, text)
}

export async function readForm<T>(vault: Pick<Vault, 'key'>, name: string): Promise<T | undefined> {
  const text = sessionStorage.getItem(PREFIX + name)
  if (!text) return undefined
  try {
    return await decryptJson<T>(vault.key(), text, aad('formDraft', name))
  } catch {
    // Scritta con un'altra cassaforte (dati ripristinati o cancellati): non si potrà più leggere.
    dropForm(name)
    return undefined
  }
}

export function dropForm(name: string): void {
  sessionStorage.removeItem(PREFIX + name)
}
