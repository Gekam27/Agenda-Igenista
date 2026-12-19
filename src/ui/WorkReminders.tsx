import { Link } from 'react-router-dom'
import { store } from '../data'
import { today } from '../domain/dates'
import { reminders, whenText } from '../domain/work'
import { useQuery } from './hooks'
import { Icon } from './Icon'

/** In Oggi: scadenze professionali e documenti scaduti o in scadenza entro 30 giorni. */
export function WorkReminders() {
  const { data } = useQuery(async () => {
    const [deadlines, docs] = await Promise.all([store.deadlines.list(), store.docs.list()])
    return reminders(deadlines, docs, today())
  }, [])
  if (!data?.length) return null
  const late = data.some((r) => r.state === 'scaduta')
  return (
    <section className={`callout ${late ? 'callout-warning' : 'callout-neutral'}`} aria-label="Scadenze di lavoro">
      <p className="callout-title">
        <Icon name="attenzione" size={16} /> Scadenze di lavoro
      </p>
      {data.slice(0, 4).map((r) => (
        <Link
          key={`${r.kind}-${r.id}`}
          to={r.kind === 'scadenza' ? '/lavoro/scadenze' : '/lavoro/documenti'}
          className="row-between small"
          style={{ color: 'inherit', minHeight: 36 }}
        >
          <span>{r.title}</span>
          <span className={r.state === 'scaduta' ? 'error-text' : 'strong'}>{whenText(r.days)}</span>
        </Link>
      ))}
      {data.length > 4 && <Link to="/lavoro/scadenze" className="small strong">Altre {data.length - 4}</Link>}
    </section>
  )
}
