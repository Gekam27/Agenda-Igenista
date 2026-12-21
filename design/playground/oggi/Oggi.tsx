import { bookingContext, chairVisits, schedule as chairSchedule } from '../chair/booking'
import { enterSeat, localDate } from '../chair/context'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { palette } from '../specimens'
import {
  cap,
  chairDay,
  dateOf,
  dateTitle,
  end,
  formatDate,
  minutes,
  now,
  owner,
  prior,
  reminder,
  studio,
  today,
  tomorrow,
  type Visit,
} from './day'
import { Icon, Twig, Wordmark } from './Icon'
import './oggi.css'
import './clinical.css'

const tabs = { Oggi: 'today', Agenda: 'calendar', Pazienti: 'people', Recap: 'chart', Altro: 'more' } as const
const initials = (v: Visit) =>
  v.name
    .split(' ')
    .map((s) => s[0])
    .slice(0, 2)
    .join('')
type Panel =
  | 'Appuntamento'
  | 'Nuovo appuntamento'
  | 'Sposta o modifica'
  | 'In poltrona'
  | 'Note della seduta'
  | 'Scheda paziente'
  | 'Scadenze di lavoro'
  | 'Esporta giornata'
  | 'Ascolta il giornale'
  | 'Annulla appuntamento'
  | keyof typeof tabs

function Warning({ visit }: { visit: Visit }) {
  return (
    visit.warning && (
      <span className="warning" role="note">
        <Icon name="alert" size={17} />
        {visit.warning}
      </span>
    )
  )
}
function Info({ visit: v }: { visit: Visit }) {
  return (
    <div className="patient-info">
      <p>
        {v.age ? v.age + ' anni · ' : ''}
        {v.count ? v.count + ' visite precedenti' : 'Nuovo paziente'}
      </p>
      <Warning visit={v} />
      {v.last && (
        <div className="previous">
          <strong>Ultima visita · {prior(v)}</strong>
          {v.note && <p>{v.note}</p>}
        </div>
      )}
    </div>
  )
}

function Week({ offset, go }: { offset: number; go: (day: number) => void }) {
  const start = Math.floor(offset / 7) * 7
  return (
    <div className="week">
      {Array.from({ length: 7 }, (_, i) => {
        const date = dateOf(start + i)
        return (
          <button
            key={i}
            aria-label={dateTitle(start + i)}
            aria-pressed={offset === start + i}
            onClick={() => go(start + i)}
          >
            {['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'][i]}
            <b>{date.getUTCDate()}</b>
          </button>
        )
      })}
    </div>
  )
}

