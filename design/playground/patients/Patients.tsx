import { enterSeat, patientContext, chairPatients } from '../chair/context'
import { useCallback, useLayoutEffect, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Icon, Wordmark } from '../oggi/Icon'
import { palette } from '../specimens'
import {
  records,
  practices,
  today,
  empty,
  dateText,
  format,
  type Patient,
  type Visit,
  type Booking,
} from './data'
import { Tools, type Action } from './Tools'
import { Dialog, Warning, Indices } from './Common'
import { Sample } from './Files'
import './patients.css'
const params = new URLSearchParams(location.search)
const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
export function Studio({ id }: { id: string }) {
  return (
    <span className="studio">
      <i data-number={id}>{id === '1' ? '1' : 'B'}</i>
      {practices[+id - 1]}
    </span>
  )
}
function Card({
  p,
  open,
  back,
  wide,
}: {
  p: Patient
  open: (action: Action) => void
  back: () => void
  wide: boolean
}) {
  const [pinned, pin] = useState(false)
  const profile = p.files.find((f) => f.id === p.profile)
  const [all, more] = useState(false)
  const next = p.appointments
    .filter((a) => a.date >= today && a.status === 'Previsto')
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0]
  const latest = p.visits[0]
  const age =
    Number(today.slice(0, 4)) -
    Number(p.birthDate.slice(0, 4)) -
    Number(p.birthDate.slice(5) > today.slice(5))
  const since = [...p.visits, ...p.appointments.filter((x) => x.status === 'Fatto')]
    .map((x) => x.date.slice(0, 4))
    .sort()[0]
  const start = (v?: Visit) => open({ type: 'visita', v })
  const book = (a?: Booking) => open({ type: 'appuntamenti', a, form: true })
  return (
    <article
      className="record"
      aria-label="Cartella paziente"
      tabIndex={-1}
      onScroll={(e) =>
        pin(e.currentTarget.scrollTop > e.currentTarget.querySelector('header')!.offsetHeight - 54)
      }
    >
      {pinned && (
        <div className="pin">
          <button
            title="Torna all’intestazione"
            onClick={(e) => e.currentTarget.closest('article')?.scrollTo(0, 0)}
          >
            <span>
              {p.firstName} {p.lastName} · {dateText(p.birthDate)}
              {p.allergies && <small>Allergie · {p.allergies}</small>}
            </span>
            ↑
          </button>
        </div>
      )}
      <header>
        <div className="row tools">
          {wide ? (
            <span>Cartella clinica</span>
          ) : (
            <button onClick={back}>
              <Icon name="left" size={17} />
              Pazienti
            </button>
          )}
          <button onClick={() => open({ type: 'mostra' })}>Mostra</button>
          <button onClick={() => open({ type: 'anagrafica' })}>
            <Icon name="edit" size={16} />
            Modifica
          </button>
          <button aria-label="Altre azioni" onClick={() => open({ type: 'altro' })}>
            <Icon name="more" />
          </button>
        </div>
        <div className="identity">
          <div>
            {profile && <Sample file={profile} />}
            <h1>
              {p.firstName} {p.lastName}
            </h1>
            <div className="meta">
              <span>
                {dateText(p.birthDate)}
                {p.birthDate && age >= 0 && ' · ' + age + ' anni'}
              </span>
              {p.studioIds.map((id) => (
                <Studio key={id} id={id} />
              ))}
              {p.archived && <b>Archiviato</b>}
            </div>
          </div>
        </div>
        <Warning p={p} />
        <div className="quick">
          <button className="primary chair" onClick={() => open({ type: 'poltrona' })}>
            In poltrona <Icon name="arrow" size={18} />
          </button>
          <button className="mobile-files" onClick={() => open({ type: 'foto' })}>
            Allegati · {p.files.length}
          </button>
        </div>
      </header>
      <div className="spread">
        <div className="story">
          <section className="upcoming">
            <div className="row">
              <button onClick={() => open({ type: 'appuntamenti' })}>
                Appuntamenti <Icon name="right" size={15} />
              </button>
              <button onClick={() => book()}>
                <Icon name="plus" size={16} />
                Fissa
              </button>
            </div>
            {next ? (
              <button className="next dated" onClick={() => book(next)}>
                <span>
                  <b>
                    {next.date === today ? 'Oggi' : format(next.date, { day: 'numeric', month: 'short' })}
                  </b>
                  {next.time}
                </span>
                <span>
                  <strong>{next.treatment}</strong>
                  <small>
                    {next.durationMin} min · {practices[+next.studioId - 1]}
                  </small>
                </span>
                <Icon name="right" size={16} />
              </button>
            ) : (
              <p>Nessun appuntamento in programma</p>
            )}
            {latest?.nextTime && (
              <p className="memo">
                <b>Dalla visita del {format(latest.date)}</b> {latest.nextTime}
              </p>
            )}
          </section>
          <section className="history">
            <div className="row">
              <h2>
                Visite <small>{p.visits.length}</small>
              </h2>
              <button onClick={() => start()}>
                <Icon name="plus" size={17} />
                Nuova visita
              </button>
            </div>
            {!latest && <p>Nessuna visita registrata</p>}
            {(all ? p.visits : p.visits.slice(0, 4)).map((v) => (
              <button key={v.id} className="dated" onClick={() => start(v)}>
                <span>
                  <b>{format(v.date, { day: 'numeric', month: 'short' })}</b>
                  {v.date.slice(0, 4)}
                </span>
                <span>
                  <strong>{v.treatment}</strong>
                  <small>{practices[+v.studioId - 1]}</small>
                  <span className="excerpt">{v.notes || 'Nessuna nota'}</span>
                </span>
                <Icon name="right" size={16} />
              </button>
            ))}
            {p.visits.length > 4 && (
              <button onClick={() => more(!all)} aria-expanded={all}>
                {all ? 'Riduci storico' : 'Mostra tutte le ' + p.visits.length + ' visite'}{' '}
                <Icon name="down" size={16} />
              </button>
            )}
          </section>
        </div>
        <aside className="reference">
          <h2>Indici clinici</h2>
          <Indices visits={p.visits} />
          <button className="link" onClick={() => open({ type: 'indici' })}>
            Confronta le visite <Icon name="right" size={16} />
          </button>
          <button className="link" onClick={() => open({ type: 'sondaggio' })}>
            Sondaggio parodontale <Icon name="right" size={16} />
          </button>
          <h2>Archivio</h2>
          <button className="link" onClick={() => open({ type: 'foto' })}>
            Foto e documenti <span>{p.files.length}</span>
            <Icon name="right" size={16} />
          </button>
          <button className="link" onClick={() => open({ type: 'privacy' })}>
            Consenso e privacy <Icon name="right" size={16} />
          </button>
          <h2>Riferimenti</h2>
          <dl>
            {[
              ['Telefono', p.phone],
              [
                'Richiamo',
                latest?.nextRecall && format(latest.nextRecall + '-01', { month: 'long', year: 'numeric' }),
              ],
              ['Dentista', p.dentist],
              ['Ortodontista', p.orthodontist],
              ['Paziente dal', since],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v || 'Non indicato'}</dd>
              </div>
            ))}
          </dl>
          <button className="link" onClick={() => open({ type: 'anagrafica' })}>
            Anagrafica completa <Icon name="right" size={16} />
          </button>
        </aside>
      </div>
    </article>
  )
}
export function Patients() {
  const [items, set] = useState(params.has('legacyChair') ? records : chairPatients)
  const [dark, toggle] = useState(params.get('theme') === 'dark')
  const [filter, scope] = useState('')
  const [query, search] = useState('')
  const [archived, archive] = useState(false)
  const [wide, resize] = useState(innerWidth >= 1100)
  const [id, choose] = useState(params.get('card') === '1' ? 'p0' : '')
  const [action, open] = useState<Action>()
  const [nav, preview] = useState('')
  const [chooseAppointment, showAppointments] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const active = items.find((p) => p.id === id)
  const scheduled =
    active?.appointments
      .filter((a) => a.date === today && a.status === 'Previsto')
      .sort((a, b) => a.time.localeCompare(b.time)) ?? []
  const results = items
    .filter(
      (p) =>
        p.archived === archived &&
        (!filter || p.studioIds.includes(filter)) &&
        normalize(query)
          .split(/\s+/)
          .every((word) =>
            normalize(
              [
                p.firstName,
                p.lastName,
                p.birthDate,
                p.birthDate ? dateText(p.birthDate) : '',
                p.taxCode,
                p.phone,
                p.phone.replaceAll(' ', ''),
              ].join(' '),
            ).includes(word),
          ),
    )
    .sort((a, b) => (a.lastName + a.firstName).localeCompare(b.lastName + b.firstName, 'it'))
  const returnTo = useRef('')
  const back = useCallback(() => {
    returnTo.current = id
    choose('')
  }, [id])
  useLayoutEffect(() => {
    if (!id && returnTo.current) {
      document.querySelector<HTMLButtonElement>('.person[data-id="' + returnTo.current + '"]')?.focus()
      returnTo.current = ''
    }
  }, [id])
  function select(pid: string) {
    choose(pid)
    if (!wide) requestAnimationFrame(() => document.querySelector<HTMLElement>('.record')?.focus())
  }
  function change(p: Patient, remove = false) {
    set((prev) =>
      remove
        ? prev.filter((x) => x.id !== p.id)
        : prev.some((x) => x.id === p.id)
          ? prev.map((x) => (x.id === p.id ? p : x))
          : [...prev, p],
    )
    if (!active || active.id !== p.id || p.archived !== active.archived || remove) {
      search('')
      scope('')
      archive(!remove && p.archived)
    }
    choose(remove ? '' : p.id)
    open(undefined)
  }
  useEffect(() => {
    const update = () => resize(innerWidth >= 1100)
    function keys(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape' && id) back()
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!wide) choose('')
        requestAnimationFrame(() => input.current?.focus())
      }
    }
    window.addEventListener('keydown', keys)
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('keydown', keys)
      window.removeEventListener('resize', update)
    }
  }, [id, wide, back])
  const tokens = Object.fromEntries(
    Object.entries(palette).map(([k, v]) => ['--' + k, v[dark ? 1 : 0]]),
  ) as CSSProperties
  const theme = (
    <button className="theme" onClick={() => toggle(!dark)}>
      <Icon name="today" size={18} />
      {dark ? 'Tema chiaro' : 'Tema scuro'}
    </button>
  )
  const suffix = dark ? '&theme=dark' : ''
  return (
    <main className="patients" data-theme={dark ? 'dark' : 'light'} style={tokens} data-open={!!active}>
      <aside className="sidebar">
        <Wordmark />
        <nav aria-label="Principale">
          <a href={'?oggi=c' + suffix}>
            <Icon name="today" />
            Oggi
          </a>
          <a href={'?agenda' + suffix}>
            <Icon name="calendar" />
            Agenda
          </a>
          <button
            aria-current="page"
            onClick={() => {
              choose('')
              requestAnimationFrame(() => input.current?.focus())
            }}
          >
            <Icon name="people" />
            Pazienti
          </button>
          <button onClick={() => preview('Recap')}>
            <Icon name="chart" />
            Recap
          </button>
          <button onClick={() => preview('Altro')}>
            <Icon name="more" />
            Altro
          </button>
        </nav>
        {theme}
        <a className="lab" href="?section=type">
          ← Laboratorio
        </a>
      </aside>
      <section className="book" aria-label="Elenco pazienti">
        <div className="bookTop">
          <div className="row">
            <h1>Pazienti</h1>
            {!wide && theme}
            <button aria-label="Nuovo paziente" onClick={() => open({ type: 'nuovo' })}>
              <Icon name="plus" size={18} />
              Nuovo
            </button>
          </div>
          <div className="find">
            <svg
              aria-hidden="true"
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <circle cx="10" cy="10" r="7" />
              <path d="M15 15l6 6" />
            </svg>
            <input
              type="search"
              aria-label="Cerca paziente"
              placeholder="Nome, anno, telefono o CF"
              ref={input}
              value={query}
              onChange={(e) => {
                search(e.target.value)
                choose('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'Enter') {
                  e.preventDefault()
                  document.querySelector<HTMLButtonElement>('.person')?.focus()
                }
              }}
            />
          </div>
          <div className="row">
            <select
              aria-label="Studio"
              value={filter}
              onChange={(e) => {
                scope(e.target.value)
                choose('')
              }}
            >
              <option value="">Tutti gli studi</option>
              {practices.map((s, i) => (
                <option key={s} value={i + 1}>
                  {s}
                </option>
              ))}
            </select>
            <button
              aria-pressed={archived}
              onClick={() => {
                archive(!archived)
                choose('')
              }}
            >
              {archived ? 'Vedi attivi' : 'Archiviati'}
            </button>
          </div>
        </div>
        <div className="directory">
          <p role="status">
            {results.length} {results.length === 1 ? 'paziente' : 'pazienti'}
            {archived ? ' · Archiviati' : ''}
          </p>
          {!results.length && <p>Nessun risultato. Prova a cambiare ricerca o studio.</p>}
          {results.map((p, i) => {
            const same = items.some(
              (x) =>
                x.id !== p.id &&
                normalize(x.firstName + ' ' + x.lastName) === normalize(p.firstName + ' ' + p.lastName),
            )
            return (
              <button
                key={p.id}
                className="person"
                data-id={p.id}
                aria-pressed={id === p.id}
                onClick={() => select(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault()
                    const n = i + (e.key === 'ArrowDown' ? 1 : -1)
                    if (n < 0) input.current?.focus()
                    else document.querySelectorAll<HTMLButtonElement>('.person')[n]?.focus()
                  }
                }}
              >
                <span>
                  <strong>
                    {p.lastName} {p.firstName}
                  </strong>
                  {same && <small>Omonimo</small>}
                </span>
                <span>
                  {dateText(p.birthDate)}
                  {p.studioIds.map((s) => (
                    <Studio key={s} id={s} />
                  ))}
                </span>
              </button>
            )
          })}
        </div>
      </section>
      {active ? (
        <Card
          key={id}
          p={active}
          wide={wide}
          back={back}
          open={(a) => {
            if (a.type === 'poltrona' && !params.has('legacyChair')) {
              if (scheduled.length > 1) showAppointments(true)
              else enterSeat(patientContext(active), dark)
            } else open(a)
          }}
        />
      ) : (
        <div className="idle">
          <h2>{results.length ? 'Seleziona un paziente' : 'Nessuna cartella selezionata'}</h2>
          <p>Verifica la data di nascita e lo studio prima di aprire la cartella.</p>
        </div>
      )}
      {chooseAppointment && active && (
        <Dialog title="Quale seduta di oggi?" close={() => showAppointments(false)}>
          <p>
            {active.firstName} {active.lastName} · {dateText(active.birthDate)}
          </p>
          {scheduled.map((a) => (
            <button
              key={a.id}
              className="link"
              onClick={() => {
                showAppointments(false)
                enterSeat(patientContext({ ...active, appointments: [a] }), dark)
              }}
            >
              {a.time} · {a.treatment} · {practices[+a.studioId - 1]}
            </button>
          ))}
          <button
            className="link"
            onClick={() => {
              showAppointments(false)
              enterSeat(patientContext({ ...active, appointments: [] }), dark)
            }}
          >
            Senza appuntamento
          </button>
        </Dialog>
      )}
      {action && (
        <Tools
          key={action.type + String(action.form)}
          p={action.type === 'nuovo' ? { ...empty, studioIds: filter ? [filter] : [] } : active!}
          action={action}
          open={open}
          patch={(updated) => set((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))}
          change={change}
          items={items}
          close={() => open(undefined)}
        />
      )}
      {nav && (
        <Dialog title={nav} close={() => preview('')}>
          <p>Laboratorio · Solo dati di fantasia</p>
          {nav === 'Recap' ? (
            <p>
              {items.filter((p) => !p.archived).length} pazienti attivi ·{' '}
              {items.reduce((n, p) => n + p.visits.length, 0)} visite in archivio
            </p>
          ) : (
            <>
              {theme}
              <a href="?section=type">Laboratorio</a>
            </>
          )}
        </Dialog>
      )}
    </main>
  )
}
