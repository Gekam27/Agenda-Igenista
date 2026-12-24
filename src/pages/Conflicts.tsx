/**
 * "Da rivedere": le versioni che la sincronizzazione ha scartato ma conservato (docs/CONFLITTI-CLINICI.md).
 * Solo confronto e scelta esplicita: nessun testo clinico viene fuso. Usa solo il DataStore e gli stili esistenti.
 */
import { Link, useNavigate } from 'react-router-dom'
import { store } from '../data'
import type { ConflictView, Patient } from '../data/types'
import { conflictDiff, conflictText, formatStamp, hiddenDiff, identityLine, recordFields, tableLabel, type FieldDiff, type Names } from '../domain/conflictFields'
import { fullName } from '../domain/patients'
import { deletePatient } from '../share/deletePatient'
import { Empty, PageHeader, useToast } from '../ui/Feedback'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { NotesText } from '../ui/Notes'

interface Item {
  c: ConflictView
  diff: FieldDiff[]
  hidden: string[]
  /** Per confermare una cancellazione: che cosa si cancella. */
  content: { key: string; label: string; text: string }[]
  title: string
  identity: string
  patientId?: string
}

async function load(): Promise<Item[]> {
  const [list, studios, treatments, patients] = await Promise.all([
    store.conflicts.list(),
    store.studios.list({ includeArchived: true }),
    store.treatmentTypes.list({ includeArchived: true }),
    store.patients.list({ includeArchived: true }),
  ])
  const names: Names = {
    studio: (id) => studios.find((x) => x.id === id)?.name,
    treatment: (id) => treatments.find((x) => x.id === id)?.name,
    patient: (id) => {
      const p = patients.find((x) => x.id === id)
      return p && fullName(p)
    },
  }
  return list.map((c) => {
    const { current } = c
    const rec = current ?? c.lost
    const patientId = c.tbl === 'patients' ? c.recordId : (rec?.patientId as string | undefined)
    const patient = patients.find((x) => x.id === patientId) ?? (c.tbl === 'patients' ? (rec as unknown as Patient | undefined) : undefined)
    const who = patientId ? patient && fullName(patient) : ((rec?.title ?? rec?.name) as string | undefined)
    return {
      c,
      diff: c.kind === 'edit' && c.lost ? conflictDiff(c.lost, current, names) : [],
      hidden: c.kind === 'edit' && c.lost ? hiddenDiff(c.lost, current) : [],
      content: c.kind !== 'edit' && current ? recordFields(current, names) : [],
      title: [tableLabel(c.tbl), who].filter(Boolean).join(' · '),
      identity: identityLine(rec, patient?.birthDate),
      patientId: patientId && names.patient(patientId) ? patientId : undefined,
    }
  })
}

/** La versione attuale che si vede in pagina: se intanto cambia, lo store rifiuta la scelta. */
const seen = (c: ConflictView) => (c.current?.updatedAt as string | undefined) ?? null

function Value({ field, text }: { field: string; text: string }) {
  return field === 'notes' || field === 'approvedNote' ? <NotesText text={text} /> : <p className="pre-line">{text}</p>
}

