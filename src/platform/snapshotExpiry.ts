import type { DataStore } from '../data'

/**
 * L'informativa dice che le copie di recupero durano 30 giorni: le scadute si tolgono a ogni apertura dell'app e
 * a ogni ritorno in primo piano, non solo quando si aprono le Impostazioni. Non serve la cassaforte aperta.
 */
export function startSnapshotExpiry(store: Pick<DataStore, 'backup'>): () => void {
  // snapshots() cancella le scadute prima di leggere l'elenco. Se non riesce, si riprova la volta dopo.
  const clean = () => void store.backup.snapshots().catch(() => undefined)
  const onVisible = () => {
    if (document.visibilityState === 'visible') clean()
  }
  clean()
  document.addEventListener('visibilitychange', onVisible)
  return () => document.removeEventListener('visibilitychange', onVisible)
}
