import { useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import {
  capitalize,
  formatDate,
  formatMonth,
  formatShort,
  fromISODate,
  today,
  displayTime,
} from '../domain/dates'
import { encouragement, indexTrend, type IndexTrend } from '../domain/progress'
import { Avatar } from '../ui/Avatar'
import { useQuery } from '../ui/hooks'
import './patients/patients.css'
import { Icon } from '../ui/Icon'

/**
 * Vista da mostrare al paziente sul telefono: pulita, a caratteri grandi,
 * SENZA note cliniche, anamnesi, allergie, contatti o codice fiscale.
 * Mostra solo i suoi indici di placca e sanguinamento visita dopo visita.
 */
export function PatientView() {
  const { id = '' } = useParams()
  return <PatientProgress key={id} id={id} />
}

function PatientProgress({ id }: { id: string }) {
  const navigate = useNavigate()
  const { data, error } = useQuery(async () => {
    const [patient, visits, appts] = await Promise.all([
      store.patients.get(id),
      store.visits.byPatient(id),
      store.appointments.byPatient(id),
    ])
    return { patient, visits, appts }
  }, [id])

  if (error)
    return (
      <main className="page">
        <p role="alert">Dati non disponibili.</p>
        <button className="btn" onClick={() => navigate(-1)}>
          Fine
        </button>
      </main>
    )
  if (!data) return <main className="page" aria-busy="true" />
  const { patient, visits, appts } = data
  if (!patient)
    return (
      <main className="page">
        <p>Paziente non trovato.</p>
      </main>
    )

  const plaque = indexTrend(visits, 'plaqueIndex')
  const bleeding = indexTrend(visits, 'bleedingIndex')
  const hasData = plaque.points.length > 0 || bleeding.points.length > 0
  const sinceYear = [...visits.map((v) => v.date)].sort()[0]?.slice(0, 4)
  const next = appts.find((a) => a.date >= today() && a.status === 'previsto')
  // Solo quello dell'ultima visita, e non già passato: un richiamo vecchio non è più un appuntamento da fissare.
  const planned = visits[0]?.nextRecall
  const recall = planned && planned >= today().slice(0, 7) ? planned : undefined

  return (
    <main className="page patient-view">
      <div className="row-between">
        <p className="eyebrow">I tuoi progressi</p>
        <button className="btn btn-ghost" onClick={() => navigate(-1)} aria-label="Chiudi la vista paziente">
          <Icon name="chiudi" size={18} /> Fine
        </button>
      </div>

      <header className="row" style={{ gap: 16 }}>
        <Avatar patient={patient} size={64} />
        <div className="stack-sm">
          <h1 className="title">Ciao {patient.firstName}</h1>
          <p className="soft">
            {visits.length} {visits.length === 1 ? 'visita' : 'visite'} insieme
            {sinceYear ? ` dal ${sinceYear}` : ''}
          </p>
        </div>
      </header>

      <p className="serif pv-message">{encouragement(plaque, bleeding)}</p>

      {hasData ? (
        <>
          <IndexCard title="Placca" hint="Quanta placca resta sui denti" trend={plaque} />
          <IndexCard title="Sanguinamento" hint="Quanto sanguinano le gengive" trend={bleeding} />
          <p className="muted small">Più basso è meglio. Ogni punto è una visita.</p>
        </>
      ) : (
        <p className="soft">
          Alla prossima visita misuriamo placca e sanguinamento, così vedrai come migliorano.
        </p>
      )}

      {(next || recall) && (
        <section className="box">
          <p className="eyebrow">Prossimo appuntamento</p>
          <p className="strong" style={{ fontSize: 18 }}>
            {next
              ? `${capitalize(formatDate(next.date))}, alle ${displayTime(next.time)}`
              : `Da fissare per ${formatMonth(recall!)}`}
          </p>
        </section>
      )}
    </main>
  )
}

function IndexCard({ title, hint, trend }: { title: string; hint: string; trend: IndexTrend }) {
  const { points, first, last, improvement } = trend
  if (!last) return null
  return (
    <section className="box" aria-label={title}>
      <div className="row-between" style={{ alignItems: 'baseline' }}>
        <div>
          <p className="strong" style={{ fontSize: 18 }}>
            {title}
          </p>
          <p className="muted small">{hint}</p>
        </div>
        <p className="big-number" style={{ fontSize: 44 }}>
          {last.value}%
        </p>
      </div>
      {points.length >= 2 && <Sparkline trend={trend} label={title} />}
      {first && points.length >= 2 && (
        <p className="small">
          {improvement > 0 ? (
            <>
              <span className="strong" style={{ color: 'var(--good)' }}>
                −{improvement} punti
              </span>{' '}
              dalla prima misura ({first.value}% a {formatShort(first.date)}{' '}
              {fromISODate(first.date).getFullYear()})
            </>
          ) : improvement === 0 ? (
            <>Come alla prima misura ({first.value}%).</>
          ) : (
            <>Prima misura: {first.value}%. Ci lavoriamo insieme.</>
          )}
        </p>
      )}
    </section>
  )
}

/** Linea semplice, una per indice (niente legenda: il titolo è sopra). */
function Sparkline({ trend, label }: { trend: IndexTrend; label: string }) {
  const W = 300
  const H = 96
  const pad = 10
  const pts = trend.points
  const max = Math.max(50, ...pts.map((p) => p.value))
  const x = (i: number) => pad + (i * (W - pad * 2)) / Math.max(1, pts.length - 1)
  const y = (v: number) => pad + (1 - v / max) * (H - pad * 2)
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ')
  return (
    <figure style={{ margin: 0 }}>
      <svg
        viewBox={`0 0 ${W} ${H + 18}`}
        width="100%"
        role="img"
        aria-label={`${label}: ${pts.map((p) => `${formatShort(p.date)} ${p.value}%`).join(', ')}`}
      >
        <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke="var(--line)" strokeWidth="1" />
        <path
          d={d}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {pts.map((p, i) => (
          <circle
            key={i}
            cx={x(i)}
            cy={y(p.value)}
            r={i === pts.length - 1 ? 5 : 3.5}
            fill={i === pts.length - 1 ? 'var(--accent)' : 'var(--surface)'}
            stroke="var(--accent)"
            strokeWidth="2"
          />
        ))}
        <text x={pad} y={H + 14} fontSize="11" fill="var(--ink-3)">
          {formatShort(pts[0].date)}
        </text>
        <text x={W - pad} y={H + 14} fontSize="11" fill="var(--ink-3)" textAnchor="end">
          {formatShort(pts.at(-1)!.date)}
        </text>
      </svg>
    </figure>
  )
}
