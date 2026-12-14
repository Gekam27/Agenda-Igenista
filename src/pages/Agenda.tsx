import { Link, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import type { Appointment, Patient, Studio, TreatmentType } from '../data/types'
import { displayTime as T, addDays, addMinutes, capitalize, formatLong, formatShort, fromISODate, startOfWeek, today, weekdayOf, weekdayShort } from '../domain/dates'
import { fullName, studiosForDate } from '../domain/patients'
import { Avatar } from '../ui/Avatar'
import { Empty } from '../ui/Feedback'
import { STATUS_LABEL } from '../ui/format'
import { StudioBadge, studioVars } from '../ui/studio'
import { TreatmentChip } from '../ui/TreatmentChip'
import { useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'

type View = 'settimana' | 'giorno'

export function Agenda() {
  const [params, setParams] = useSearchParams()
  const date = params.get('date') ?? today()
  const view = (params.get('view') as View) ?? 'settimana'
  const studioId = params.get('studio') ?? ''
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k))
    setParams(next, { replace: true })
  }

  const from = view === 'settimana' ? startOfWeek(date) : date
  const to = view === 'settimana' ? addDays(from, 6) : date
  const { data: studios } = useQuery(() => store.studios.list(), [])
  const { data } = useQuery(async () => {
    const appts = await store.appointments.range(from, to, { studioId: studioId || undefined })
    const patients = await store.patients.getMany([...new Set(appts.map((a) => a.patientId))])
    const treatments = await store.treatmentTypes.list({ includeArchived: true })
    return { appts, patients: new Map(patients.map((p) => [p.id, p])), treatments: new Map(treatments.map((t) => [t.id, t])) }
  }, [from, to, studioId])

  const studioMap = new Map((studios ?? []).map((s) => [s.id, s]))
  const step = view === 'settimana' ? 7 : 1
  const title =
    view === 'settimana'
      ? `${formatShort(from)} – ${formatShort(to)}`
      : capitalize(formatLong(date))

  return (
    <main className="page">
      <header className="stack-sm">
        <div className="row-between">
          <p className="eyebrow">{title}</p>
          <div className="row" style={{ gap: 0 }}>
            <button className="btn btn-ghost" style={{ padding: '0 10px' }} onClick={() => set({ date: addDays(date, -step) })} aria-label="Precedente">
              <Icon name="back" />
            </button>
            <button className="btn btn-ghost small" onClick={() => set({ date: '' })}>Oggi</button>
            <button className="btn btn-ghost" style={{ padding: '0 10px' }} onClick={() => set({ date: addDays(date, step) })} aria-label="Successivo">
              <Icon name="next" />
            </button>
          </div>
        </div>
        <h1 className="title">Agenda</h1>
      </header>

      <div className="segmented" role="group" aria-label="Vista">
        {(['settimana', 'giorno'] as View[]).map((v) => (
          <button key={v} type="button" className={`btn ${view === v ? 'btn-dark' : ''}`} aria-pressed={view === v} onClick={() => set({ view: v })}>
            {capitalize(v)}
          </button>
        ))}
      </div>

      {(studios?.length ?? 0) > 1 && (
        <div className="segmented studio-filter" role="group" aria-label="Filtra per studio">
          <button type="button" className={`btn ${!studioId ? 'btn-dark' : ''}`} aria-pressed={!studioId} onClick={() => set({ studio: '' })}>
            Tutti
          </button>
          {studios!.map((s) => (
            <button key={s.id} type="button" className={`btn ${studioId === s.id ? 'btn-dark' : ''}`} aria-pressed={studioId === s.id} onClick={() => set({ studio: s.id })}>
              <StudioBadge studio={s} /> {s.name}
            </button>
          ))}
        </div>
      )}

      {data && studios && view === 'settimana' && (
        <WeekView from={from} appts={data.appts} studios={studios} studioMap={studioMap} studioFilter={studioId} />
      )}
      {data && view === 'giorno' && (
        <DayView date={date} appts={data.appts} patients={data.patients} treatments={data.treatments} studioMap={studioMap} />
      )}

      <Link className="btn btn-primary btn-block" to={`/appuntamento/nuovo?date=${view === 'giorno' ? date : date}${studioId ? `&studio=${studioId}` : ''}`}>
        <Icon name="plus" size={18} /> Nuovo appuntamento
      </Link>
    </main>
  )
}

