/**
 * Aggiornamento dell'app senza perdere ciò che si sta scrivendo.
 * Quando arriva una versione nuova la pagina va ricaricata, ma una ricarica
 * cancella i moduli aperti e le ultime parole di una seduta: si aspetta che
 * l'utente abbia finito.
 */
const CHECK_MS = 2_000

/** Campi modificati dall'utente: finché sono nella pagina, il modulo è ancora aperto. */
const edited = new Set<Element>()

export function trackEdits(): () => void {
  const onInput = (e: Event) => {
    if (e.target instanceof Element) edited.add(e.target)
  }
  // Pulsanti dentro un modulo (denti, studi) e firma sul canvas non mandano `input`.
  const onPress = (e: Event) => {
    const el = e.target instanceof Element ? e.target.closest('form, canvas') : null
    if (el) edited.add(el)
  }
  document.addEventListener('input', onInput, true)
  document.addEventListener('pointerdown', onPress, true)
  document.addEventListener('click', onPress, true)
  return () => {
    document.removeEventListener('input', onInput, true)
    document.removeEventListener('pointerdown', onPress, true)
    document.removeEventListener('click', onPress, true)
    edited.clear()
  }
}

/** Da non interrompere anche senza modifiche: seduta, fogli aperti, chiave di recupero mostrata una volta sola. */
const HOLD = 'body.chair-on, [role="dialog"], dialog[open], [data-hold-update]'

function busy(): boolean {
  for (const el of edited) if (!el.isConnected) edited.delete(el)
  return edited.size > 0 || document.querySelector(HOLD) !== null
}

/**
 * Ricarica subito se non c'è niente in corso; altrimenti dopo la chiusura del
 * modulo o della seduta, con due controlli di fila liberi: così finisce anche
 * il salvataggio avviato all'uscita. Restituisce la funzione per annullare.
 */
export function reloadWhenIdle(reload: () => void): () => void {
  if (!busy()) {
    reload()
    return () => {}
  }
  let free = 0
  const timer = setInterval(() => {
    free = busy() ? 0 : free + 1
    if (free < 2) return
    clearInterval(timer)
    reload()
  }, CHECK_MS)
  return () => clearInterval(timer)
}
