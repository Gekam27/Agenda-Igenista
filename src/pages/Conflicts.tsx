/**
 * "Da rivedere": le versioni che la sincronizzazione ha scartato ma conservato (docs/CONFLITTI-CLINICI.md).
 * Solo confronto e scelta esplicita: nessun testo clinico viene fuso. Usa solo il DataStore e gli stili esistenti.
 */
import { Link, useNavigate } from 'react-router-dom'
import { store } from '../data'
import type { ConflictView } from '../data/types'
import { conflictDiff, conflictText, tableLabel, type FieldDiff, type Names } from '../domain/conflictFields'
import { fullName } from '../domain/patients'
import { Empty, PageHeader, useToast } from '../ui/Feedback'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { NotesText } from '../ui/Notes'

type Rec = Record<string, unknown>

/** La versione attuale del record, se esiste ancora. */
async function currentOf(c: ConflictView): Promise<Rec | undefined> {
  const id = c.recordId
  const byId = async (p: Promise<{ id: string }[]>) => (await p).find((x) => x.id === id)
  const all = { includeArchived: true }
  const get: Record<string, () => Promise<unknown>> = {
    patients: () => store.patients.get(id),
    visits: () => store.visits.get(id),
    appointments: () => store.appointments.get(id),
    photos: () => store.photos.get(id),
    docs: () => store.docs.get(id),
    studios: () => byId(store.studios.list(all)),
    treatmentTypes: () => byId(store.treatmentTypes.list(all)),
    payments: () => byId(store.payments.list()),
    ecm: () => byId(store.ecm.list()),
    deadlines: () => byId(store.deadlines.list()),
    consents: () => byId(store.consents.list()),
    shares: () => byId(store.shares.list()),
    aiNotes: async () => (typeof c.lost?.date === 'string' ? byId(store.aiNotes.byDate(c.lost.date)) : undefined),
  }
  return (await get[c.tbl]?.()) as Rec | undefined
}

interface Item {
  c: ConflictView
  current?: Rec
  diff: FieldDiff[]
  title: string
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
  return Promise.all(
    list.map(async (c) => {
      const current = await currentOf(c)
      const rec = current ?? c.lost
      const patientId = c.tbl === 'patients' ? c.recordId : (rec?.patientId as string | undefined)
      const who = patientId ? (names.patient(patientId) ?? (c.tbl === 'patients' && c.lost ? fullName(c.lost as never) : undefined)) : ((rec?.title ?? rec?.name) as string | undefined)
      return { c, current, diff: c.lost ? conflictDiff(c.lost, current, names) : [], title: [tableLabel(c.tbl), who].filter(Boolean).join(' · '), patientId: patientId && names.patient(patientId) ? patientId : undefined }
    }),
  )
}

const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

function Value({ field, text }: { field: string; text: string }) {
  return field === 'notes' || field === 'approvedNote' ? <NotesText text={text} /> : <p className="pre-line">{text}</p>
}

function ConflictCard({ item }: { item: Item }) {
  const { c, current, diff, title, patientId } = item
  const toast = useToast()
  const text = conflictText(c, !!current)
  const act = useAsyncAction(async (choice: 'keep-current' | 'apply-lost') => {
    if (choice === 'apply-lost' && !confirm(text.confirm)) return
    await store.conflicts.resolve(c.id, choice)
    toast('Scelta salvata')
  })
  return (
    <section className="box" aria-label={title}>
      <h2 className="strong">{title}</h2>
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
              <p className="muted small">Altra versione, {when(c.lostAt)}</p>
              <Value field={d.key} text={d.lost} />
            </div>
          </div>
        </div>
      ))}
      {c.kind === 'edit' && !c.lost && <p className="error-text">L’altra versione non si può leggere su questo dispositivo.</p>}
      {c.kind === 'edit' && c.lost && !diff.length && <p className="small">{c.hasFile ? 'Cambia solo il file.' : 'I dati visibili sono uguali.'}</p>}
      {patientId && <Link to={`/pazienti/${patientId}`}>Apri la scheda del paziente</Link>}
      {act.error && <p className="error-text" role="alert">{act.error}</p>}
      <button type="button" className="btn btn-primary" disabled={act.busy} onClick={() => act.run('keep-current')}>{text.keep}</button>
      <button type="button" className={c.kind === 'edit' ? 'btn' : 'btn btn-danger'} disabled={act.busy || (c.kind === 'edit' && !c.lost)} onClick={() => act.run('apply-lost')}>{text.apply}</button>
    </section>
  )
}

export function ConflictsPage() {
  const navigate = useNavigate()
  const { data, error } = useQuery(load, [])
  const toast = useToast()
  const all = useAsyncAction(async (items: Item[]) => {
    if (!confirm(`Tenere la versione attuale per tutte le ${items.length} voci? Le altre versioni saranno cancellate.`)) return
    for (const i of items) await store.conflicts.resolve(i.c.id, 'keep-current')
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
  return (
    <main className="page">
      <PageHeader title="Da rivedere" back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>} />
      {!data.length && <Empty><p>Niente da rivedere: i dispositivi sono d’accordo su tutto.</p></Empty>}
      {data.length > 0 && <p className="soft">Quando la stessa cosa cambia su due dispositivi, l’app tiene la versione più recente e conserva l’altra finché non scegli tu.</p>}
      {data.map((i) => <ConflictCard key={i.c.id} item={i} />)}
      {data.length > 2 && (
        <button type="button" className="btn btn-block" disabled={all.busy} onClick={() => all.run(data)}>Tieni la versione attuale per tutte</button>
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
