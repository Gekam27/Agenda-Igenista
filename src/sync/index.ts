/**
 * Sincronizzazione automatica: parte allo sblocco, dopo ogni modifica
 * (con un piccolo ritardo), quando torna la rete o l'app torna in primo
 * piano, e ogni 2 minuti mentre l'app è aperta. Mai mentre è bloccata.
 */
import { store, vault } from '../data'
import { cloudConfigured, currentSession, supabaseRemote } from './cloud'
import { createSyncEngine, RestorePendingError, SyncAbortedError, type SyncMeta, type SyncResult } from './engine'

export const syncEngine = createSyncEngine(store)

export type SyncState = 'off' | 'idle' | 'syncing' | 'offline' | 'needs-login' | 'restore-pending' | 'error'

export interface SyncStatus {
  state: SyncState
  meta?: SyncMeta
  pending: number
  error?: string
}

let status: SyncStatus = { state: 'off', pending: 0 }
const listeners = new Set<(s: SyncStatus) => void>()
function setStatus(s: SyncStatus) {
  status = s
  listeners.forEach((l) => l(s))
}
export function syncStatus(): SyncStatus {
  return status
}
export function onSyncStatus(l: (s: SyncStatus) => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Dopo un ripristino: il backup sostituisce il cloud, oppure si riscarica dal cloud. */
export async function resolveRestore(choice: 'backup' | 'cloud'): Promise<'locked' | 'done'> {
  const out = await syncEngine.resolveRestore(await supabaseRemote(), choice)
  await syncNow()
  return out === 'locked' ? 'locked' : 'done'
}

/** Sincronizza adesso (se attiva). Non lancia: lo stato dice com'è andata. */
export async function syncNow(): Promise<SyncStatus> {
  if (!vault.unlocked) return status
  const meta = await syncEngine.getMeta()
  const pending = await syncEngine.pendingCount().catch(() => 0)
  if (!meta || !cloudConfigured()) {
    setStatus({ state: 'off', pending })
    return status
  }
  if (meta.restorePending) {
    setStatus({ state: 'restore-pending', meta, pending })
    return status
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setStatus({ state: 'offline', meta, pending })
    return status
  }
  setStatus({ state: 'syncing', meta, pending })
  try {
    const session = await currentSession()
    if (!session) {
      setStatus({ state: 'needs-login', meta, pending })
      return status
    }
    const res = await syncEngine.sync(await supabaseRemote())
    setStatus({
      state: 'idle',
      meta: await syncEngine.getMeta(),
      pending: await syncEngine.pendingCount(),
      // Mai in silenzio: i record scaricati ma non ancora applicabili si vedono.
      error: syncNotice(res),
    })
  } catch (e) {
    // Scollegata mentre girava: lo stato giusto è quello di adesso.
    if (e instanceof SyncAbortedError) return syncNow()
    if (e instanceof RestorePendingError) {
      setStatus({ state: 'restore-pending', meta, pending })
      return status
    }
    setStatus({
      state: navigator.onLine === false ? 'offline' : 'error',
      meta,
      pending: await syncEngine.pendingCount().catch(() => pending),
      error: e instanceof Error ? e.message : String(e),
    })
  }
  return status
}

/** Mai in silenzio: ciò che non è ancora arrivato o partito si vede nello stato. */
export function syncNotice(res: SyncResult): string | undefined {
  const out: string[] = []
  if (res.deferred)
    out.push(`${res.deferred === 1 ? '1 elemento scaricato è' : `${res.deferred} elementi scaricati sono`} in attesa (di solito un file non ancora arrivato nel cloud): riprovo da solo.`)
  if (res.rejected)
    out.push(`${res.rejected === 1 ? '1 elemento è troppo grande per il cloud e resta' : `${res.rejected} elementi sono troppo grandi per il cloud e restano`} solo su questo dispositivo (di solito un documento oltre 10 MB): sostituisci il file con uno più leggero.`)
  if (res.filesNotResent)
    out.push(`${res.filesNotResent === 1 ? '1 file manca' : `${res.filesNotResent} file mancano`} nel cloud e non si è riusciti a reinviarli: tieni un backup di questo dispositivo.`)
  return out.length ? out.join(' ') : undefined
}

let started = false
/** Da chiamare una volta all'avvio dell'app. */
export function startAutoSync(): void {
  if (started || !cloudConfigured()) return
  started = true
  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = (ms = 3000) => {
    clearTimeout(timer)
    timer = setTimeout(() => void syncNow(), ms)
  }
  vault.onChange(() => {
    if (vault.unlocked) soon(500)
    else clearTimeout(timer)
  })
  // Le modifiche fatte dalla sincronizzazione stessa lasciano la coda vuota:
  // il giro successivo non invia niente e scarica solo le novità.
  store.subscribe(() => {
    if (status.state !== 'syncing') soon()
  })
  // Gli appunti In poltrona non passano da store.subscribe (niente riletture mentre si detta).
  store.chairLocal.onCopyChange(() => {
    if (status.state !== 'syncing') soon()
  })
  window.addEventListener('online', () => soon(500))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') soon(500)
  })
  // Modifiche fatte mentre si sincronizzava: un altro giro.
  // Solo se c'è qualcosa che può partire: ciò che il cloud rifiuta aspetta il giro periodico.
  onSyncStatus((s) => {
    if (s.state !== 'idle' || !s.pending) return
    void syncEngine.sendableCount().then((n) => {
      if (n > 0) soon()
    }, () => undefined)
  })
  setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow()
  }, 120_000)
  if (vault.unlocked) soon(500)
}
