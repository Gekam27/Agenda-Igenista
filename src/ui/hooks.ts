import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type DependencyList } from 'react'
import { store, vault } from '../data'

/**
 * Esegue una lettura dal livello dati e la ripete a ogni modifica dei dati.
 * `data` resta undefined finché la prima lettura non è finita.
 */
export function useQuery<T>(fn: () => Promise<T>, deps: DependencyList): { data: T | undefined; error?: unknown } {
  const [state, setState] = useState<{ data: T | undefined; error?: unknown }>({ data: undefined })
  const fnRef = useRef(fn)
  fnRef.current = fn
  useEffect(() => {
    let alive = true
    let seq = 0
    const run = () => {
      const my = ++seq
      fnRef
        .current()
        .then((data) => alive && my === seq && setState({ data }))
        .catch((error) => alive && my === seq && setState((s) => ({ data: s.data, error })))
    }
    run()
    const off = store.subscribe(run)
    return () => {
      alive = false
      off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return state
}

export function useUnlocked(): boolean {
  return useSyncExternalStore(
    (cb) => vault.onChange(cb),
    () => vault.unlocked,
  )
}

/** URL temporaneo per un Blob (immagine), liberato quando non serve più. */
export function useObjectUrl(load: (() => Promise<Blob | undefined>) | null, deps: DependencyList): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    // Mai l'immagine di prima (di un altro paziente) mentre la nuova si carica o se non c'è.
    setUrl(undefined)
    if (!load) return
    let alive = true
    let made: string | undefined
    load().then((b) => {
      if (!alive || !b) return
      made = URL.createObjectURL(b)
      setUrl(made)
    }, () => {})
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return url
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function useAsyncAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = useCallback(
    async (...args: A) => {
      setBusy(true)
      setError(undefined)
      try {
        await fn(...args)
        return true
      } catch (e) {
        setError(errorMessage(e))
        return false
      } finally {
        setBusy(false)
      }
    },
    [fn],
  )
  return { run, busy, error, setError }
}
