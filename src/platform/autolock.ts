import { store, vault } from '../data'

/**
 * Blocco automatico: dopo N minuti senza tocchi, o se l'app resta in
 * background più di N minuti, la chiave dei dati viene dimenticata.
 */
export function startAutoLock() {
  let last = Date.now()
  let hiddenAt: number | null = null
  let minutes = 5
  const refresh = () => store.settings.get().then((s) => (minutes = s.autoLockMinutes || 5))
  refresh()
  store.subscribe(refresh)
  const touch = () => (last = Date.now())
  for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart']) {
    window.addEventListener(ev, touch, { passive: true, capture: true })
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now()
    else {
      if (hiddenAt && Date.now() - hiddenAt > minutes * 60_000) vault.lock()
      hiddenAt = null
      touch()
    }
  })
  setInterval(() => {
    if (vault.unlocked && Date.now() - last > minutes * 60_000) vault.lock()
  }, 15_000)
  vault.onChange(touch)
}
