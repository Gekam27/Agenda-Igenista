import { ConflictNotice } from './Conflicts'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import type { AppointmentStatus } from '../data/types'
import {
  addMinutes,
  addDays,
  ageAt,
  capitalize,
  formatDate,
  formatLong,
  startOfWeek,
  weekdayOf,
  weekdayShort,
  nowHHmm,
  numberWord,
  toMinutes,
  today,
  displayTime as T,
  localDay,
} from '../domain/dates'
import { briefMinutes, buildBriefText } from '../domain/brief'
import { speak, speechAvailable } from '../ui/speech'
import { buildGiornale, nextWorkingDay, type Giornale, type GiornaleItem } from '../domain/giornale'
import { fullName } from '../domain/patients'
import { AiNotes } from '../ui/AiNotes'
import { WorkReminders } from '../ui/WorkReminders'
import { chairPath } from '../ui/chairPath'
import './calendar/oggi.css'
import { Empty, Sheet, useToast } from '../ui/Feedback'
import { STATUS_LABEL } from '../ui/format'
import { errorMessage, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { StudioBadge } from '../ui/studio'

import { notesAsText } from '../domain/tidyNotes'

function headline(g: Giornale): string {
  if (!g.count) return 'Nessun appuntamento.'
  const who = `${numberWord(g.count)} ${g.count === 1 ? 'paziente' : 'pazienti'}`
  const where =
    g.studios.length === 1
      ? `allo ${g.studios[0].studio?.name ?? 'studio'}`
      : `tra ${g.studios.map((s) => s.studio?.name ?? 'studio').join(' e ')}`
  return `${who} ${where}, dalle ${T(g.firstTime)} alle ${T(g.endTime)}.`
}

/** Un saluto calmo in cima al giornale, secondo l'ora. */
function greeting(now: string, name?: string): string {
  const h = Number(now.slice(0, 2))
  const g = h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera'
  return name?.trim() ? `${g}, ${name.trim()}.` : `${g}.`
}

/**
 * Spunte del "da preparare": restano sul telefono, solo id (nessun dato clinico). La chiave è della voce e non
 * della posizione: aggiungendo un appuntamento la spunta non passa a un altro paziente.
 */
function usePrepChecks(date: string) {
  const key = `prep:${date}`
  const [checked, setChecked] = useState<string[]>(() =>
    // Le spunte di prima erano numeri di posizione: non si sa più a chi si riferissero.
    (JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[]).filter((x) => typeof x === 'string'),
  )

  const toggle = (i: string) => {
    const next = checked.includes(i) ? checked.filter((x) => x !== i) : [...checked, i]
    setChecked(next)
    localStorage.setItem(key, JSON.stringify(next))
  }
  return { checked, toggle }
}

/** La pagina "giornale" di un giorno. Senza parametro è oggi. */
export function Oggi() {
  const { date: param } = useParams()
  const [now, setNow] = useState(() => nowHHmm())
  useEffect(() => {
    const t = setInterval(() => setNow(nowHHmm()), 60_000)
    return () => clearInterval(t)
  }, [])

  const date = param ?? today()
  return <Journal key={date} date={date} now={now} />
}
function Journal({ date, now }: { date: string; now: string }) {
  const isToday = date === today()
  const navigate = useNavigate()
  const { data: g, error } = useQuery(() => buildGiornale(store, date), [date])
  const { data: next } = useQuery(() => nextWorkingDay(store, date), [date])
  const { data: studiosCount } = useQuery(async () => (await store.studios.list()).length, [])
  const { data: settings } = useQuery(() => store.settings.get(), [])

  const [chosen, select] = useState('')
  const [management, manage] = useState(false)
  const [wide, setWide] = useState(() => window.innerWidth >= 768)
  useEffect(() => {
    const resize = () => setWide(window.innerWidth >= 768)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  const prep = usePrepChecks(date)
  // "Più tardi": il promemoria del backup torna dopo 3 giorni.
  const [backupLater, setBackupLater] = useState(() => localStorage.getItem('backup-later') ?? '')
  const backupSnoozed = !!backupLater && addDays(backupLater, 3) > today()
  if (error)
    return (
      <main className="page">
        <p role="alert">Impossibile leggere la giornata.</p>
        <Link to="/agenda">Apri Agenda</Link>
      </main>
    )
  if (!g || g.date !== date) return <main className="page" aria-busy="true" />

  const backupDays = settings?.lastBackupAt
    ? Math.floor((Date.parse(today()) - Date.parse(localDay(settings.lastBackupAt))) / 864e5)
    : Infinity
  const showBackupReminder = (studiosCount ?? 0) > 0 && backupDays >= 7 && !backupSnoozed
  const names = new Map<string, Set<string>>()
  for (const { patient } of g.items) {
    if (!patient) continue
    const name = fullName(patient).toLocaleLowerCase('it')
    const ids = names.get(name) ?? new Set<string>()
    ids.add(patient.id)
    names.set(name, ids)
  }
  const nextId = isToday
    ? g.items.find((it) => it.appointment.status === 'previsto' && it.endTime > now)?.appointment.id
    : undefined
  const single = g.studios.length === 1 ? g.studios[0].studio : undefined
  // Solo cose da preparare: gli avvisi clinici restano nella card dell'appuntamento.
  const prepItems = g.items.flatMap((it) =>
    it.toPrepare.map((t, i) => ({
      t,
      key: it.prepareKeys[i],
      who: `${it.patient ? fullName(it.patient) : 'Paziente'} · ${T(it.appointment.time)}`,
    })),
  )

  const days = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(date), i))
  const week = (
    <nav className="nc-week" aria-label="Settimana">
      {days.map((d) => (
        <Link aria-current={d === date ? 'date' : undefined} key={d} to={'/giorno/' + d}>
          {weekdayShort(weekdayOf(d))}
          <b>{Number(d.slice(-2))}</b>
        </Link>
      ))}
    </nav>
  )
  const current =
    g.items.find((it) => it.appointment.id === chosen) ??
    g.items.find((it) => it.appointment.id === nextId) ??
    g.items[0]
  const visit = (it: GiornaleItem) =>
    navigate(`/pazienti/${it.appointment.patientId}/visita?appt=${it.appointment.id}`)
  const pending = prepItems.find((p) => !prep.checked.includes(p.key))
  const preparation = prepItems.length > 0 && (
    <details key={String(wide)} open={wide} className="nc-prep">
      <summary>
        <Icon name="preparare" size={18} />
        <span className="grow">
          Da preparare
          {!wide && pending && (
            <small>
              {pending.who.split(' · ').at(-1)} · {pending.t}
            </small>
          )}
        </span>
        <span className="muted">
          {prepItems.filter((p) => prep.checked.includes(p.key)).length} di {prepItems.length}
        </span>
        <Icon name="giu" size={16} />
      </summary>
      {prepItems.map((p) => (
        <label key={p.key} className={`prep-item${prep.checked.includes(p.key) ? ' done' : ''}`}>
          <input type="checkbox" checked={prep.checked.includes(p.key)} onChange={() => prep.toggle(p.key)} />
          <span className="stack-sm" style={{ gap: 2 }}>
            <span className="prep-text" style={{ fontWeight: 500 }}>
              {p.t}
            </span>
            <span className="muted">{p.who}</span>
          </span>
        </label>
      ))}
    </details>
  )
  return (
    <main className="page nc-today">
      <header>
        <div>
          <div className="row-between nc-hello">
            <span>
              {isToday
                ? greeting(now, settings?.userName)
                : date === addDays(today(), 1)
                  ? 'Il giornale di domani'
                  : 'Il giornale'}
            </span>
            {speechAvailable() && <ListenButton g={g} />}
          </div>
          <div className="nc-heading">
            <h1>
              {capitalize(formatLong(date))}
              {date.slice(0, 4) !== today().slice(0, 4) && ' ' + date.slice(0, 4)}
              <span className="sr-only"> · {headline(g)}</span>
            </h1>
            <Link to={'/giorno/' + addDays(date, -1)} aria-label="Giorno prima">
              <Icon name="back" />
            </Link>
            {!isToday && <Link to="/">Oggi</Link>}
            <Link to={'/giorno/' + addDays(date, 1)} aria-label="Giorno dopo">
              <Icon name="next" />
            </Link>
          </div>
          <div className="row-between">
            <p className="soft">
              {g.count
                ? g.count +
                  (g.count === 1 ? ' paziente' : ' pazienti') +
                  ' · ' +
                  T(g.firstTime) +
                  ' – ' +
                  T(g.endTime)
                : 'Nessun appuntamento'}
            </p>
            <Link className="nc-link" to={'/agenda?date=' + date}>
              <Icon name="agenda" size={16} />
              Settimana
            </Link>
          </div>
          {g.count > 0 && (
            <div className="nc-workplace">
              {g.studios.map((s, i) => (
                <div key={s.studio?.id ?? i} className="row">
                  <StudioBadge studio={s.studio} size={24} />
                  <div>
                    {s.studio?.name ?? 'Studio'}
                    {single?.address && <small>{single.address}</small>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        {wide && week}
      </header>
      {studiosCount === 0 && (
        <div className="callout callout-warning">
          <p className="callout-title">Per iniziare</p>
          <p className="small">Aggiungi gli studi in cui lavori, oppure prova l'app con dati di esempio.</p>
          <div className="row wrap">
            <Link className="btn btn-primary" to="/studi/nuovo">
              Aggiungi uno studio
            </Link>
            <Link className="btn" to="/impostazioni#demo">
              Dati di esempio
            </Link>
          </div>
        </div>
      )}

      {!wide && preparation}
      <div className="nc-workspace">
        <div>
          {g.count === 0 && studiosCount !== 0 && (
            <Empty>
              <Link className="btn btn-primary" to={`/appuntamento/nuovo?date=${date}`}>
                <Icon name="aggiungi" size={18} /> Nuovo appuntamento
              </Link>
            </Empty>
          )}

          {g.count > 0 && (
            <section className="nc-schedule" aria-label="La giornata">
              <div className="section-head">
                <h2>{wide ? 'Appuntamenti' : 'La giornata'}</h2>
                <Link className="btn btn-ghost" to={`/appuntamento/nuovo?date=${date}`}>
                  <Icon name="aggiungi" size={18} /> Aggiungi
                </Link>
              </div>
              <div>
                {g.items.map((it, i) => {
                  const prev = g.items[i - 1]
                  const gap = prev
                    ? toMinutes(it.appointment.time) -
                      Math.max(
                        ...g.items
                          .slice(0, i)
                          .map((x) => toMinutes(x.appointment.time) + x.appointment.durationMin),
                      )
                    : 0
                  const a = it.appointment
                  const isNext = a.id === nextId
                  const delta = toMinutes(a.time) - toMinutes(now)
                  return (
                    <div key={a.id}>
                      {prev && gap >= 60 && (
                        <div className="nc-pause">
                          <span>{T(addMinutes(a.time, -gap))}</span>Pausa fino alle {T(a.time)}
                        </div>
                      )}
                      <div className="day-line" data-active={wide && current === it}>
                        <div className="nc-time">
                          <p className="strong">{T(a.time)}</p>
                          <small>{a.durationMin} min</small>
                          {isNext && delta <= 120 && <b>{delta <= 0 ? 'Adesso' : 'Tra ' + delta + ' min'}</b>}
                        </div>
                        <div>
                          <button
                            className="nc-person"
                            type="button"
                            onClick={() => {
                              select(a.id)
                              manage(!wide)
                            }}
                          >
                            <p className="strong">
                              {it.patient ? fullName(it.patient) : 'Paziente eliminato'}
                            </p>
                            <Icon name="next" size={18} />
                          </button>
                          {it.patient &&
                            (names.get(fullName(it.patient).toLocaleLowerCase('it'))?.size ?? 0) > 1 && (
                              <small>
                                Omonimo ·{' '}
                                {it.patient.birthDate?.split('-').reverse().join('/') || 'nascita assente'}
                              </small>
                            )}
                          <p className="soft">
                            {it.treatment?.name ?? 'Seduta'}
                            {!single && ' · ' + (it.studio?.name ?? 'Studio')}
                          </p>
                          {a.status !== 'previsto' && (
                            <p className="nc-status">
                              {a.status === 'fatto' ? 'Fatta' : STATUS_LABEL[a.status]}{' '}
                              {a.status === 'fatto' && (
                                <button className="link-button" onClick={() => visit(it)}>
                                  note
                                </button>
                              )}
                            </p>
                          )}
                          {!wide && isNext ? (
                            <Clinical item={it} onVisit={() => visit(it)} />
                          ) : (
                            <Warnings item={it} />
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
          {g.cancelled.length > 0 && (
            <Link className="nc-link" to={'/agenda?view=giorno&date=' + date}>
              Annullati: {g.cancelled.map((a) => T(a.time)).join(', ')}
            </Link>
          )}
        </div>
        <aside>
          {wide && current && (
            <section className="nc-inspector">
              <div className="row-between">
                <strong>{current.appointment.id === nextId ? 'Prossima seduta' : 'Appuntamento'}</strong>
                {T(current.appointment.time)} – {T(current.endTime)}
              </div>
              <h2>{current.patient ? fullName(current.patient) : 'Paziente eliminato'}</h2>
              <p>
                {current.treatment?.name} · {current.studio?.name}
              </p>
              <Clinical key={current.appointment.id} item={current} onVisit={() => visit(current)} />
              <div className="row-between wrap">
                <Link className="nc-link" to={'/pazienti/' + current.appointment.patientId}>
                  Scheda paziente
                </Link>
                <button
                  className="nc-link"
                  onClick={() => {
                    select(current.appointment.id)
                    manage(true)
                  }}
                >
                  Gestisci seduta <Icon name="altro" size={18} />
                </button>
              </div>
            </section>
          )}
          {wide && preparation}
          {isToday && <WorkReminders />}
          <AiNotes date={date} items={g.items} />
          {g.count > 0 && (
            <Link
              to={`/esporta-ai?tipo=giorno&data=${date}`}
              className="sunken-link"
              style={{ ['--i' as string]: 3 }}
            >
              <span className="small">
                <span className="strong">Per la tua AI:</span> esporta la giornata per Claude, ChatGPT…
              </span>
              <Icon name="avanti" size={20} />
            </Link>
          )}

          {next && (
            <Link to={`/giorno/${next.date}`} className="sunken-link" style={{ ['--i' as string]: 4 }}>
              <div className="grow stack-sm">
                <p className="eyebrow" style={{ fontSize: 11 }}>
                  {next.date === addDays(date, 1)
                    ? `Domani · ${formatLong(next.date)}`
                    : capitalize(formatLong(next.date))}
                </p>
                <NextStudios
                  ids={next.studioIds}
                  label={`${next.count} ${next.count === 1 ? 'paziente' : 'pazienti'} dalle ${T(next.firstTime)}`}
                />
              </div>
              <Icon name="avanti" size={20} />
            </Link>
          )}

          <ConflictNotice />
          {showBackupReminder && (
            <div className="callout callout-neutral" style={{ ['--i' as string]: 5 }}>
              <p className="callout-title">
                <span style={{ color: 'var(--ink-2)', display: 'inline-flex' }}>
                  <Icon name="info" size={20} strokeWidth={2} />
                </span>
                È ora di fare il backup
              </p>
              <p className="small">
                {backupDays === Infinity
                  ? 'Non hai ancora fatto un backup.'
                  : `L'ultimo backup è di ${backupDays} giorni fa.`}{' '}
                I dati sono solo su questo telefono: se si perde, il backup è l'unica copia.
              </p>
              <div className="row" style={{ gap: 16 }}>
                <Link className="btn" to="/impostazioni#backup">
                  Fai il backup
                </Link>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    localStorage.setItem('backup-later', today())
                    setBackupLater(today())
                  }}
                >
                  Più tardi
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
      {management && current && chosen === current.appointment.id && (
        <AppointmentSheet item={current} onClose={() => manage(false)} onVisit={() => visit(current)} />
      )}
    </main>
  )
}
function Warnings({ item }: { item: GiornaleItem }) {
  return item.alerts.length > 0 ? (
    <p className="nc-risk">
      <Icon name="alert" size={16} />
      {item.alerts.join(' · ')}
    </p>
  ) : null
}
function Clinical({ item, onVisit }: { item: GiornaleItem; onVisit: () => void }) {
  const { appointment: a, patient, lastVisit } = item
  return (
    <>
      <small>
        {patient?.birthDate &&
          patient.birthDate.split('-').reverse().join('/') +
            ' · ' +
            ageAt(patient.birthDate, a.date) +
            ' anni · '}
        {!item.previousVisits
          ? 'Nuovo paziente'
          : item.previousVisits === 1
            ? '1 visita precedente'
            : item.previousVisits + ' visite precedenti'}
      </small>
      <Warnings item={item} />
      {lastVisit && (
        <div className="nc-last">
          <strong>Ultima visita · {formatDate(lastVisit.date)}</strong>
          {lastVisit.notes && <ClampedQuote text={notesAsText(lastVisit.notes)} />}
        </div>
      )}
      <div className="nc-actions">
        <Link className="btn btn-primary" to={chairPath(a)}>
          In poltrona
          <Icon name="next" size={17} />
        </Link>
        <button type="button" className="btn" onClick={onVisit}>
          <Icon name="edit" size={16} />
          {a.status === 'fatto' ? 'Apri note' : 'Segna fatta'}
        </button>
      </div>
    </>
  )
}
/** "Ascolta il giornale": te lo racconta la voce del telefono, chiamandoti per nome. */
function ListenButton({ g }: { g: Giornale }) {
  const [stop, setStop] = useState<(() => void) | null>(null)
  const [progress, setProgress] = useState<[number, number]>()
  const { data: settings } = useQuery(() => store.settings.get(), [])
  useEffect(() => () => window.speechSynthesis?.cancel(), [])
  const text = buildBriefText(g, { today: today(), now: nowHHmm(), name: settings?.userName })
  const mins = briefMinutes(text, settings?.voiceRate ?? 1)
  const toggle = () => {
    if (stop) return stop()
    // Nessun await qui: su iPhone la voce parte solo dentro il tocco.
    const s = speak(text, {
      voiceURI: settings?.voiceURI,
      rate: settings?.voiceRate,
      onProgress: (i, n) => setProgress([i, n]),
      onEnd: () => {
        setStop(null)
        setProgress(undefined)
      },
    })
    setStop(() => s)
  }
  return (
    <div className="stack-sm" style={{ gap: 4 }}>
      <button type="button" className="nc-link" onClick={toggle} aria-pressed={!!stop}>
        <Icon name={stop ? 'stop' : 'ascolta'} size={20} />
        {stop ? (
          'Ferma la lettura'
        ) : (
          <>
            Ascolta<span className="sr-only"> il giornale</span>
          </>
        )}
        {!stop && <span className="sr-only">{mins === 1 ? 'circa 1 min' : `circa ${mins} min`}</span>}
        {stop && progress && (
          <span className="small" style={{ opacity: 0.8 }}>
            {progress[0] + 1}/{progress[1]}
          </span>
        )}
      </button>
      {stop && !progress && (
        <p className="sr-only">
          Non senti niente? Su iPhone controlla che l’interruttore laterale non sia su silenzioso.
        </p>
      )}
    </div>
  )
}

function NextStudios({ ids, label }: { ids: string[]; label: string }) {
  const { data: studios } = useQuery(
    async () => (await store.studios.list({ includeArchived: true })).filter((s) => ids.includes(s.id)),
    [ids.join()],
  )
  return (
    <p className="row strong" style={{ gap: 8 }}>
      {studios?.map((s) => (
        <StudioBadge key={s.id} studio={s} />
      ))}
      {studios?.map((s) => s.name).join(' + ')} · {label}
    </p>
  )
}

function AppointmentSheet({
  item,
  onClose,
  onVisit,
}: {
  item: GiornaleItem
  onClose: () => void
  onVisit: () => void
}) {
  const toast = useToast()
  const { appointment: a, patient } = item
  const setStatus = async (s: AppointmentStatus) => {
    try {
      await store.appointments.setStatus(a.id, s)
    } catch (e) {
      return toast(errorMessage(e))
    }
    toast(`Segnato come “${STATUS_LABEL[s].toLowerCase()}”`)
    onClose()
  }
  return (
    <Sheet title={patient ? fullName(patient) : 'Appuntamento'} onClose={onClose}>
      <p className="soft">
        {capitalize(formatLong(a.date))} alle {T(a.time)} · {a.durationMin} min · {item.studio?.name} ·{' '}
        {STATUS_LABEL[a.status]}
      </p>
      <ClinicalHistory item={item} />
      {a.notes && <p className="small pre-line">{a.notes}</p>}
      <div className="stack">
        <button className="btn btn-primary btn-block" onClick={onVisit}>
          <Icon name="fatto" size={18} />{' '}
          {a.status === 'fatto' ? 'Apri le note della seduta' : 'Seduta fatta: scrivi le note'}
        </button>
        <Link className="btn btn-block" to={chairPath(a)}>
          <Icon name="igiene" size={18} /> In poltrona: inizia la seduta
        </Link>
        <Link className="btn btn-block" to={`/pazienti/${a.patientId}`}>
          Apri la scheda del paziente
        </Link>
        <div className="grid-2">
          <Link className="btn" to={`/appuntamento/${a.id}`}>
            Sposta o modifica
          </Link>
          {a.status !== 'non_presentato' ? (
            <button className="btn" onClick={() => setStatus('non_presentato')}>
              Non presentato
            </button>
          ) : (
            <button className="btn" onClick={() => setStatus('previsto')}>
              Torna “previsto”
            </button>
          )}
        </div>
        <button className="btn btn-danger" onClick={() => setStatus('annullato')}>
          Annulla appuntamento
        </button>
      </div>
    </Sheet>
  )
}

/** Le note dell'ultima visita: due righe, il resto con un tocco. */
function ClampedQuote({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 90
  if (!long) return <p className="quote">{text}</p>
  return (
    <button
      type="button"
      className={`quote${!open ? ' quote-clamp' : ''}`}
      onClick={() => setOpen((o) => !o)}
      style={{ cursor: 'pointer' }}
      aria-expanded={open}
    >
      {text}
    </button>
  )
}

function ClinicalHistory({ item }: { item: GiornaleItem }) {
  return (
    <>
      <Warnings item={item} />
      {item.patient?.birthDate && (
        <p className="muted">{item.patient.birthDate.split('-').reverse().join('/')}</p>
      )}
      {item.lastVisit && (
        <div className="nc-last">
          <strong>Ultima visita · {formatDate(item.lastVisit.date)}</strong>
          {item.lastVisit.notes && <ClampedQuote text={notesAsText(item.lastVisit.notes)} />}
        </div>
      )}
    </>
  )
}
