import { enterSeat } from '../chair/context'
import { bookingContext } from '../chair/booking'
import { useEffect, useState, useRef, type CSSProperties, type ReactNode } from 'react'
import { palette } from '../specimens'
import { Icon, Wordmark } from '../oggi/Icon'
import {
  bookings,
  dense,
  clock,
  fixed,
  minutes,
  people,
  shift,
  statuses,
  studios,
  today,
  treatments,
  type Booking,
} from './model'
import { Editor } from './Editor'
import './agenda.css'
import './grid.css'
import './visual.css'
import { MobileNav } from './MobileNav'
import './mobile.css'

const params = new URLSearchParams(location.search)
const fmt = (d: string, options: Intl.DateTimeFormatOptions) =>
  new Date(d).toLocaleDateString('it-IT', { ...options, timeZone: 'UTC' })
const label = (d: string) => fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })
const person = (b: Booking) => people.find((p) => p.id === b.patientId)!
function identity(b: Booking) {
  const p = person(b)
  return p.name + (people.some((x) => x.id !== p.id && x.name === p.name) ? ' · ' + p.birth.slice(0, 4) : '')
}
const treatment = (b: Booking) => treatments.find((t) => t.id === b.treatmentTypeId)!.name
const studio = (id: string) => studios.find((s) => s.id === id)?.name
const end = (b: Booking) => minutes(b.time) + b.durationMin
const summary = (rows: Booking[]) =>
  rows.length
    ? rows.length +
      (rows.length === 1 ? ' seduta' : ' sedute') +
      ' · ' +
      rows[0].time +
      ' – ' +
      clock(Math.max(...rows.map(end)))
    : 'Nessuna seduta'
