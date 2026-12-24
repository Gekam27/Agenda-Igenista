import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Icon } from '../../ui/Icon'

/** Foglio della seduta. useLayoutEffect: deve essere aperto nello stesso tocco, o iOS non mostra la tastiera. */
export function SeatSheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const before = document.activeElement
    if (typeof el.showModal === 'function') el.showModal()
    else el.setAttribute('open', '')
    // showModal mette il fuoco sul primo pulsante (Chiudi): il campo da scrivere viene prima.
    el.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => {
      if (typeof el.close === 'function') el.close()
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="sc-sheet"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="sc-line">
        <h2>{title}</h2>
        <button type="button" aria-label="Chiudi" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  )
}
