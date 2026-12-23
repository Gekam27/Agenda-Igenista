import { chairPath } from '../ui/chairPath'
import { useEffect, useState, useRef, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import type { Appointment as Booking } from '../data/types'
import {
  nowHHmm,
  addDays as shift,
  toMinutes as minutes,
  fromMinutes as clock,
  startOfWeek,
  today as currentDate,
} from '../domain/dates'
import { fullName, studiosForDate, findOverlaps } from '../domain/patients'
import { buildPrepare } from '../domain/giornale'
import { STATUS_LABEL as statuses } from '../ui/format'
import { studioVars, studioMark, StudioBadge } from '../ui/studio'
import { useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import './calendar/agenda.css'
const fmt = (d: string, options: Intl.DateTimeFormatOptions) =>
  new Date(d).toLocaleDateString('it-IT', { ...options, timeZone: 'UTC' })
const label = (d: string) => fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })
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

export function Agenda() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [now, setNow] = useState(() => nowHHmm())
  const today = currentDate()
  const date = valid(params.get('date') || '') ? params.get('date')! : today
  const week = params.get('view') !== 'giorno'
  const filter = params.get('studio') || ''
  const start = startOfWeek(date)
  const { data, error } = useQuery(async () => {
    const items = await store.appointments.range(start, shift(start, 6))
    const people = await store.patients.getMany([...new Set(items.map((a) => a.patientId))])
    const studios = await store.studios.list({ includeArchived: true })
    const treatments = await store.treatmentTypes.list({ includeArchived: true })
    return { items, people, studios, treatments, start }
  }, [start])
  const items = data?.start === start ? data.items : []
  const studios = data?.studios ?? []
  const fixedIds = (d: string) =>
    studiosForDate(studios, d)
      .filter((s) => !filter || s.id === filter)
      .map((s) => s.id)
  const fixed = (d: string) => fixedIds(d)[0]
  const byStudio = new Map(studios.map((s) => [s.id, s]))
  const studio = (id: string) => byStudio.get(id)?.name || 'Studio non disponibile'
  const persons = new Map(data?.people.map((p) => [p.id, p]))
  const labels = new Map(data?.treatments.map((t) => [t.id, t.name]))
  const treatment = (b: Booking) => labels.get(b.treatmentTypeId) || 'Seduta'
  function person(b: Booking) {
    const p = persons.get(b.patientId)
    return {
      name: p ? fullName(p) : 'Paziente non disponibile',
      birth: p?.birthDate || '',
      warning: buildPrepare(p, undefined, undefined, 0).alerts.join(' · '),
    }
  }
  const names = new Set<string>(),
    repeated = new Set<string>()
  const sameName = (name: string) => name.toLocaleLowerCase('it')
  for (const p of persons.values()) {
    const name = sameName(fullName(p))
    if (names.has(name)) repeated.add(name)
    names.add(name)
  }
  function identity(b: Booking) {
    const p = person(b)
    return (
      p.name +
      (repeated.has(sameName(p.name)) ? ' · ' + (p.birth.split('-').reverse().join('/') || 'nascita assente') : '')
    )
  }
  function colors(id: string) {
    const v = studioVars(byStudio.get(id))
    return { '--stripe': v.main, '--tone': v.ink, '--fill': v.soft } as CSSProperties
  }
  function change(d: string, weekly = week, studioId = filter) {
    setParams(
      { date: d, view: weekly ? 'settimana' : 'giorno', ...(studioId ? { studio: studioId } : {}) },
      { replace: true },
    )
  }
  const [width, size] = useState(innerWidth)
  const [selected, select] = useState('')
  const [expanded, expand] = useState(false)
  const pendingFocus = useRef('')
  useEffect(() => {
    if (!week && pendingFocus.current) {
      document.getElementById('visit-' + pendingFocus.current)?.focus()
      pendingFocus.current = ''
    }
  }, [week])

  const grid = week && width >= 1050
  const days = Array.from({ length: 7 }, (_, i) => shift(start, i))
  const list = (d: string, all = false) =>
    items
      .filter((b) => b.date === d && (!filter || b.studioId === filter) && (all || b.status !== 'annullato'))
      .sort((a, b) => a.time.localeCompare(b.time))
  const rows = list(date, true)

  const columns = days.filter((d, i) => i < 5 || list(d).length || fixed(d) || d === date)
  const side = (width >= 1280 && (!grid || width - 570 >= 130 * columns.length)) || (!grid && width >= 760)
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

  const showTime = minutes(now) >= first * 60 && minutes(now) < last * 60
  function go(d: string, weekly = week) {
    expand(false)
    change(d, weekly)
    select('')
  }
  function step(n: number) {
    go(shift(date, n * (week ? 7 : 1)))
  }
  function pick(b: Booking) {
    change(b.date)
    select(b.id)
  }
  function create(d = date, time = '09:00') {
    const search = new URLSearchParams({ date: d, time })
    if (filter && !byStudio.get(filter)?.archived) search.set('studio', filter)
    navigate('/appuntamento/nuovo?' + search)
  }
  useEffect(() => {
    const timer = setInterval(() => setNow(nowHHmm()), 60000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    const resize = () => size(innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        document.querySelector('dialog[open]') ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLInputElement
      )
        return
      if (e.key === 'Escape') {
        select('')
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

  if (error)
    return (
      <main className="page">
        <p role="alert">Non è stato possibile leggere gli appuntamenti.</p>
      </main>
    )
  if (!data || data.start !== start) return <main className="page" aria-busy="true" />
  const inspector = current && (
    <Details
      b={current}
      close={() => select('')}
      edit={() => navigate('/appuntamento/' + current.id)}
      patient={person(current)}
      studioName={studio(current.studioId)}
      mark={<StudioBadge studio={byStudio.get(current.studioId)} />}
      treatmentName={treatment(current)}
    />
  )
  const studioPicker = (
    <label className="filter">
      <Icon name="studio" size={18} />
      <select
        aria-label="Filtra per studio"
        value={filter}
        onChange={(e) => {
          change(date, week, e.target.value)
          select('')
        }}
      >
        <option value="">Tutti gli studi</option>
        {studios.map((s) => (
          <option key={s.id} value={s.id}>
            {studioMark(s)} · {s.name}
          </option>
        ))}
      </select>
    </label>
  )
  const add = (
    <button className="primary new" aria-label="Nuovo appuntamento" onClick={() => create()}>
      <Icon name="plus" />
      {width < 760 ? 'Nuovo' : 'Nuovo appuntamento'}
    </button>
  )
  const controls = (
    <div className="move">
      <button aria-label="Precedente" onClick={() => step(-1)}>
        <Icon name="back" />
      </button>
      <button onClick={() => go(today)}>Oggi</button>
      <button aria-label="Successivo" onClick={() => step(1)}>
        <Icon name="next" />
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
            go(date, !i)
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
    if (!places.length) places.push(...fixedIds(d))
    return (
      <button
        key={d}
        aria-label={label(d) + ', ' + summary(group) + ', ' + places.map(studio).join(' e ')}
        aria-current={d === today ? 'date' : undefined}
        aria-pressed={d === date}
        onClick={() => {
          go(d, week && !grid)
        }}
      >
        <span>{fmt(d, { weekday: 'short' })}</span>
        <b>{Number(d.slice(-2))}</b>
        {grid ? (
          <small>
            {places.length <= 2 &&
              places.map((id) => <StudioBadge key={id} size={16} studio={byStudio.get(id)} />)}{' '}
            {places.length === 1 ? studio(s) : places.length ? places.length + ' studi' : 'Libero'}
          </small>
        ) : (
          <i style={places.length === 1 ? colors(s) : undefined}>{group.length || '–'}</i>
        )}
      </button>
    )
  }
  const cancelled = rows.filter((b) => b.status === 'annullato').length
  const overview = (
    <section className="overview">
      <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
        Riepilogo settimana <Icon name="giu" size={16} />
      </button>
      {expanded &&
        days.map((d) => {
          const visits = list(d)
          const ids = [...new Set(visits.map((v) => v.studioId))]
          if (!ids.length) ids.push(...fixedIds(d))
          return (
            <button
              key={d}
              onClick={() => {
                go(d, false)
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

  const clashes = rows.filter((b) => b.status !== 'annullato' && findOverlaps(b, rows).length)
  const daily = (
    <section className="daily">
      <div className="daytitle">
        <div>
          {week && <h2>{label(date)}</h2>}
          <span>
            {summary(list(date))}
            {cancelled > 0 && ' · ' + cancelled + (cancelled === 1 ? ' annullata' : ' annullate')}
          </span>
        </div>
        <Link to={'/giorno/' + date}>
          Giornale <Icon name="next" size={16} />
        </Link>
      </div>
      {!rows.length && (
        <p>
          {fixed(date) && (!filter || filter === fixed(date))
            ? 'Giorno fisso · ' + fixedIds(date).map(studio).join(' + ')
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
              <StudioBadge studio={byStudio.get(b.studioId)} size={16} />
              {studio(b.studioId)} · {statuses[b.status]}
            </small>
            {clashes.includes(b) && (
              <span className="collision">
                <Icon name="orologio" size={15} />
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
          <Icon name="next" size={17} />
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
          {showTime && columns.includes(today) && (
            <b style={{ top: 'calc(var(--hour)*' + (minutes(now) / 60 - first) + ')' }}>{now}</b>
          )}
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
                  disabled={h >= 24}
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
                const conflict = group.some((x) => findOverlaps(x, group).length)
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
                      ...colors(b.studioId),
                      top: 'calc(var(--hour)*' + (from / 60 - first) + ')',
                      height: 'calc(var(--hour)*' + Math.max(duration, minDuration) / 60 + ' - 3px)',
                    }}
                    onClick={() => {
                      if (multi) {
                        go(d, false)
                        pendingFocus.current = b.id
                      } else pick(b)
                    }}
                    title={group
                      .map((x) => x.time + ' ' + identity(x) + ' · ' + statuses[x.status])
                      .join('\n')}
                  >
                    <small>
                      {mixed && !multi && <StudioBadge studio={byStudio.get(b.studioId)} size={16} />}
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
                              {mixed && <StudioBadge studio={byStudio.get(x.studioId)} size={15} />} {x.time}{' '}
                              {identity(x)}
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
              {showTime && d === today && (
                <div
                  className="now"
                  style={{ top: 'calc(var(--hour)*' + (minutes(now) / 60 - first) + ')' }}
                ></div>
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
                go(d, false)
              }}
            >
              {fmt(d, { weekday: 'short', day: 'numeric' })} · Libero
            </button>
          ))}
      </div>
    </section>
  )

  return (
    <main className="agenda">
      <div className="desk">
        <header>
          <div className="between">
            <h1>Agenda</h1>
            {width < 760 && add}

            {width >= 760 && (
              <div className="agenda-actions">
                {studioPicker}
                {add}
              </div>
            )}
          </div>
          <div className="period-bar">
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
          {width < 760 && (
            <div className="between">
              {modes}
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
                  <Link to={'/giorno/' + date}>Giornale del giorno</Link>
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
      </div>
      {!side && inspector && <Sheet close={() => select('')}>{inspector}</Sheet>}
    </main>
  )
}
function Details({
  b,
  edit,
  close,
  patient: p,
  studioName,
  mark,
  treatmentName,
}: {
  b: Booking
  edit: () => void
  close: () => void
  patient: { name: string; birth: string; warning: string }
  studioName: string
  mark: ReactNode
  treatmentName: string
}) {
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
        {mark}
        {studioName}
      </div>
      <strong>{treatmentName}</strong>
      {b.notes && <p className="notes">{b.notes}</p>}

      {b.status === 'previsto' && b.date === currentDate() && (
        <Link className="chair-access" to={chairPath(b)}>
          In poltrona
          <Icon name="next" />
        </Link>
      )}
      <Link to={'/pazienti/' + b.patientId}>Scheda paziente</Link>
      <button className="primary" onClick={edit}>
        <Icon name="edit" size={18} />
        Modifica appuntamento
      </button>
    </section>
  )
}