function ConflictCard({ item }: { item: Item }) {
  const { c, diff, hidden, content, title, identity, patientId } = item
  const toast = useToast()
  const text = conflictText(c, !!c.current)
  const act = useAsyncAction(async (choice: 'keep-current' | 'apply-lost') => {
    const question = choice === 'apply-lost' ? text.confirm : text.confirmKeep
    if (question && !confirm(question)) return
    const resolve = () => store.conflicts.resolve(c.id, choice, seen(c))
    // Cancellare un paziente chiude prima i link della sua scheda, come dalla scheda stessa.
    // Vale anche per "Lascia cancellato" su una scheda che non c'è più: toglie i dati rimasti, registro dei link compreso.
    const deletes = c.kind === 'edit' ? choice === 'keep-current' && !c.current : choice === 'apply-lost'
    if (c.tbl === 'patients' && deletes) {
      if (!(await deletePatient(store, c.recordId, (m) => confirm(m), resolve))) return
    } else await resolve()
    toast('Scelta salvata')
  })
  return (
    <section className="box" aria-label={[title, identity].filter(Boolean).join(', ')}>
      <h2 className="strong">{title}</h2>
      {identity && <p className="small">{identity}</p>}
      <p className="soft small">{text.what}</p>
      {diff.map((d) => (
        <div key={d.key} className="stack-sm">
          <p className="eyebrow">{d.label}</p>
          <div className="grid-2">
            <div>
              <p className="muted small">Attuale</p>
              <Value field={d.key} text={d.current} />
            </div>
            <div>
              <p className="muted small">Altra versione, {formatStamp(c.lostAt)}</p>
              <Value field={d.key} text={d.lost} />
            </div>
          </div>
        </div>
      ))}
      {content.map((f) => (
        <div key={f.key} className="stack-sm">
          <p className="eyebrow">{f.label}</p>
          <Value field={f.key} text={f.text} />
        </div>
      ))}
      {c.kind === 'edit' && !c.lost && <p className="error-text">L’altra versione non si può leggere su questo dispositivo.</p>}
      {c.hasFile && c.current && <p className="small">Cambia anche il file: usando l’altra versione torna anche il suo file.</p>}
      {hidden.length > 0 && <p className="small">Cambiano anche: {hidden.join(', ')}.</p>}
      {c.kind === 'edit' && c.lost && !diff.length && !hidden.length && !c.hasFile && <p className="small">Il contenuto è uguale.</p>}
      {patientId && <Link to={`/pazienti/${patientId}`}>Apri la scheda del paziente</Link>}
      {act.error && <p className="error-text" role="alert">{act.error}</p>}
      <button type="button" className="btn btn-primary" disabled={act.busy} onClick={() => act.run('keep-current')}>{text.keep}</button>
      {text.apply && (
        <button type="button" className={c.kind === 'edit' ? 'btn' : 'btn btn-danger'} disabled={act.busy || (c.kind === 'edit' && !c.lost)} onClick={() => act.run('apply-lost')}>{text.apply}</button>
      )}
    </section>
  )
}

export function ConflictsPage() {
  const navigate = useNavigate()
  const { data, error } = useQuery(load, [])
  const toast = useToast()
  const all = useAsyncAction(async (items: Item[]) => {
    if (!confirm(`Tenere la versione attuale per ${items.length} voci? Le altre versioni saranno cancellate per sempre.`)) return
    for (const i of items) await store.conflicts.resolve(i.c.id, 'keep-current', seen(i.c))
    toast('Scelte salvate')
  })
  if (error)
    return (
      <main className="page">
        <PageHeader title="Da rivedere" />
        <p role="alert">Impossibile leggere le versioni da rivedere.</p>
      </main>
    )
  if (!data) return <main className="page" aria-busy="true" />
  // Dove l'elemento è stato cancellato l'altra versione è l'unica copia: si sceglie solo una per una.
  const bulk = data.filter((i) => i.c.current)
  return (
    <main className="page">
      <PageHeader title="Da rivedere" back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>} />
      {!data.length && <Empty><p>Niente da rivedere: i dispositivi sono d’accordo su tutto.</p></Empty>}
      {data.length > 0 && <p className="soft">Quando la stessa cosa cambia su due dispositivi, l’app tiene la versione più recente e conserva l’altra finché non scegli tu.</p>}
      {data.map((i) => <ConflictCard key={i.c.id} item={i} />)}
      {bulk.length > 2 && (
        <button type="button" className="btn btn-block" disabled={all.busy} onClick={() => all.run(bulk)}>{bulk.length === data.length ? 'Tieni la versione attuale per tutte' : `Tieni la versione attuale per le ${bulk.length} voci non cancellate`}</button>
      )}
      {all.error && <p className="error-text" role="alert">{all.error}</p>}
    </main>
  )
}

/** Avviso discreto: compare solo se c'è qualcosa da rivedere. Nessun dato clinico nel testo. */
export function ConflictNotice() {
  const { data: n } = useQuery(() => store.conflicts.count(), [])
  if (!n) return null
  return (
    <div className="callout callout-neutral">
      <p className="callout-title">
        <span style={{ color: 'var(--ink-2)', display: 'inline-flex' }}><Icon name="info" size={20} strokeWidth={2} /></span>
        {n === 1 ? 'Una versione da rivedere' : `${n} versioni da rivedere`}
      </p>
      <p className="small">La stessa cosa è cambiata su due dispositivi: scegli quale versione tenere.</p>
      <div className="row"><Link className="btn" to="/da-rivedere">Rivedi</Link></div>
    </div>
  )
}
