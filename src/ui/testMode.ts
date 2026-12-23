/**
 * Modalità di test (Mario, 2026-12-23): mostra nelle Impostazioni il collegamento alle prove tecniche con dati
 * sintetici (oggi: invio di una nota al PC, `#/prova/invia-pc`). Spenta di default; sempre accesa nella build "prova".
 * Il flag sta in localStorage: non è un dato sanitario e resta solo su questo dispositivo.
 */
export const TEST_MODE_KEY = 'modalita-test'

export function testModeOn(): boolean {
  if (import.meta.env.MODE === 'prova') return true
  try {
    return localStorage.getItem(TEST_MODE_KEY) === '1'
  } catch {
    return false
  }
}

export function setTestMode(on: boolean): void {
  try {
    if (on) localStorage.setItem(TEST_MODE_KEY, '1')
    else localStorage.removeItem(TEST_MODE_KEY)
  } catch {
    // storage non disponibile: la modalità resta spenta
  }
}
