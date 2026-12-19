import { useRef, useState } from 'react'
import { Icon } from '../oggi/Icon'
import { people, statuses, today, type Booking } from './model'

const destinations = {
  Oggi: 'today',
  Agenda: 'calendar',
  Pazienti: 'people',
  Recap: 'chart',
  Altro: 'more',
} as const

type Destination = keyof typeof destinations
type Props = { create: () => void; dark: boolean; items: Booking[] }

export function MobileNav({ create, dark, items }: Props) {
  const panel = useRef<HTMLDialogElement>(null)
  const [active, setActive] = useState<Destination>('Agenda')
  const [search, setSearch] = useState('')
  const visits = items.filter((b) => b.date === today).sort((a, b) => a.time.localeCompare(b.time))
  const query = search.trim().toLocaleLowerCase('it-IT')

  function open(label: Destination) {
    if (label === 'Agenda') {
      window.scrollTo(0, 0)
      return
    }
    setSearch('')
    setActive(label)
    panel.current?.showModal()
  }

  return (
    <>
      <footer className="mobile-tools">
        <nav aria-label="Navigazione principale">
          {(Object.keys(destinations) as Destination[]).map((label) => (
            <button
              key={label}
              aria-current={label === 'Agenda' ? 'page' : undefined}
              aria-label={label === 'Oggi' ? 'Oggi, riepilogo' : label}
              onClick={() => open(label)}
            >
              <Icon name={destinations[label]} size={21} />
              {label}
            </button>
          ))}
        </nav>
        <button className="primary" aria-label="Nuovo appuntamento" onClick={create}>
          <Icon name="plus" size={25} />
        </button>
      </footer>
      <dialog
        ref={panel}
        className="peek preview-section"
        aria-labelledby="preview-title"
        onClick={(event) => {
          if (event.target === panel.current) panel.current?.close()
        }}
      >
        <div>
          <div className="between">
            <h2 id="preview-title">{active}</h2>
            <button aria-label="Chiudi anteprima" onClick={() => panel.current?.close()}>
              <Icon name="close" />
            </button>
          </div>
          <p>Anteprima · Dati di fantasia</p>
          {active === 'Oggi' && (
            <>
              <h3>Mercoledì 16 dicembre</h3>
              {visits
                .filter((b) => b.status !== 'annullato')
                .map((b) => (
                  <div className="preview-row" key={b.id}>
                    <time>{b.time}</time>
                    {people.find((p) => p.id === b.patientId)?.name}
                  </div>
                ))}
            </>
          )}
          {active === 'Pazienti' && (
            <>
              <input
                type="search"
                aria-label="Cerca paziente"
                placeholder="Cerca per nome o cognome"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {people
                .filter((p) => p.name.toLocaleLowerCase('it-IT').includes(query))
                .map((p) => (
                  <div className="preview-row" key={p.id}>
                    {p.name}
                    <small>{p.birth.split('-').reverse().join('/')}</small>
                  </div>
                ))}
              {!people.some((p) => p.name.toLocaleLowerCase('it-IT').includes(query)) && (
                <p>Nessun risultato</p>
              )}
            </>
          )}
          {active === 'Recap' && (
            <>
              <h3>Mercoledì 16 dicembre</h3>
              {Object.entries(statuses).map(([id, label]) => (
                <div key={id} className="preview-row">
                  {label}
                  <span>{visits.filter((b) => b.status === id).length}</span>
                </div>
              ))}
            </>
          )}
          {active === 'Altro' && (
            <>
              <a href={'?oggi=c&theme=' + (dark ? 'dark' : 'light')} target="_blank" rel="noreferrer">
                Oggi · Apri il prototipo ↗
              </a>
              <a href="?section=type" target="_blank" rel="noreferrer">
                Laboratorio di design ↗
              </a>
            </>
          )}
          <button className="preview-back" onClick={() => panel.current?.close()}>
            Torna all’agenda
          </button>
        </div>
      </dialog>
    </>
  )
}
