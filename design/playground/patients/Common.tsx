import { useEffect, useRef, type ReactNode } from 'react'
import { Icon } from '../oggi/Icon'
import { dateText, format, type Patient, type Visit } from './data'
export function Warning({ p }: { p: Patient }) {
  return (
    <div className={'risk ' + (!p.allergies ? 'missing' : '')}>
      <Icon name="alert" size={18} />
      <span>
        <b>{p.allergies ? 'Allergie · ' + p.allergies : 'Allergie non registrate'}</b>
        {p.medicalNotes || 'Anamnesi da completare'}
      </span>
    </div>
  )
}
export function Dialog({
  title,
  close,
  children,
  full = false,
  subject,
}: {
  subject?: ReactNode
  title: string
  close: () => void
  children: ReactNode
  full?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog className={full ? 'full' : ''} ref={ref} aria-labelledby="modalHeading" onCancel={close}>
      <div className="dialogHead">
        <div>
          <h2 id="modalHeading">{title}</h2>
          {subject}
        </div>
        <button aria-label="Chiudi" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Indices({ visits }: { visits: Visit[] }) {
  return (
    <div className="indices">
      {(['plaqueIndex', 'bleedingIndex'] as const).map((field, i) => {
        const values = visits
            .filter((v) => v[field] != null)
            .slice(0, 6)
            .reverse(),
          last = values.at(-1)
        return (
          <div key={field}>
            <span>{i ? 'Sanguinamento' : 'Placca'}</span>
            <b>{last ? last[field] + '%' : '—'}</b>
            {values.length > 1 && (
              <svg
                viewBox="0 0 96 42"
                role="img"
                aria-label={values.map((v) => dateText(v.date) + ' ' + v[field] + '%').join(', ')}
              >
                <polyline
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  points={values
                    .map((v, j) => [4 + (j * 88) / (values.length - 1), 38 - v[field]! * 0.34].join(','))
                    .join(' ')}
                />
                {values.map((v, j) => (
                  <circle
                    key={v.id}
                    cx={4 + (j * 88) / (values.length - 1)}
                    cy={38 - v[field]! * 0.34}
                    r={last === v ? 3.5 : 2}
                    fill="currentColor"
                  />
                ))}
              </svg>
            )}
            <small>{last ? format(last.date) : 'Non registrato'}</small>
          </div>
        )
      })}
    </div>
  )
}