const valid = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
function Sheet({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      aria-label="Dettaglio appuntamento"
      className="peek"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>{children}</div>
    </dialog>
  )
}
function Mark({ id }: { id: string }) {
  return (
    <span className="mark" data-studio={id}>
      {id === '2' ? 'B' : id}
    </span>
  )
}
function Details({ b, edit, close }: { b: Booking; edit: () => void; close: () => void }) {
  const p = person(b)
  return (
    <section className="detail" aria-live="polite">
      <div className="between">
        <strong>Appuntamento</strong>
        <button aria-label="Chiudi dettaglio" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <h2>{p.name}</h2>
      <p>{p.birth ? p.birth.split('-').reverse().join('/') : 'Nascita non registrata'}</p>
      {p.warning && (
        <div className="risk">
          <Icon name="alert" size={18} />
          {p.warning}
        </div>
      )}
      <div className="when">
        <strong>{label(b.date)}</strong>
        <h3>
          {b.time} – {clock(end(b))}
        </h3>
        {b.durationMin} min · {statuses[b.status]}
      </div>
      <div className="place">
        <Mark id={b.studioId} />
        Studio {studio(b.studioId)}
      </div>
      <strong>{treatment(b)}</strong>
      {b.notes && <p className="notes">{b.notes}</p>}
      {b.status === 'previsto' && b.date === today && (
        <button
          className="primary chair-access"
          onClick={() => {
            close()
            enterSeat(bookingContext(b), new URLSearchParams(location.search).get('theme') === 'dark')
          }}
        >
          In poltrona <Icon name="arrow" size={18} />
        </button>
      )}
      <button className="primary" onClick={edit}>
        <Icon name="edit" size={18} />
        Modifica appuntamento
      </button>
    </section>
  )
}
export function Agenda() {
  const [width, size] = useState(innerWidth)
  const [dark, theme] = useState(params.get('theme') === 'dark')
  const [date, setDate] = useState(valid(params.get('date') || '') ? params.get('date')! : today)
  const [filter, setFilter] = useState(studio(params.get('studio') || '') ? params.get('studio')! : '')
  const [week, view] = useState(params.get('view') !== 'giorno')
  const [items, setItems] = useState(bookings)
  const [selected, select] = useState(dense ? 'stress-4' : '2-2')
  const [draft, edit] = useState<Booking>()
  const [expanded, expand] = useState(false)
  const pendingFocus = useRef('')
  useEffect(() => {
    if (!week && pendingFocus.current) {
      document.getElementById('visit-' + pendingFocus.current)?.focus()
      pendingFocus.current = ''
    }
  }, [week])
  const [peek, show] = useState(false)
  const wide = width >= 1280,
    grid = week && width >= 1000
  const start = shift(date, -((new Date(date).getUTCDay() + 6) % 7))
  const days = Array.from({ length: 7 }, (_, i) => shift(start, i))
  const list = (d: string, all = false) =>
    items
      .filter((b) => b.date === d && (!filter || b.studioId === filter) && (all || b.status !== 'annullato'))
      .sort((a, b) => a.time.localeCompare(b.time))
  const rows = list(date, true)

  const columns = days.filter((d, i) => i < 5 || list(d).length || fixed(d) || d === date)
  const side = (wide && (!grid || width - 570 >= 130 * columns.length)) || (!grid && width >= 760)
  const current = rows.find((b) => b.id === selected && (!grid || b.status !== 'annullato'))
  const sessions = columns.flatMap((d) => list(d))
  const first = Math.min(8, ...sessions.map((b) => Math.floor(minutes(b.time) / 60)))
  const last = Math.max(18, ...sessions.map((b) => Math.ceil(end(b) / 60)))
  const hours = Array.from({ length: last - first }, (_, i) => first + i)
  // Scala uniforme su tutta la settimana. Riservare almeno 48 px a un quarto d’ora.
  const hourHeight = sessions.some((b) => b.durationMin < 30)
    ? 204
    : sessions.some((b) => b.durationMin < 45)
      ? 108
      : 74
  const minDuration = (47 * 60) / hourHeight
  const colors = Object.fromEntries(
    Object.entries(palette).map(([k, v]) => ['--' + k, v[dark ? 1 : 0]]),
  ) as CSSProperties
  function go(d: string) {
    expand(false)
    setDate(d)
    select('')
    show(false)
  }
  function step(n: number) {
    go(shift(date, n * (week ? 7 : 1)))
  }
  function pick(b: Booking) {
    setDate(b.date)
    select(b.id)
    show(!side)
  }
  function create(d = date, time = '09:00') {
    edit({
      id: '',
      date: d,
      time,
      studioId: filter || fixed(d) || '1',
      patientId: '',
      treatmentTypeId: '0',
      durationMin: 60,
      status: 'previsto',
    })
  }
  function save(b: Booking) {
    const saved = { ...b, id: b.id || crypto.randomUUID() }
    setItems([...items.filter((x) => x.id !== b.id), saved])
    edit(undefined)
    if (filter && filter !== b.studioId) setFilter('')
    setDate(b.date)
    view(false)
    select(saved.id)
    show(false)
  }
  useEffect(() => {
    const resize = () => size(innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    const url = new URL(location.href)
    url.searchParams.set('date', date)
    url.searchParams.set('view', week ? 'settimana' : 'giorno')
    url.searchParams.set('theme', dark ? 'dark' : 'light')
    if (filter) url.searchParams.set('studio', filter)
    else url.searchParams.delete('studio')
    history.replaceState(null, '', url)
  }, [date, week, filter, dark])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        draft ||
        document.querySelector('dialog[open]') ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLInputElement
      )
        return
      if (e.key === 'Escape') {
        select('')
        show(false)
      }
      if (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        step(e.key === 'ArrowLeft' ? -1 : 1)
      }
      if (e.altKey && e.code === 'KeyN') {
        e.preventDefault()
        create()
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const inspector = current && (
    <Details
      b={current}
      close={() => {
        select('')
        show(false)
      }}
      edit={() => {
        show(false)
        edit(current)
      }}
    />
  )
  const studioPicker = (
    <label className="filter">
      <Icon name="bag" size={18} />
      <select
        aria-label="Filtra per studio"
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value)
          select('')
        }}
      >
        <option value="">Tutti gli studi</option>
        {studios.map((s) => (
          <option key={s.id} value={s.id}>
            {s.id === '2' ? 'B' : s.id} · {s.name}
          </option>
        ))}
      </select>
    </label>
  )
  const add = (
    <button className="primary new" onClick={() => create()}>
      <Icon name="plus" />
      Nuovo appuntamento
    </button>
  )
  const toggle = (
    <button className="theme" onClick={() => theme(!dark)}>
      <Icon name="today" size={18} />
      {dark ? 'Tema chiaro' : 'Tema scuro'}
    </button>
  )
  const controls = (
    <div className="move">
      <button aria-label="Precedente" onClick={() => step(-1)}>
        <Icon name="left" />
      </button>
      <button onClick={() => go(today)}>Oggi</button>
      <button aria-label="Successivo" onClick={() => step(1)}>
        <Icon name="right" />
      </button>
    </div>
  )
  const modes = (
    <div className="modes">
      {['Settimana', 'Giorno'].map((m, i) => (
        <button
          key={m}
          aria-pressed={week === (i === 0)}
          onClick={() => {
            expand(false)
            view(!i)
          }}
        >
          {m}
        </button>
      ))}
    </div>
  )
  function dayKey(d: string) {
    const group = list(d),
      s = group[0]?.studioId || (!filter || fixed(d) === filter ? fixed(d) : '')
    const places = [...new Set(group.map((x) => x.studioId))]
    if (!places.length && s) places.push(s)
    return (
      <button
        key={d}
        aria-label={label(d) + ', ' + summary(group) + ', ' + places.map(studio).join(' e ')}
        aria-current={d === today ? 'date' : undefined}
        aria-pressed={d === date}
        onClick={() => {
          go(d)
          if (grid) view(false)
        }}
      >
        <span>{fmt(d, { weekday: 'short' })}</span>
        <b>{Number(d.slice(-2))}</b>
        {grid ? (
          <small>
            {places.length <= 2 && places.map((id) => <Mark key={id} id={id} />)}{' '}
            {places.length === 1 ? studio(s) : places.length ? places.length + ' studi' : 'Libero'}
          </small>
        ) : (
          <i data-studio={places.length > 1 ? undefined : s}>{group.length || '–'}</i>
        )}
      </button>
    )
  }
  const cancelled = rows.filter((b) => b.status === 'annullato').length
  const overview = (
    <section className="overview">
      <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
        Riepilogo settimana <Icon name="down" size={16} />
      </button>
      {expanded &&
        days.map((d) => {
          const visits = list(d)
          const ids = [...new Set(visits.map((v) => v.studioId))]
          if (!ids.length && fixed(d) && (!filter || fixed(d) === filter)) ids.push(fixed(d))
          return (
            <button
              key={d}
              onClick={() => {
                go(d)
                view(false)
              }}
            >
              <b>{fmt(d, { weekday: 'short', day: 'numeric' })}</b>
              <span>
                {ids.map(studio).join(' + ') || 'Libero'}
                <small>
                  {visits.length
                    ? summary(visits)
                    : ids.length
                      ? 'Giorno fisso, nessuna seduta'
                      : 'Nessuna seduta'}
                </small>
              </span>
            </button>
          )
        })}
    </section>
  )
  const clashes = rows.filter(
    (b) =>
      b.status !== 'annullato' &&
      rows.some(
        (x) => x !== b && x.status !== 'annullato' && minutes(b.time) < end(x) && minutes(x.time) < end(b),
      ),
  )
  const daily = (
    <section className="daily">
      <div className="daytitle">
        {week && <h2>{label(date)}</h2>}
        <span>
          {summary(list(date))}
          {cancelled > 0 && ' · ' + cancelled + (cancelled === 1 ? ' annullata' : ' annullate')}
        </span>
      </div>
      {!rows.length && (
        <p>
          {fixed(date) && (!filter || filter === fixed(date))
            ? 'Giorno fisso · ' + studio(fixed(date))
            : 'Giornata libera'}{' '}
          · Nessun appuntamento
        </p>
      )}
      {rows.map((b) => (
        <button
          className="entry"
          id={'visit-' + b.id}
          data-state={b.status}
          key={b.id}
          aria-pressed={side && current === b}
          onClick={() => pick(b)}
        >
          <span>
            <b>{b.time}</b>
            <small>{clock(end(b))}</small>
          </span>
          <span>
            <strong>{identity(b)}</strong>
            <span>{treatment(b)}</span>
            <small>
              <Mark id={b.studioId} />
              {studio(b.studioId)} · {statuses[b.status]}
            </small>
            {clashes.includes(b) && (
              <span className="collision">
                <Icon name="clock" size={15} />
                Sovrapposizione
              </span>
            )}
            {person(b).warning && (
              <span className="risk">
                <Icon name="alert" size={16} />
                {person(b).warning}
              </span>
            )}
          </span>
          <Icon name="right" size={17} />
        </button>
      ))}
    </section>
  )
  const timeline = (
    <section
      className="grid"
      style={{ '--cols': columns.length, '--hour': hourHeight + 'px' } as CSSProperties}
    >
      <div className="gridhead">
        <span>Ora</span>
        {columns.map(dayKey)}
      </div>
      <div className="hours">
        <div className="ruler">
          {hours.map((h) => (
            <span key={h}>{clock(h * 60)}</span>
          ))}
          {days.includes(today) && <b style={{ top: 'calc(var(--hour)*' + (10.25 - first) + ')' }}>10:15</b>}
        </div>
        {columns.map((d) => {
          const group = list(d)
          const clusters: Booking[][] = []
          for (const b of group) {
            const prev = clusters.at(-1)
            if (
              prev &&
              minutes(b.time) < Math.max(...prev.map((x) => Math.max(end(x), minutes(x.time) + minDuration)))
            )
              prev.push(b)
            else clusters.push([b])
          }
          return (
            <div key={d} className={'column ' + (d === today ? 'today' : '')}>
              {hours.map((h) => (
                <button
                  className="slot"
                  tabIndex={-1}
                  key={h}
                  aria-label={'Nuovo ' + label(d) + ' ' + clock(h * 60)}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    const part = Math.max(0, Math.min(3, Math.floor(((e.clientY - r.top) * 4) / r.height)))
                    create(d, clock(h * 60 + part * 15))
                  }}
                >
                  <Icon name="plus" size={16} />
                </button>
              ))}
              {clusters.map((group) => {
                const b = group[0],
                  from = minutes(b.time),
                  multi = group.length > 1
                const conflict = group.some(
                  (x, i) => i > 0 && minutes(x.time) < Math.max(...group.slice(0, i).map(end)),
                )
                const duration = Math.max(...group.map(end)) - from
                const compact = (duration * hourHeight) / 60 < 69
                const roomy = (duration * hourHeight) / 60 >= 100
                const mixed = new Set(list(d).map((x) => x.studioId)).size > 1
                return (
                  <button
                    key={b.id}
                    className={
                      'event ' +
                      (multi ? 'multi ' : '') +
                      (compact ? 'compact ' : '') +
                      (conflict ? 'conflict ' : '') +
                      (roomy ? 'roomy' : '')
                    }
                    data-studio={b.studioId}
                    aria-label={group
                      .map(
                        (x) =>
                          label(d) +
                          ' ' +
                          x.time +
                          ' ' +
                          identity(x) +
                          ' ' +
                          studio(x.studioId) +
                          ' ' +
                          statuses[x.status] +
                          (person(x).warning ? ' Avvertenza clinica' : ''),
                      )
                      .join(', ')}
                    aria-pressed={side && group.includes(current!)}
                    style={{
                      top: 'calc(var(--hour)*' + (from / 60 - first) + ')',
                      height: 'calc(var(--hour)*' + Math.max(duration, minDuration) / 60 + ' - 3px)',
                    }}
                    onClick={() => {
                      if (multi) {
                        go(d)
                        view(false)
                        pendingFocus.current = b.id
                      } else pick(b)
                    }}
                    title={group
                      .map((x) => x.time + ' ' + identity(x) + ' · ' + statuses[x.status])
                      .join('\n')}
                  >
                    <small>
                      {mixed && !multi && <Mark id={b.studioId} />}
                      {b.time}{' '}
                      {multi
                        ? ''
                        : b.status === 'previsto'
                          ? '· ' + b.durationMin + '′'
                          : b.status === 'fatto'
                            ? '✓ Fatto'
                            : '· Assente'}{' '}
                      {group.some((x) => person(x).warning) && <Icon name="alert" size={14} />}
                    </small>
                    {multi ? (
                      <>
                        <strong>
                          {group.length} {conflict ? 'sovrapposti' : 'sedute'}
                        </strong>
                        {group
                          .slice(
                            0,
                            Math.min(
                              4,
                              Math.max(
                                0,
                                Math.floor(
                                  ((duration * hourHeight) / 60 - 56) /
                                    ((duration * hourHeight) / 60 > 200 ? 42 : 21),
                                ),
                              ),
                            ),
                          )
                          .map((x) => (
                            <span className={(duration * hourHeight) / 60 > 200 ? 'whole' : ''} key={x.id}>
                              {mixed && <Mark id={x.studioId} />} {x.time} {identity(x)}
                            </span>
                          ))}
                      </>
                    ) : (
                      <>
                        <strong>{identity(b)}</strong>
                        {duration >= 90 && <span>{treatment(b)}</span>}
                      </>
                    )}
                  </button>
                )
              })}
              {d === today && (
                <div className="now" style={{ top: 'calc(var(--hour)*' + (10.25 - first) + ')' }}></div>
              )}
            </div>
          )
        })}
      </div>
      <div className="rest">
        {days
          .filter((d) => !columns.includes(d))
          .map((d) => (
            <button
              key={d}
              onClick={() => {
                go(d)
                view(false)
              }}
            >
              {fmt(d, { weekday: 'short', day: 'numeric' })} · Libero
            </button>
          ))}
      </div>
    </section>
  )
  return (
    <main className="agenda" data-theme={dark ? 'dark' : 'light'} style={colors}>
      {wide && (
        <aside className="rail">
          <Wordmark />
          <nav>
            <a href="?oggi=c">
              <Icon name="today" />
              Oggi
            </a>
            <b>
              <Icon name="calendar" />
              Agenda
            </b>
          </nav>
          <h3>Studi</h3>
          {['', ...studios.map((s) => s.id)].map((id) => (
            <button
              key={id}
              aria-pressed={filter === id}
              onClick={() => {
                setFilter(id)
                select('')
              }}
            >
              {id ? <Mark id={id} /> : <Icon name="bag" />}
              {studio(id) || 'Tutti gli studi'}
              {filter === id && <Icon name="check" size={16} />}
            </button>
          ))}
          <footer>
            {toggle}
            <a href="?section=type">← Laboratorio</a>
          </footer>
        </aside>
      )}
      <div className="desk">
        <header>
          <div className="between">
            <h1>Agenda</h1>
            {!wide && toggle}
            {width >= 760 && add}
          </div>
          <div className="bar">
            <h2>
              {week
                ? fmt(start, {
                    day: 'numeric',
                    ...(start.slice(5, 7) !== days[6].slice(5, 7) ? { month: 'short' } : {}),
                  }) +
                  ' – ' +
                  fmt(days[6], { day: 'numeric', month: 'long', year: 'numeric' })
                : label(date)}
            </h2>
            {controls}
            {width >= 760 && modes}
          </div>
          {!wide && (
            <div className="between">
              {width < 760 && modes}
              {studioPicker}
            </div>
          )}
        </header>
        {!grid && week && (
          <>
            <div className="strip">{days.map(dayKey)}</div>
            {overview}
          </>
        )}
        <div className="body">
          {grid ? timeline : daily}
          {side && (
            <aside className="context">
              {inspector || (
                <>
                  <h2>{label(date)}</h2>
                  <p>{summary(list(date))}</p>
                  <button onClick={() => create()}>
                    <Icon name="plus" />
                    Nuova seduta
                  </button>
                </>
              )}
              {grid && overview}
            </aside>
          )}
        </div>
        {grid && !side && overview}
        {width < 760 && <MobileNav create={() => create()} items={items} dark={dark} />}
      </div>
      {!side && peek && inspector && <Sheet close={() => show(false)}>{inspector}</Sheet>}
      {draft && (
        <Editor
          initial={draft}
          items={items}
          close={() => edit(undefined)}
          save={save}
          remove={() => {
            setItems(items.filter((b) => b.id !== draft.id))
            edit(undefined)
            select('')
          }}
        />
      )}
    </main>
  )
}