export function Oggi({ variant, dark }: { variant: 'a' | 'b' | 'c'; dark: boolean }) {
  const clinical = variant === 'c'
  const [wide, setWide] = useState(() => matchMedia('(min-width:768px)').matches)
  useEffect(() => {
    if (!clinical) return
    const media = matchMedia('(min-width:768px)')
    const update = () => setWide(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [clinical])
  const inspect = clinical && wide
  const a = variant === 'a' || (clinical && !wide)
  const [week, setWeek] = useState(false)
  const base = chairDay ? 2 : 0
  const [offset, setOffset] = useState(base)
  const [days, setDays] = useState<Record<number, Visit[]>>((): Record<number, Visit[]> =>
    chairDay ? { 2: chairVisits() } : { 0: today, 1: tomorrow },
  )
  const [checks, setChecks] = useState<string[]>([])
  const [selected, setSelected] = useState('')
  const [panel, setPanel] = useState<Panel>()
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [revision, setRevision] = useState(0)
  const modal = useRef<HTMLDialogElement>(null)
  const visits = days[offset] ?? []
  const active = visits.filter((v) => v.status !== 'annullato')
  const cancelled = visits.filter((v) => v.status === 'annullato')
  const next = offset === base ? active.find((v) => !v.status && end(v) > now) : undefined
  const visit = active.find((v) => v.id === selected) ?? next ?? active[0]
  const tasks = active.filter((v) => v.task)
  const remaining = tasks.filter((v) => !checks.includes(offset + v.id))
  const upcoming = Object.keys(days)
    .map(Number)
    .sort((a, b) => a - b)
    .find((d) => d > offset && days[d].some((v) => v.status !== 'annullato'))
  const later = upcoming !== undefined ? days[upcoming].filter((v) => v.status !== 'annullato') : []
  const summary = active.length
    ? active.length +
      (active.length === 1 ? ' paziente' : ' pazienti') +
      ' · ' +
      active[0].time +
      ' – ' +
      active.map(end).sort().at(-1)
    : 'Nessun appuntamento'
  const brief = [
    dateTitle(offset),
    studio.name,
    summary,
    ...active.map((v) => [v.time, v.name, v.treatment, v.warning, v.task].filter(Boolean).join(', ')),
  ].join('. ')
  const tokens = Object.fromEntries(
    Object.entries(palette).map(([name, values]) => ['--' + name, values[dark ? 1 : 0]]),
  ) as CSSProperties

  function stop() {
    if (playing) window.speechSynthesis?.cancel()
    setPlaying(false)
  }
  useEffect(() => {
    if (playing) return () => window.speechSynthesis?.cancel()
  }, [playing])
  function listen() {
    if (playing) return stop()
    // Solo voci locali. Il testo resta leggibile se sul dispositivo non è presente una voce italiana.
    const voice = window.speechSynthesis?.getVoices().find((v) => v.localService && v.lang.startsWith('it'))
    if (!voice) return open('Ascolta il giornale')
    const speech = new SpeechSynthesisUtterance(brief)
    speech.voice = voice
    speech.onend = () => setPlaying(false)
    speech.onerror = () => setPlaying(false)
    setPlaying(true)
    window.speechSynthesis.speak(speech)
  }
  function close() {
    modal.current?.close()
    setPanel(undefined)
    setError('')
  }
  function go(day: number) {
    stop()
    close()
    setSelected('')
    setExpanded(false)
    setWeek(false)
    setOffset(day)
    window.scrollTo(0, 0)
  }
  function open(p: Panel, v?: Visit) {
    if (chairDay && p === 'In poltrona' && v) {
      const booking = chairSchedule.find((b) => b.id === v.id)
      const known = booking && bookingContext(booking)
      stop()
      close()
      const patient =
        known?.name === v.name
          ? known
          : {
              id: 'oggi-' + v.id,
              name: v.name,
              birth: '',
              studio: 'Porta Venezia',
              warning: 'Identità da verificare',
              allergy: '',
              previous: '',
              memo: '',
              appointment: v.id,
            }
      enterSeat(
        {
          ...patient,
          time: v.time,
          treatment: v.treatment,
          date: localDate(dateOf(offset).toISOString().slice(0, 10)),
        },
        dark,
      )
      return
    }
    if (v) setSelected(v.id)
    setError('')
    setPanel(p)
    if (!modal.current?.open) modal.current?.showModal()
    requestAnimationFrame(() =>
      modal.current?.querySelector<HTMLButtonElement>('.dialog-title button')?.focus(),
    )
  }
  function save(v: Visit) {
    stop()
    const rows = [...visits.filter((row) => row.id !== v.id), v].sort((a, b) => a.time.localeCompare(b.time))
    setDays({ ...days, [offset]: rows })
    setSelected('')
    close()
  }
  function status(state: Visit['status']) {
    if (visit) save({ ...visit, status: state })
  }

  const nav = (
    <nav aria-label="Navigazione principale">
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map((label) => (
        <button
          key={label}
          aria-current={label === 'Oggi' ? 'page' : undefined}
          onClick={() => (label === 'Oggi' ? go(base) : open(label))}
        >
          <Icon name={tabs[label]} />
          {label}
        </button>
      ))}
    </nav>
  )
  const audio = (
    <button className="audio" aria-pressed={playing} onClick={listen}>
      <Icon name="audio" size={19} />
      {playing ? 'Ferma' : 'Ascolta'}
      <span> il giornale</span>
    </button>
  )
  const arrows = (
    <div className="arrows">
      <button aria-label="Giorno prima" onClick={() => go(offset - 1)}>
        <Icon name="left" size={18} />
      </button>
      {offset !== base && <button onClick={() => go(base)}>Oggi</button>}
      <button aria-label="Giorno dopo" onClick={() => go(offset + 1)}>
        <Icon name="right" size={18} />
      </button>
    </div>
  )
  const workplace = (
    <button className="workplace" onClick={() => open('Agenda')}>
      <span className="marker">{studio.number}</span>
      <span>
        {studio.name}
        <small>{studio.address}</small>
      </span>
    </button>
  )
  const heading = (
    <div className="title">
      <div className="greeting">
        {offset === base ? 'Buongiorno, ' + owner : offset === base + 1 ? 'Domani' : 'Il giornale'}
      </div>
      <div className="headline">
        <h1>{dateTitle(offset)}</h1>
        {arrows}
      </div>
      <div className="summary">
        {summary}
        {clinical && !wide && (
          <button
            aria-expanded={week}
            onClick={() => {
              setExpanded(false)
              setWeek(!week)
            }}
          >
            <Icon name="calendar" size={16} />
            Settimana
            <Icon name="down" size={14} />
          </button>
        )}
      </div>
    </div>
  )
  const prep = tasks.length > 0 && (
    <div className="prep">
      <button
        className="prep-button"
        aria-expanded={expanded}
        onClick={() => {
          setWeek(false)
          setExpanded(!expanded)
        }}
      >
        <Icon name="prep" />
        <span className="prep-text">
          <strong>Da preparare</strong>
          {!expanded && remaining[0] && (
            <small>
              {remaining[0].time} · {remaining[0].task}
            </small>
          )}
        </span>
        <span>
          {tasks.length - remaining.length} di {tasks.length}
        </span>
        <Icon name="down" size={17} />
      </button>
      <div className="prep-title">
        <h2>Da preparare</h2>
        <span>
          {tasks.length - remaining.length} di {tasks.length}
        </span>
      </div>
      <div className="tasks" data-expanded={expanded}>
        {tasks.map((v) => (
          <label key={v.id}>
            <input
              type="checkbox"
              checked={checks.includes(offset + v.id)}
              onChange={(e) =>
                setChecks(
                  e.target.checked ? [...checks, offset + v.id] : checks.filter((id) => id !== offset + v.id),
                )
              }
            />
            <span>
              {clinical ? <span>{v.task}</span> : v.task}
              <small>
                {v.time} · {v.name}
              </small>
            </span>
          </label>
        ))}
      </div>
    </div>
  )
  const more = (
    <div className="extras">
      {offset === base && (
        <section>
          <h2>Scadenze di lavoro</h2>
          <button onClick={() => open('Scadenze di lavoro')}>
            <span>
              {reminder}
              <small>Venerdì 18 dicembre · Tra 4 giorni</small>
            </span>
            <Icon name="right" size={17} />
          </button>
        </section>
      )}
      {upcoming !== undefined && (
        <section>
          <h2>{upcoming === offset + 1 ? 'Domani' : 'Prossimo giorno'}</h2>
          <button onClick={() => go(upcoming)}>
            <span>
              {cap(formatDate(dateOf(upcoming), { weekday: 'long', day: 'numeric', month: 'long' }))}
              <small>
                {later.length} {later.length === 1 ? 'paziente' : 'pazienti'} dalle {later[0].time}
              </small>
            </span>
            <Icon name="arrow" size={18} />
          </button>
        </section>
      )}
      {!!active.length && (
        <button className="export" onClick={() => open('Esporta giornata')}>
          Esporta per la tua AI
          <Icon name="right" size={16} />
        </button>
      )}
    </div>
  )
  const add = (
    <button className="add" onClick={() => open('Nuovo appuntamento')}>
      <Icon name="plus" size={18} />
      Aggiungi
    </button>
  )
  function actions(v: Visit) {
    return (
      <div className="actions">
        <button className="primary" onClick={() => open('In poltrona', v)}>
          In poltrona
          <Icon name="arrow" size={18} />
        </button>
        <button className="secondary" onClick={() => open('Note della seduta', v)}>
          <Icon name="edit" size={17} />
          {v.status === 'fatto' ? 'Apri note' : 'Scrivi note'}
        </button>
      </div>
    )
  }
  const focusVisit = inspect ? visit : next
  const schedule = (
    <section className="schedule" aria-label="La giornata">
      <div className="schedule-title">
        <h2>{a ? 'La giornata' : 'Appuntamenti'}</h2>
        {add}
      </div>
      {!active.length && (
        <div className="empty">
          <p>Nessun appuntamento in questa giornata.</p>
          <button className="primary" onClick={() => open('Nuovo appuntamento')}>
            Nuovo appuntamento
          </button>
        </div>
      )}
      {active.map((v, i) => {
        const prev = active[i - 1]
        const pause = prev && minutes(v.time) - minutes(end(prev)) >= 60
        const isNext = v === next
        const countdown = minutes(v.time) - minutes(now)
        const imminent = isNext && countdown <= 120
        const timing = imminent && (
          <span className="when">{countdown > 0 ? 'Tra ' + countdown + ' min' : 'Adesso'}</span>
        )
        return (
          <div key={v.id}>
            {pause && (
              <div className="pause">
                <time>{end(prev)}</time>
                <span>
                  <Icon name="coffee" size={16} />
                  Pausa fino alle {v.time}
                </span>
              </div>
            )}
            <article className={'row' + (isNext ? ' current' : '')}>
              <button
                className="row-head"
                aria-pressed={inspect ? v === focusVisit : undefined}
                onClick={() => {
                  if (!inspect) return open('Appuntamento', v)
                  setSelected(v.id)
                  const pane = document.querySelector('.inspector')
                  if (pane && pane.getBoundingClientRect().top < 0) pane.scrollIntoView({ block: 'nearest' })
                }}
              >
                <span className="time">
                  <time>{v.time}</time>
                  <small>{v.duration} min</small>
                  {!a && timing}
                </span>
                {variant === 'b' && (
                  <span className="initials" aria-hidden="true">
                    {initials(v)}
                  </span>
                )}
                <span className="person">
                  {a && timing}
                  <strong>
                    {v.name}
                    {variant === 'b' && isNext && v.warning && (
                      <span className="flag" aria-label={v.warning} role="img">
                        <Icon name="alert" size={16} />
                      </span>
                    )}
                  </strong>
                  <span>{v.treatment}</span>
                  {(inspect || !isNext) && <Warning visit={v} />}
                  {v.status && <small>{v.status === 'fatto' ? 'Fatta' : 'Non presentato'}</small>}
                </span>
                <Icon name="right" size={17} />
              </button>
              {isNext && (
                <div className="inline-detail">
                  <Info visit={v} />
                  {actions(v)}
                </div>
              )}
              {!isNext && v.status === 'fatto' && (
                <button className="saved" onClick={() => open('Note della seduta', v)}>
                  Apri note
                </button>
              )}
            </article>
          </div>
        )
      })}
      {!!cancelled.length && (
        <p className="cancelled">Annullati · {cancelled.map((v) => v.time).join(', ')}</p>
      )}
    </section>
  )
  const nextPanel = focusVisit && (
    <section className="next-panel">
      <div className="next-label">
        {focusVisit === next ? 'Prossima seduta' : 'Seduta selezionata'}
        <span>
          {focusVisit.time} – {end(focusVisit)}
        </span>
      </div>
      <button className="detail-name" onClick={() => open('Appuntamento', focusVisit)}>
        {focusVisit.name}
        <Icon name="right" size={18} />
      </button>
      <p>{focusVisit.treatment}</p>
      <Info visit={focusVisit} />
      {actions(focusVisit)}
      {inspect && (
        <div className="tools">
          <button onClick={() => open('Scheda paziente', focusVisit)}>Scheda paziente</button>
          <button onClick={() => open('Appuntamento', focusVisit)}>
            Gestisci seduta
            <Icon name="more" size={16} />
          </button>
        </div>
      )}
    </section>
  )
  return (
    <div
      className={'oggi ' + (clinical ? (wide ? 'b c' : 'a c') : variant)}
      style={tokens}
      data-theme={dark ? 'dark' : 'light'}
    >
      <div className="shell">
        <div className="navigation">
          <Wordmark />
          {nav}
          {!a && workplace}
          {audio}
        </div>
        <div className="page">
          <header>
            {a && !clinical && <Twig />}
            {heading}
            {audio}
            {(!a || week) && <Week offset={offset} go={go} />}
            {workplace}
          </header>
          <div className="workspace">
            <div className="briefing">
              {a && workplace}
              {prep}
            </div>
            {schedule}
            {!a && (
              <div className="inspector" aria-live={inspect ? 'polite' : undefined}>
                {nextPanel}
              </div>
            )}
            {more}
          </div>
        </div>
      </div>
      <dialog
        className={
          clinical &&
          ['In poltrona', 'Note della seduta', 'Sposta o modifica', 'Nuovo appuntamento'].includes(
            panel ?? '',
          )
            ? 'editor'
            : undefined
        }
        aria-labelledby="modal-heading"
        ref={modal}
        onCancel={() => setPanel(undefined)}
        onClick={(e) => {
          if (e.target === e.currentTarget) close()
        }}
      >
        <div className="dialog-content" key={panel}>
          <div className="dialog-title">
            <h2 id="modal-heading">{panel}</h2>
            <button aria-label="Chiudi" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          {visit &&
            panel &&
            [
              'Appuntamento',
              'In poltrona',
              'Scheda paziente',
              'Note della seduta',
              'Annulla appuntamento',
            ].includes(panel) && (
              <>
                <p>
                  {visit.time} – {end(visit)} · {studio.name}
                </p>
                <h3>{visit.name}</h3>
                <p>{visit.treatment}</p>
                <Info visit={visit} />
              </>
            )}
          {panel === 'Appuntamento' && visit && (
            <>
              {actions(visit)}
              <button onClick={() => open('Scheda paziente')}>Apri la scheda del paziente</button>
              <button onClick={() => open('Sposta o modifica')}>Sposta o modifica</button>
              <button onClick={() => status(visit.status === 'assente' ? undefined : 'assente')}>
                {visit.status === 'assente' ? 'Torna previsto' : 'Non presentato'}
              </button>
              <button className="danger" onClick={() => open('Annulla appuntamento')}>
                Annulla appuntamento
              </button>
            </>
          )}
          {panel === 'Annulla appuntamento' && (
            <button className="danger" onClick={() => status('annullato')}>
              Conferma annullamento
            </button>
          )}
          {visit &&
            (panel === 'In poltrona' || panel === 'Note della seduta' || panel === 'Scheda paziente') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  save({ ...visit, status: 'fatto', memo: String(new FormData(e.currentTarget).get('memo')) })
                }}
              >
                {panel !== 'Scheda paziente' && (
                  <>
                    <label>
                      Note della seduta
                      <textarea
                        rows={4}
                        name="memo"
                        defaultValue={visit.memo}
                        placeholder="Solo dati di fantasia"
                      />
                    </label>
                    <button className="primary">
                      {visit.status === 'fatto' ? 'Salva note' : 'Salva e concludi'}
                    </button>
                  </>
                )}
                {panel === 'Scheda paziente' && (
                  <button type="button" className="secondary" onClick={() => open('Note della seduta')}>
                    Apri note della seduta
                  </button>
                )}
              </form>
            )}
          {(panel === 'Nuovo appuntamento' || panel === 'Sposta o modifica') && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const fields = new FormData(e.currentTarget)
                const edit = panel === 'Sposta o modifica' ? visit : undefined
                const row = {
                  ...(edit ?? { id: 'demo-' + revision, count: 0, age: undefined }),
                  name: String(fields.get('name')).trim(),
                  treatment: String(fields.get('treatment')).trim(),
                  time: String(fields.get('time')),
                  duration: Number(fields.get('duration')),
                }
                if (chairDay && edit && edit.name !== row.name)
                  return setError('Per cambiare persona crea un appuntamento distinto.')
                if (!row.name || !row.treatment || minutes(row.time) + row.duration >= 1440)
                  return setError('Controlla i campi e la fine della seduta.')
                if (active.some((v) => v.id !== row.id && row.time < end(v) && end(row) > v.time))
                  return setError('Orario già occupato. Prova un altro orario.')
                setRevision(revision + 1)
                save(row)
              }}
            >
              <p>
                {dateTitle(offset)} · {studio.name}
              </p>
              <label>
                Nome e cognome
                <input
                  required
                  name="name"
                  defaultValue={panel === 'Sposta o modifica' ? visit?.name : ''}
                  placeholder="Solo nomi inventati"
                />
              </label>
              <label>
                Seduta
                <input
                  required
                  name="treatment"
                  defaultValue={panel === 'Sposta o modifica' ? visit?.treatment : 'Igiene professionale'}
                />
              </label>
              <label>
                Ora
                <input
                  required
                  name="time"
                  type="time"
                  defaultValue={panel === 'Sposta o modifica' ? visit?.time : '18:00'}
                />
              </label>
              <label>
                Durata in minuti
                <input
                  required
                  name="duration"
                  type="number"
                  min="5"
                  max="240"
                  defaultValue={panel === 'Sposta o modifica' ? visit?.duration : 45}
                />
              </label>
              {error && <p role="alert">{error}</p>}
              <button className="primary">Salva appuntamento</button>
            </form>
          )}
          {(panel === 'Agenda' || panel === 'Pazienti') && (
            <>
              {panel === 'Agenda' && (
                <>
                  <p>{dateTitle(offset)}</p>
                  <Week offset={offset} go={go} />
                </>
              )}
              {active.map((v) => (
                <button
                  key={v.id}
                  onClick={() => open(panel === 'Agenda' ? 'Appuntamento' : 'Scheda paziente', v)}
                >
                  {v.time} · {v.name}
                </button>
              ))}
            </>
          )}
          {panel === 'Scadenze di lavoro' && <p>{reminder} · 18 dicembre 2026</p>}
          {panel === 'Recap' && (
            <p>
              {dateTitle(offset)} · {active.filter((v) => v.status === 'fatto').length} sedute concluse su{' '}
              {active.length}.
            </p>
          )}
          {panel === 'Altro' && (
            <>
              <button onClick={() => open('Scadenze di lavoro')}>Scadenze di lavoro</button>
              <button onClick={() => open('Esporta giornata')}>Esporta per la tua AI</button>
              <a target="_top" href="?oggi=compare">
                Confronta i concept
              </a>
              <a target="_top" href="?section=type">
                Torna al laboratorio
              </a>
            </>
          )}
          {panel === 'Ascolta il giornale' && (
            <>
              <p>Voce italiana locale non disponibile. Riepilogo testuale</p>
              <p>{brief}</p>
            </>
          )}
          {panel === 'Esporta giornata' && (
            <>
              <p>Anteprima anonima · nessun invio</p>
              {active.map((v) => (
                <p key={v.id}>
                  {v.time} · {v.treatment} · {v.duration} min
                </p>
              ))}
            </>
          )}
          <small className="demo">Simulazione · Solo dati di fantasia, senza salvataggio permanente.</small>
        </div>
      </dialog>
    </div>
  )
}
