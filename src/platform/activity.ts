/**
 * Ultima attività dell'utente, per il blocco automatico. Modulo senza
 * dipendenze, così anche la dettatura può segnalare attività.
 */
let last = Date.now()
let chairHolds = 0

/** Durante una seduta in poltrona (schermo acceso, guanti, dettatura) il limite sale a 20 minuti. */
export const CHAIR_LOCK_MINUTES = 20

/** Segna attività dell'utente anche senza tocchi (es. una frase dettata). */
export function markActivity() {
  last = Date.now()
}

export function lastActivity(): number {
  return last
}

export function inChair(): boolean {
  return chairHolds > 0
}

/**
 * Seduta in corso: finché la funzione restituita non viene chiamata, il blocco
 * per inattività usa almeno CHAIR_LOCK_MINUTES. Il blocco in background resta di 1 minuto.
 */
export function holdForChair(): () => void {
  chairHolds++
  markActivity()
  let released = false
  return () => {
    if (released) return
    released = true
    chairHolds = Math.max(0, chairHolds - 1)
    markActivity()
  }
}

/** Minuti di inattività prima del blocco, dato il valore delle impostazioni. */
export function effectiveLockMinutes(settingMinutes: number, chair: boolean): number {
  const m = settingMinutes || 5
  return chair ? Math.max(m, CHAIR_LOCK_MINUTES) : m
}
