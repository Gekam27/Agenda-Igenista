import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import type { AppointmentStatus } from '../data/types'
import {
  addDays,
  ageAt,
  capitalize,
  formatDate,
  formatLong,
  fromISODate,
  isoWeek,
  nowHHmm,
  numberWord,
  toMinutes,
  today,
  displayTime as T,
} from '../domain/dates'
import { briefMinutes, buildBriefText } from '../domain/brief'
import { speak, speechAvailable } from '../ui/speech'
import { buildGiornale, nextWorkingDay, type Giornale, type GiornaleItem } from '../domain/giornale'
import { fullName } from '../domain/patients'
import { AiNotes } from '../ui/AiNotes'
import { WorkReminders } from '../ui/WorkReminders'
import { Avatar } from '../ui/Avatar'
import { Empty, Sheet, useToast } from '../ui/Feedback'
import { STATUS_LABEL } from '../ui/format'
import { useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { StudioBadge } from '../ui/studio'
import { TreatmentChip } from '../ui/TreatmentChip'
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

/** Il cielo segue l'ora: alba la mattina, cielo chiaro di giorno, tramonto la sera. */
function skyPhase(now: string): 'mattina' | 'giorno' | 'sera' {
  const h = Number(now.slice(0, 2))
  return h < 11 ? 'mattina' : h < 17 ? 'giorno' : 'sera'
}

/** Spunte del "da preparare": restano sul telefono, solo indici (nessun dato clinico). */
function usePrepChecks(date: string) {
  const key = `prep:${date}`
  const [checked, setChecked] = useState<number[]>(() => JSON.parse(localStorage.getItem(key) ?? '[]'))
  useEffect(() => {
    setChecked(JSON.parse(localStorage.getItem(key) ?? '[]'))
  }, [key])
  const toggle = (i: number) => {
    const next = checked.includes(i) ? checked.filter((x) => x !== i) : [...checked, i]
    setChecked(next)
    localStorage.setItem(key, JSON.stringify(next))
  }
  return { checked, toggle }
}

/** La pagina "giornale" di un giorno. Senza parametro è oggi. */
export function Oggi() {
  const { date: param } = useParams()
  const date = param ?? today()
  const isToday = date === today()
  const navigate = useNavigate()
  const { data: g } = useQuery(() => buildGiornale(store, date), [date])
  const { data: next } = useQuery(() => nextWorkingDay(store, date), [date])
  const { data: studiosCount } = useQuery(async () => (await store.studios.list()).length, [])
  const { data: settings } = useQuery(() => store.settings.get(), [])
  const [selected, setSelected] = useState<GiornaleItem>()
  const prep = usePrepChecks(date)
  // "Più tardi": il promemoria del backup torna dopo 3 giorni.
  const [backupLater, setBackupLater] = useState(() => localStorage.getItem('backup-later') ?? '')
  const backupSnoozed = !!backupLater && addDays(backupLater, 3) > today()
  const [now, setNow] = useState(() => nowHHmm())
  useEffect(() => {
    const t = setInterval(() => setNow(nowHHmm()), 60_000)
    return () => clearInterval(t)
  }, [])

  if (!g) return <main className="page" aria-busy="true" />

  const backupDays = settings?.lastBackupAt ? Math.floor((Date.parse(today()) - Date.parse(settings.lastBackupAt.slice(0, 10))) / 864e5) : Infinity
  const showBackupReminder = (studiosCount ?? 0) > 0 && backupDays >= 7 && !backupSnoozed
  const nextId = isToday
    ? g.items.find((it) => it.appointment.status === 'previsto' && it.endTime > now)?.appointment.id
    : undefined
  const single = g.studios.length === 1 ? g.studios[0].studio : undefined
  // Solo cose da preparare: gli avvisi clinici restano nella card dell'appuntamento.
  const prepItems = g.items.flatMap((it) =>
    it.toPrepare.map((t) => ({ t, who: `${it.patient ? fullName(it.patient) : 'Paziente'} · ${T(it.appointment.time)}` })),
  )

  return (
    <main className="page giornale">
      <header className={`sky ${skyPhase(isToday ? now : '08:00')}`}>
        <span className="sky-sun" aria-hidden="true" />
        <svg className="sky-hills" viewBox="0 0 375 110" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 70 C70 30 140 40 200 62 S320 40 375 58 V110 H0Z" />
          <path d="M0 92 C90 62 170 70 250 86 S340 80 375 84 V110 H0Z" />
        </svg>
        <div className="sky-top">
          <p>{capitalize(formatLong(date))} · Sett. {isoWeek(date)}</p>
          <div className="row" style={{ gap: 0, marginRight: -10 }}>
            <Link className="btn btn-ghost" style={{ padding: '0 10px' }} to={`/giorno/${addDays(date, -1)}`} aria-label="Giorno prima"><Icon name="indietro" /></Link>
            {!isToday && <Link className="btn btn-ghost" style={{ padding: '0 6px' }} to="/">Oggi</Link>}
            <Link className="btn btn-ghost" style={{ padding: '0 10px' }} to={`/giorno/${addDays(date, 1)}`} aria-label="Giorno dopo"><Icon name="avanti" /></Link>
          </div>
        </div>
        <div className="sky-hello reveal" style={{ ["--i" as string]: 0 }}>
          <p>{isToday ? greeting(now, settings?.userName) : date === addDays(today(), 1) ? 'Il giornale di domani' : 'Il giornale'}</p>
          <h1>{headline(g)}</h1>
        </div>
      </header>

      {(g.count > 0 || speechAvailable()) && (
        <section className="glass-card reveal" style={{ ["--i" as string]: 1 }} aria-label="Il luogo">
          {g.count > 0 && (
            <div className="row" style={{ gap: 12 }}>
              {g.studios.map((s) => <StudioBadge key={s.studio?.id} studio={s.studio} size={30} />)}
              <div className="grow">
                <p className="strong" style={{ fontSize: 17 }}>{g.studios.map((s) => s.studio?.name ?? 'Studio').join(' + ')}</p>
                {single?.address && <p className="soft small">{single.address}</p>}
              </div>
              <Link className="btn" to={`/agenda?date=${date}`}>Agenda</Link>
            </div>
          )}
          {g.count > 0 && (
            <div className="avatar-stack">
              {g.items.slice(0, 6).map((it) => <Avatar key={it.appointment.id} patient={it.patient} size={34} />)}
              {g.items.length > 6 && <span className="muted small">+{g.items.length - 6}</span>}
            </div>
          )}
          {speechAvailable() && <ListenButton g={g} />}
        </section>
      )}

      {studiosCount === 0 && (
        <div className="callout callout-warning">
          <p className="callout-title">Per iniziare</p>
          <p className="small">Aggiungi gli studi in cui lavori, oppure prova l'app con dati di esempio.</p>
          <div className="row wrap">
            <Link className="btn btn-primary" to="/studi/nuovo">Aggiungi uno studio</Link>
            <Link className="btn" to="/impostazioni#demo">Dati di esempio</Link>
          </div>
        </div>
      )}


      {isToday && <WorkReminders />}

      {prepItems.length > 0 && (
        <section className="prep-calm reveal" style={{ ["--i" as string]: 1 }} aria-label="Da preparare">
          <div className="prep-calm-title">
            <Icon name="preparare" size={18} strokeWidth={2} />
            <span className="grow">Da preparare</span>
            <span className="small num">{prep.checked.filter((i) => i < prepItems.length).length} di {prepItems.length}</span>
          </div>
          {prepItems.map((p, i) => (
            <label key={i} className={`prep-item${prep.checked.includes(i) ? ' done' : ''}`}>
              <input type="checkbox" checked={prep.checked.includes(i)} onChange={() => prep.toggle(i)} />
              <span className="stack-sm" style={{ gap: 2 }}>
                <span className="prep-text" style={{ fontWeight: 500 }}>{p.t}</span>
                <span className="muted">{p.who}</span>
              </span>
            </label>
          ))}
        </section>
      )}

      <AiNotes date={date} items={g.items} />

      {g.count === 0 && studiosCount !== 0 && (
        <Empty>
          <Link className="btn btn-primary" to={`/appuntamento/nuovo?date=${date}`}><Icon name="aggiungi" size={18} /> Nuovo appuntamento</Link>
        </Empty>
      )}

      {g.count > 0 && (
        <section className="stack reveal" style={{ gap: 18, ["--i" as string]: 2 }} aria-label="La giornata">
          <div className="section-head">
            <h2 className="eyebrow">La giornata</h2>
            <Link className="btn btn-ghost" to={`/appuntamento/nuovo?date=${date}`}><Icon name="aggiungi" size={18} /> Aggiungi</Link>
          </div>
          <div>
            {g.items.map((it, i) => {
              const prev = g.items[i - 1]
              const gap = prev ? toMinutes(it.appointment.time) - toMinutes(prev.endTime) : 0
              return (
                <div key={it.appointment.id}>
                  {gap >= 60 && <Pause from={prev!.endTime} to={it.appointment.time} minutes={gap} />}
                  <AppointmentRow
                    item={it}
                    date={date}
                    isNext={it.appointment.id === nextId}
                    last={i === g.items.length - 1}
                    onOpen={() => setSelected(it)}
                    onDone={() => navigate(`/pazienti/${it.appointment.patientId}/visita?appt=${it.appointment.id}`)}
                  />
                </div>
              )
            })}
          </div>
          {g.cancelled.length > 0 && <p className="muted">Annullati: {g.cancelled.map((a) => T(a.time)).join(', ')}</p>}
        </section>
      )}

      {g.count > 0 && (
        <Link to={`/esporta-ai?tipo=giorno&data=${date}`} className="sunken-link reveal" style={{ ["--i" as string]: 3 }}>
          <span className="small"><span className="strong">Per la tua AI:</span> esporta la giornata per Claude, ChatGPT…</span>
          <Icon name="avanti" size={20} />
        </Link>
      )}

      {next && (
        <Link to={`/giorno/${next.date}`} className="sunken-link reveal" style={{ ["--i" as string]: 4 }}>
          <div className="grow stack-sm">
            <p className="eyebrow" style={{ fontSize: 11 }}>
              {next.date === addDays(date, 1) ? `Domani · ${formatLong(next.date)}` : capitalize(formatLong(next.date))}
            </p>
            <NextStudios ids={next.studioIds} label={`${next.count} ${next.count === 1 ? 'paziente' : 'pazienti'} dalle ${T(next.firstTime)}`} />
          </div>
          <Icon name="avanti" size={20} />
        </Link>
      )}

      {showBackupReminder && (
        <div className="callout callout-neutral reveal" style={{ ["--i" as string]: 5 }}>
          <p className="callout-title">
            <span style={{ color: 'var(--ink-2)', display: 'inline-flex' }}><Icon name="info" size={20} strokeWidth={2} /></span>
            È ora di fare il backup
          </p>
          <p className="small">
            {backupDays === Infinity ? 'Non hai ancora fatto un backup.' : `L'ultimo backup è di ${backupDays} giorni fa.`} I dati sono solo
            su questo telefono: se si perde, il backup è l'unica copia.
          </p>
          <div className="row" style={{ gap: 16 }}>
            <Link className="btn" to="/impostazioni#backup">Fai il backup</Link>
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

      {selected && (
        <AppointmentSheet
          item={selected}
          onClose={() => setSelected(undefined)}
          onVisit={() => navigate(`/pazienti/${selected.appointment.patientId}/visita?appt=${selected.appointment.id}`)}
        />
      )}
    </main>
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
      onEnd: () => { setStop(null); setProgress(undefined) },
    })
    setStop(() => s)
  }
  return (
    <div className="stack-sm" style={{ gap: 4 }}>
      <button type="button" className="btn listen-btn" onClick={toggle} aria-pressed={!!stop}>
        <Icon name={stop ? 'stop' : 'ascolta'} size={20} />
        {stop ? 'Ferma la lettura' : 'Ascolta il giornale'}
        {!stop && <span className="muted small">{mins === 1 ? 'circa 1 min' : `circa ${mins} min`}</span>}
        {stop && progress && <span className="small" style={{ opacity: 0.8 }}>{progress[0] + 1}/{progress[1]}</span>}
      </button>
      {stop && !progress && (
        <p className="muted small">Non senti niente? Su iPhone controlla che l’interruttore laterale non sia su silenzioso.</p>
      )}
    </div>
  )
}

function NextStudios({ ids, label }: { ids: string[]; label: string }) {
  const { data: studios } = useQuery(async () => (await store.studios.list({ includeArchived: true })).filter((s) => ids.includes(s.id)), [ids.join()])
  return (
    <p className="row strong" style={{ gap: 8 }}>
      {studios?.map((s) => <StudioBadge key={s.id} studio={s} />)}
      {studios?.map((s) => s.name).join(' + ')} · {label}
    </p>
  )
}

function Pause({ from, to, minutes }: { from: string; to: string; minutes: number }) {
  const h = Math.floor(minutes / 60)
  const label = h >= 2 ? `${numberWord(h).toLowerCase()} ore libere` : minutes >= 90 ? 'un’ora e mezza libera' : 'un’ora libera'
  return (
    <div className="day-line">
      <div style={{ paddingTop: 10, textAlign: 'right' }}><p className="muted num">{T(from)}</p></div>
      <div style={{ display: 'flex', justifyContent: 'center' }}><span aria-hidden="true" style={{ width: 1, background: 'var(--line)' }} /></div>
      <div style={{ paddingBottom: 12 }}>
        <p className="soft" style={{ border: '1px dashed var(--line)', borderRadius: 12, padding: '10px 14px' }}>Pausa · {label} fino alle {T(to)}</p>
      </div>
    </div>
  )
}

function AppointmentRow({ item, date, isNext, last, onOpen, onDone }: {
  item: GiornaleItem; date: string; isNext: boolean; last: boolean; onOpen: () => void; onDone: () => void
}) {
  const { appointment: a, patient, treatment, lastVisit } = item
  const done = a.status === 'fatto'
  const noShow = a.status === 'non_presentato'
  const metaParts: string[] = []
  if (patient?.birthDate) metaParts.push(`${ageAt(patient.birthDate, date)} anni`)
  if (item.previousVisits === 0) metaParts.push('nuovo paziente')
  else if (patient?.allergies) metaParts.push(`allergia: ${patient.allergies}`)
  else if (item.previousVisits) metaParts.push(`${item.previousVisits} ${item.previousVisits === 1 ? 'visita' : 'visite'} prima`)
  return (
    <div className="day-line">
      <div className="day-line-time">
        <p className="num strong">{T(a.time)}</p>
        <p className="muted num" style={{ fontSize: 12 }}>{a.durationMin} min</p>
      </div>
      <div className="day-line-rail">
        <span className={`node${done ? ' done' : isNext ? ' next' : ''}`} aria-hidden="true" />
        {!last && <span className="rail" aria-hidden="true" />}
      </div>
      <div className="day-line-card">
        <div className={`card${isNext ? ' next' : ''}`} style={{ opacity: done || noShow ? 0.72 : 1 }}>
          <button type="button" onClick={onOpen} className="row" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
            <Avatar patient={patient} />
            <div className="grow stack-sm" style={{ gap: 2 }}>
              <p className="strong" style={{ fontSize: 16 }}>{patient ? fullName(patient) : 'Paziente eliminato'}</p>
              <p className="muted">{metaParts.join(' · ')}</p>
            </div>
          </button>
          <div className="row-between wrap" style={{ gap: 6 }}>
            <TreatmentChip treatment={treatment} />
            {isNext && date === today() && toMinutes(a.time) - toMinutes(nowHHmm()) <= 120 && (
              <span className="chip" style={{ background: 'var(--inverse)', color: 'var(--on-inverse)' }}>
                {toMinutes(a.time) > toMinutes(nowHHmm()) ? `Tra ${toMinutes(a.time) - toMinutes(nowHHmm())} min` : 'Adesso'}
              </span>
            )}
          </div>
          {item.alerts.length > 0 && (
            <p className="small alert-line">
              <span className="alert-label"><Icon name="attenzione" size={16} strokeWidth={2} /> Attenzione</span>{' '}
              {item.alerts.join(' · ')}
            </p>
          )}
          {lastVisit && (
            <div className="stack-sm" style={{ gap: 3 }}>
              <p className="eyebrow" style={{ fontSize: 11 }}>Ultima visita · {fromISODate(lastVisit.date).getDate()} {formatDate(lastVisit.date).split(' ')[1]}{lastVisit.date.slice(0, 4) !== date.slice(0, 4) ? ` ${lastVisit.date.slice(0, 4)}` : ''}</p>
              {lastVisit.notes && <ClampedQuote text={notesAsText(lastVisit.notes)} />}
            </div>
          )}
          {done && (
            <p className="small strong row" style={{ color: 'var(--good)', gap: 6 }}>
              <Icon name="fatto" size={16} strokeWidth={2.25} /> Fatta · <button type="button" onClick={onDone} className="btn-ghost" style={{ border: 0, background: 'none', padding: 0, font: 'inherit', color: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}>note</button>
            </p>
          )}
          {noShow && <span className="chip chip-critical" style={{ alignSelf: 'flex-start' }}><Icon name="non-presentato" size={14} strokeWidth={2} /> Non presentato</span>}
          {isNext && (
            <div className="grid-2 next-actions" style={{ gap: 8 }}>
              <Link className="btn" to={`/pazienti/${a.patientId}/poltrona?appt=${a.id}`}><Icon name="igiene" size={18} /> In poltrona</Link>
              <button type="button" className="btn btn-primary" onClick={onDone}><Icon name="fatto" size={18} strokeWidth={2.25} /> Segna fatta</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function AppointmentSheet({ item, onClose, onVisit }: { item: GiornaleItem; onClose: () => void; onVisit: () => void }) {
  const toast = useToast()
  const { appointment: a, patient } = item
  const setStatus = async (s: AppointmentStatus) => {
    await store.appointments.setStatus(a.id, s)
    toast(`Segnato come “${STATUS_LABEL[s].toLowerCase()}”`)
    onClose()
  }
  return (
    <Sheet title={patient ? fullName(patient) : 'Appuntamento'} onClose={onClose}>
      <p className="soft">
        {capitalize(formatLong(a.date))} alle {T(a.time)} · {a.durationMin} min · {item.studio?.name} · {STATUS_LABEL[a.status]}
      </p>
      {a.notes && <p className="small pre-line">{a.notes}</p>}
      <div className="stack">
        <button className="btn btn-primary btn-block" onClick={onVisit}>
          <Icon name="fatto" size={18} /> {a.status === 'fatto' ? 'Apri le note della seduta' : 'Seduta fatta: scrivi le note'}
        </button>
        <Link className="btn btn-block" to={`/pazienti/${a.patientId}/poltrona?appt=${a.id}`}>
          <Icon name="igiene" size={18} /> In poltrona: inizia la seduta
        </Link>
        <Link className="btn btn-block" to={`/pazienti/${a.patientId}`}>Apri la scheda del paziente</Link>
        <div className="grid-2">
          <Link className="btn" to={`/appuntamento/${a.id}`}>Sposta o modifica</Link>
          {a.status !== 'non_presentato' ? (
            <button className="btn" onClick={() => setStatus('non_presentato')}>Non presentato</button>
          ) : (
            <button className="btn" onClick={() => setStatus('previsto')}>Torna “previsto”</button>
          )}
        </div>
        <button className="btn btn-danger" onClick={() => setStatus('annullato')}>Annulla appuntamento</button>
      </div>
    </Sheet>
  )
}

/** Le note dell'ultima visita: due righe, il resto con un tocco. */
function ClampedQuote({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 90
  return (
    <p
      className={`quote${long && !open ? ' quote-clamp' : ''}`}
      onClick={long ? () => setOpen((o) => !o) : undefined}
      style={long ? { cursor: 'pointer' } : undefined}
      aria-expanded={long ? open : undefined}
    >
      “{text}”
    </p>
  )
}
