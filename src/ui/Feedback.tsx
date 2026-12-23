import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icon'
import { useModalFocus } from './useModalFocus'

const ToastCtx = createContext<(msg: string) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string>()
  const timer = useRef<number>(undefined)
  const show = useCallback((m: string) => {
    setMsg(m)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMsg(undefined), 2600)
  }, [])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {/* Sempre presente: i lettori di schermo annunciano solo le zone che già conoscono. */}
      <div role="status">{msg && <div className="toast">{msg}</div>}</div>
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useModalFocus<HTMLDivElement>(onClose)
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h2 className="subtitle">{title}</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Chiudi">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function PageHeader({ eyebrow, title, back, action }: { eyebrow?: string; title: string; back?: ReactNode; action?: ReactNode }) {
  return (
    <header className="stack-sm">
      {(back || action) && (
        <div className="row-between">
          <div>{back}</div>
          <div>{action}</div>
        </div>
      )}
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1 className="title">{title}</h1>
    </header>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}
