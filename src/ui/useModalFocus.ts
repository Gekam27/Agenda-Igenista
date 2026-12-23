import { useEffect, useRef, useState } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

/** Finestre aperte, dalla più vecchia: tastiera ed Esc riguardano solo l'ultima. */
const stack: HTMLElement[] = []

/**
 * Comportamento da tastiera e per lettori di schermo di una finestra modale:
 * il fuoco entra all'apertura, non esce con Tab, torna dov'era alla chiusura; Esc chiude.
 */
export function useModalFocus<T extends HTMLElement>(onClose: () => void) {
  const ref = useRef<T>(null)
  const close = useRef(onClose)
  close.current = onClose
  // Letto durante il primo render: dopo, un campo con autoFocus ha già preso il fuoco.
  const [opener] = useState(() => document.activeElement)

  useEffect(() => {
    const el = ref.current!
    stack.push(el)
    // Il fuoco va sulla finestra e non sul primo campo: sul telefono aprirebbe la tastiera.
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })

    const onKey = (e: KeyboardEvent) => {
      if (stack.at(-1) !== el || e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.preventDefault()
        close.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        // checkVisibility manca nei browser vecchi: lì basta lo stile dell'elemento.
        (x) => x.checkVisibility?.({ visibilityProperty: true }) ?? getComputedStyle(x).display !== 'none',
      )
      const active = document.activeElement
      const first = items[0] ?? el
      const last = items.at(-1) ?? el
      const outside = !el.contains(active) || active === el
      if (e.shiftKey && (outside || active === first)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !el.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      stack.splice(stack.indexOf(el), 1)
      // Finestra ancora nella pagina: è lo smontaggio di prova di StrictMode.
      if (el.isConnected) return
      // Se chi ha chiuso ha già spostato il fuoco altrove, non lo si riprende.
      if (document.activeElement && document.activeElement !== document.body) return
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [opener])

  return ref
}
