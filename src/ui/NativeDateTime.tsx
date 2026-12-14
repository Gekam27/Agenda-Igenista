import type { InputHTMLAttributes } from 'react'
import { fromISODate } from '../domain/dates'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { type: 'date' | 'time'; value?: string }

/** "lun 14 dic 2026" e "09:00": il formato italiano, qualunque sia la lingua del browser. */
export function formatNative(type: 'date' | 'time', value: string): string {
  if (!value) return type === 'date' ? 'Scegli il giorno' : '--:--'
  if (type === 'time') return value.slice(0, 5)
  return fromISODate(value)
    .toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    .replace(/\./g, '')
}

/**
 * Campo data/ora: si vede un'etichetta in italiano, ma sotto c'è l'input
 * nativo trasparente, così il selettore resta quello del telefono.
 */
export function NativeDateTime({ type, value = '', className, style, onClick, ...rest }: Props) {
  return (
    <span className={`input native-field ${className?.replace(/\binput\b/, '') ?? ''}`} style={style}>
      <span className="native-label" aria-hidden="true">{formatNative(type, value)}</span>
      <input
        {...rest}
        type={type}
        lang="it-IT"
        value={value}
        onClick={(e) => {
          // Desktop: un clic ovunque apre il selettore.
          try {
            e.currentTarget.showPicker?.()
          } catch {
            /* non supportato o non consentito */
          }
          onClick?.(e)
        }}
      />
    </span>
  )
}