function WeekView({ from, appts, studios, studioMap, studioFilter }: {
  from: string; appts: Appointment[]; studios: Studio[]; studioMap: Map<string, Studio>; studioFilter: string
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i))
  return (
    <div className="stack" style={{ gap: 10 }}>
      {days.map((d) => {
        const list = appts.filter((a) => a.date === d && a.status !== 'annullato')
        const ids = [...new Set(list.map((a) => a.studioId))]
        const fixed = studiosForDate(studios, d).filter((s) => !studioFilter || s.id === studioFilter)
        const shown = ids.length ? ids.map((id) => studioMap.get(id)).filter(Boolean) as Studio[] : fixed
        if (!list.length && !fixed.length && weekdayOf(d) === 0) return null
        const end = list.length ? list.map((a) => addMinutes(a.time, a.durationMin)).sort().at(-1) : undefined
        const isToday = d === today()
        return (
          <Link key={d} to={`/giorno/${d}`} className="card" style={{ alignItems: 'center', padding: '14px 16px', borderColor: isToday ? 'var(--ink)' : undefined, borderWidth: isToday ? 1.5 : 1 }}>
            <div className="stack-sm" style={{ width: 44, flex: 'none', alignItems: 'center', gap: 0 }}>
              <p className="muted" style={{ fontSize: 12 }}>{weekdayShort(weekdayOf(d))}</p>
              <p className="subtitle num" style={{ fontSize: 22 }}>{fromISODate(d).getDate()}</p>
            </div>
            <div className="grow stack-sm" style={{ gap: 2 }}>
              <p className="strong row" style={{ gap: 6 }}>
                {shown.map((s) => <StudioBadge key={s.id} studio={s} />)}
                {shown.length ? shown.map((s) => s.name).join(' + ') : 'Libero'}
              </p>
              <p className="muted">
                {list.length
                  ? `${list.length} ${list.length === 1 ? 'paziente' : 'pazienti'} · ${T(list[0].time)} – ${T(end)}`
                  : fixed.length
                    ? 'Giorno fisso, nessun appuntamento'
                    : 'Nessun appuntamento'}
              </p>
            </div>
            {isToday && <p className="small strong" style={{ color: 'var(--color-primary)' }}>Oggi</p>}
          </Link>
        )
      })}
    </div>
  )
}

function DayView({ date, appts, patients, treatments, studioMap }: {
  date: string; appts: Appointment[]; patients: Map<string, Patient>; treatments: Map<string, TreatmentType>; studioMap: Map<string, Studio>
}) {
  if (!appts.length)
    return (
      <Empty>
        <p>Nessun appuntamento il {formatShort(date)}.</p>
      </Empty>
    )
  return (
    <div className="stack" style={{ gap: 10 }}>
      {appts.map((a) => {
        const p = patients.get(a.patientId)
        const t = treatments.get(a.treatmentTypeId)
        const s = studioMap.get(a.studioId)
        return (
          <Link key={a.id} to={`/appuntamento/${a.id}`} className="card" style={{ alignItems: 'center', opacity: a.status === 'annullato' ? 0.55 : 1 }}>
            <div style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: studioVars(s).main }} />
            <div className="stack-sm" style={{ width: 48, flex: 'none' }}>
              <p className="strong">{T(a.time)}</p>
              <p className="muted" style={{ fontSize: 12 }}>{T(addMinutes(a.time, a.durationMin))}</p>
            </div>
            <Avatar patient={p} size={36} />
            <div className="grow stack-sm" style={{ gap: 2 }}>
              <p className="strong truncate">{p ? fullName(p) : 'Paziente'}</p>
              <p className="muted truncate row" style={{ gap: 6 }}><StudioBadge studio={s} size={16} />{s?.name}{a.status !== 'previsto' ? ` · ${STATUS_LABEL[a.status]}` : ''}</p>
            </div>
            <TreatmentChip treatment={t} />
          </Link>
        )
      })}
    </div>
  )
}
