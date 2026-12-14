import { useState, type InputHTMLAttributes } from 'react'
import { Icon } from './Icon'

/** Campo password con l'occhio: tocca per vedere o nascondere quello che scrivi. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [visible, setVisible] = useState(false)
  return (
    <span className="password-field">
      <input
        {...props}
        className={props.className ?? 'input'}
        type={visible ? 'text' : 'password'}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      <button
        type="button"
        className="eye"
        aria-label={visible ? 'Nascondi' : 'Mostra'}
        aria-pressed={visible}
        onClick={() => setVisible((v) => !v)}
      >
        <Icon name={visible ? 'nascondi' : 'mostra'} size={20} />
      </button>
    </span>
  )
}
