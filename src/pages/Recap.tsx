import { Link, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import { addDays, formatShort, startOfWeek, today, weekdayOf, weekdayShort, formatMonth, capitalize } from '../domain/dates'
import { fullName } from '../domain/patients'
import { buildMoments } from '../domain/moments'
import { buildWeeklyRecap, listRecallsDue } from '../domain/recap'
import { useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { StudioBadge, studioVars } from '../ui/studio'

function hours(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

export function Recap() {
  const [params, setParams] = useSearchParams()
  // Di default la settimana appena passata se oggi è lunedì, altrimenti quella in corso.
  const def = weekdayOf(today()) === 1 ? addDays(today(), -7) : today()
  const date = params.get('date') ?? def
  const from = startOfWeek(date)
  const { data: r } = useQuery(() => buildWeeklyRecap(store, date), [date])
  const { data: moments } = useQuery(() => buildMoments(store, date), [date])
  const { data: meta } = useQuery(async () => {
    const [studios, treatments, recalls] = await Promise.all([
      store.studios.list({ includeArchived: true }),
      store.treatmentTypes.list({ includeArchived: true }),
      listRecallsDue(store, today()),
    ])
    const patients = await store.patients.getMany(recalls.map((x) => x.patientId))
    return {
      studios: new Map(studios.map((s) => [s.id, s])),
      treatments: new Map(treatments.map((t) => [t.id, t])),
      recalls: recalls.map((x) => ({ ...x, patient: patients.find((p) => p.id === x.patientId) })),
    }
  }, [])
  const go = (d: string) => setParams(d ? { date: d } : {}, { replace: true })

  if (!r || !meta) return <main className="page" aria-busy="true" />
  const c = r.current
  const diff = c.seen - r.previous.seen
  const max = Math.max(1, ...c.perDay.map((d) => d.count))
  const busiest = [...c.perDay].sort((a, b) => b.count - a.count)[0]
  const maxT = Math.max(1, ...c.perTreatment.map((t) => t.count))

  return (
    <main className="page">
      <header className="stack-sm">
        <div className="row-between">
          <p className="eyebrow">Settimana {formatShort(c.from)} – {formatShort(c.to)}</p>
          <div className="row" style={{ gap: 0 }}>
            <button className="btn btn-ghost" style={{ padding: '0 10px' }} onClick={() => go(addDays(from, -7))} aria-label="Settimana prima"><Icon name="back" /></button>
            <button className="btn btn-ghost" style={{ padding: '0 10px' }} onClick={() => go(addDays(from, 7))} aria-label="Settimana dopo"><Icon name="next" /></button>
          </div>
        </div>
        <h1 className="title">La tua settimana</h1>
      </header>

      <section className="stack" style={{ borderTop: '2px solid var(--ink)', paddingTop: 14 }}>
        <p className="row wrap" style={{ alignItems: 'baseline', gap: 10 }}>
          <span className="big-number">{c.seen}</span>
          <span className="serif" style={{ fontSize: 24, fontStyle: 'italic', color: 'var(--ink-2)' }}>{c.seen === 1 ? 'seduta fatta' : 'sedute fatte'}</span>
        </p>
        <div className="row wrap">
          <p className="chip">
            {diff === 0 ? 'come la settimana prima' : `${diff > 0 ? '+' : ''}${diff} rispetto alla settimana prima`}
          </p>
        </div>
        <p className="soft">
          {c.seen
            ? `${hours(c.minutes)} in poltrona${c.perStudio.length > 1 ? ` su ${c.perStudio.length} studi` : ''}. Il giorno più pieno è stato ${['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'][weekdayOf(busiest.date)]}.`
            : 'Nessuna seduta segnata come fatta in questa settimana.'}
        </p>
      </section>

      {moments && moments.length > 0 && (
        <section className="stack-sm" aria-label="Momenti della settimana">
          <p className="eyebrow">Momenti</p>
          <div className="moments">
            {moments.map((m) => {
              const body = (
                <>
                  <p className="moment-label">{m.label}</p>
                  <p className="moment-title">{m.title}</p>
                  {m.detail && <p className="soft small">{m.detail}</p>}
                </>
              )
              return m.patientId ? (
                <Link key={m.kind} to={`/pazienti/${m.patientId}`} className="moment" style={{ color: 'var(--ink)' }}>{body}</Link>
              ) : (
                <div key={m.kind} className="moment">{body}</div>
              )
            })}
          </div>
        </section>
      )}

      <section className="box" aria-label="Sedute per giorno">
        <p className="eyebrow">Sedute per giorno</p>
        <div className="bars">
          {c.perDay.map((d) => {
            const s = meta.studios.get(d.studioIds[0])
            return (
              <div key={d.date} className="bar-col">
                <p className="small strong" style={{ color: d.count ? undefined : 'var(--color-text-muted)' }}>{d.count}</p>
                <div className="bar" style={{ height: `${(d.count / max) * 110}px`, background: d.count ? studioVars(s).main : 'var(--color-border)' }} />
              </div>
            )
          })}
        </div>
        <div className="row-between muted" style={{ fontSize: 12, textAlign: 'center' }}>
          {c.perDay.map((d) => <span key={d.date} style={{ flex: 1 }}>{weekdayShort(weekdayOf(d.date))}</span>)}
        </div>
        {c.perStudio.length > 0 && (
          <div className="row wrap small" style={{ gap: 14 }}>
            {c.perStudio.map((p) => {
              const s = meta.studios.get(p.studioId)
              return (
                <span key={p.studioId} className="row" style={{ gap: 6 }}>
                  <StudioBadge studio={s} size={18} /> {s?.name}: {p.count} · {hours(p.minutes)}
                </span>
              )
            })}
          </div>
        )}
      </section>

      {c.perTreatment.length > 0 && (
        <section className="box" aria-label="Per tipo di seduta">
          <p className="eyebrow">Per tipo di seduta</p>
          {c.perTreatment.map((t) => (
            <div key={t.treatmentTypeId} className="stack-sm">
              <div className="row-between small"><span>{meta.treatments.get(t.treatmentTypeId)?.name ?? 'Altro'}</span><span className="strong">{t.count}</span></div>
              <div className="meter"><div style={{ width: `${(t.count / maxT) * 100}%` }} /></div>
            </div>
          ))}
        </section>
      )}

      <div className="grid-2">
        <div className="box" style={{ gap: 4 }}><p className="big-number" style={{ fontSize: 34 }}>{c.newPatients}</p><p className="muted">nuovi pazienti</p></div>
        <div className="box" style={{ gap: 4 }}><p className="big-number" style={{ fontSize: 34 }}>{c.noShow}</p><p className="muted">non presentati</p></div>
      </div>

      <section className="box" aria-label="Richiami da fissare">
        <div className="row-between">
          <p className="eyebrow">Richiami da fissare ({meta.recalls.length})</p>
          <Link to="/richiami" className="small strong">Lista richiami</Link>
        </div>
        {meta.recalls.length === 0 && <p className="muted">Nessun richiamo scaduto senza appuntamento.</p>}
        {meta.recalls.slice(0, 8).map((x) => (
          <Link key={x.patientId} to={`/pazienti/${x.patientId}`} className="row-between small" style={{ color: 'var(--color-text)' }}>
            <span>{x.patient ? fullName(x.patient) : 'Paziente'}</span>
            <span className="muted">{capitalize(formatMonth(x.recall))}</span>
          </Link>
        ))}
      </section>

      <Link to={`/esporta-ai?tipo=settimana&data=${from}`} className="sunken-link">
        <span className="small"><span className="strong">Per la tua AI:</span> esporta la settimana per Claude, ChatGPT…</span>
        <Icon name="avanti" size={20} />
      </Link>

      <Link to={`/agenda?date=${addDays(from, 7)}`} className="sunken-link">
        <span className="small"><span className="strong">Settimana dopo:</span> {r.nextWeekPlanned} appuntamenti</span>
        <Icon name="avanti" size={20} />
      </Link>
    </main>
  )
}
