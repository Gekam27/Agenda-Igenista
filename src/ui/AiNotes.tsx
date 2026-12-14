import { store } from '../data'
import type { AiNote, ISODate } from '../data/types'
import { fullName } from '../domain/patients'
import { displayTime } from '../domain/dates'
import type { GiornaleItem } from '../domain/giornale'
import { useQuery } from './hooks'
import { Icon } from './Icon'

/**
 * Note che la tua AI ha scritto dal PC (collegamento mcp/, attività serale).
 * Sono suggerimenti: si possono scartare, non cambiano nient'altro.
 */
export function AiNotes({ date, items }: { date: ISODate; items: GiornaleItem[] }) {
  const { data: notes } = useQuery(() => store.aiNotes.byDate(date), [date])
  const visible = (notes ?? []).filter((n) => !n.dismissed && n.text.trim())
  if (!visible.length) return null
  const summary = visible.filter((n) => n.kind === 'riepilogo')
  const order = new Map(items.map((it, i) => [it.appointment.id, i]))
  const prep = visible
    .filter((n) => n.kind === 'preparazione')
    .sort((a, b) => (order.get(a.appointmentId ?? '') ?? 99) - (order.get(b.appointmentId ?? '') ?? 99))
  const who = (n: AiNote) => {
    const it = items.find((i) => i.appointment.id === n.appointmentId || (!n.appointmentId && i.appointment.patientId === n.patientId))
    if (!it) return undefined
    return `${it.patient ? fullName(it.patient) : 'Paziente'} · ${displayTime(it.appointment.time)}`
  }
  const dismiss = (n: AiNote) => void store.aiNotes.save({ ...n, dismissed: true })
  const source = visible.find((n) => n.source)?.source ?? 'la tua AI'

  return (
    <section className="stack" style={{ gap: 12 }} aria-label="Suggerito dall'AI">
      <div className="section-head">
        <h2 className="eyebrow">Suggerito da {source}</h2>
      </div>
      {summary.map((n) => (
        <div key={n.id} className="callout callout-neutral">
          <p className="small" style={{ whiteSpace: 'pre-line' }}>{n.text}</p>
          <button type="button" className="link-button" onClick={() => dismiss(n)}>Scarta</button>
        </div>
      ))}
      {prep.map((n) => (
        <div key={n.id} className="callout callout-neutral" style={{ gap: 6 }}>
          {who(n) && <p className="callout-title"><Icon name="info" size={18} strokeWidth={2} /> {who(n)}</p>}
          <p className="small" style={{ whiteSpace: 'pre-line' }}>{n.text}</p>
          <button type="button" className="link-button" style={{ alignSelf: 'flex-start' }} onClick={() => dismiss(n)}>Scarta</button>
        </div>
      ))}
      <p className="muted small">Sono suggerimenti scritti dalla tua AI: controllali sempre. Non cambiano schede né appuntamenti.</p>
    </section>
  )
}
