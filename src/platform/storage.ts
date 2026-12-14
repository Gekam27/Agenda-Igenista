/** Chiede al browser di non cancellare mai i dati (IndexedDB) per liberare spazio. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false
    if (await navigator.storage.persisted()) return true
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

export async function storageStatus(): Promise<{ persisted: boolean; usage?: number; quota?: number }> {
  try {
    const persisted = (await navigator.storage?.persisted?.()) ?? false
    const est = await navigator.storage?.estimate?.()
    return { persisted, usage: est?.usage, quota: est?.quota }
  } catch {
    return { persisted: false }
  }
}
