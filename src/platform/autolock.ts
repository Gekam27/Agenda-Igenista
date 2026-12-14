import { store, vault } from '../data'
import { effectiveLockMinutes, inChair, lastActivity, markActivity } from './activity'

/** In background l'app si blocca dopo 1 minuto, indipendentemente dall'inattività. */
const BACKGROUND_LOCK_MS = 60_000

/**
 * Blocco automatico (solo se "Chiedi frase o Face ID all'apertura" è attivo):
 * - dopo N minuti senza tocchi (impostazione, default 5) la chiave dei dati viene dimenticata;
 * - se l'app resta in background più di 1 minuto, si blocca;
 * - appena l'app va in background un velo neutro copre lo schermo, così
 *   l'anteprima nel selettore delle app non mostra dati dei pazienti.
 */
export function startAutoLock() {
  let hiddenAt: number | null = null
  let minutes = 5
  let bgTimer: ReturnType<typeof setTimeout> | undefined
  const refresh = () => store.settings.get().then((s) => (minutes = s.autoLockMinutes || 5))
  refresh()
  store.subscribe(refresh)
  const touch = markActivity
  for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart']) {
    window.addEventListener(ev, touch, { passive: true, capture: true })
  }

  const shield = document.createElement('div')
  shield.className = 'privacy-shield'
  shield.setAttribute('aria-hidden', 'true')
  const showShield = (on: boolean) => {
    if (on && vault.unlocked) {
      if (!shield.isConnected) document.body.appendChild(shield)
    } else shield.remove()
  }

  const onHidden = () => {
    if (hiddenAt === null) hiddenAt = Date.now()
    showShield(true)
    clearTimeout(bgTimer)
    if (vault.requireUnlock) bgTimer = setTimeout(() => vault.lock(), BACKGROUND_LOCK_MS)
  }
  const onVisible = () => {
    clearTimeout(bgTimer)
    if (vault.requireUnlock && hiddenAt !== null && Date.now() - hiddenAt > BACKGROUND_LOCK_MS) vault.lock()
    hiddenAt = null
    showShield(false)
    touch()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onHidden()
    else onVisible()
  })
  // iOS: pagehide arriva a volte prima di visibilitychange.
  window.addEventListener('pagehide', onHidden)
  window.addEventListener('pageshow', () => {
    if (document.visibilityState === 'visible') onVisible()
  })

  setInterval(() => {
    if (vault.requireUnlock && vault.unlocked && Date.now() - lastActivity() > effectiveLockMinutes(minutes, inChair()) * 60_000) vault.lock()
  }, 15_000)
  vault.onChange(() => {
    touch()
    if (!vault.unlocked) shield.remove()
  })
}
