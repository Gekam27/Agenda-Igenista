import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { store, vault } from '../data'
import {
  APPOINTMENT_STATUSES,
  type Appointment,
  type AppointmentStatus,
  type Patient,
  type Studio,
  type TreatmentType,
} from '../data/types'
import { AppointmentChangedError, appointmentPatch, saveAppointmentEdit } from '../domain/appointments'
import { newId } from '../data/util'
import { addMinutes, today } from '../domain/dates'
import { findOverlaps, fullName, studiosForDate } from '../domain/patients'
import { Avatar } from '../ui/Avatar'
import { PageHeader, useToast } from '../ui/Feedback'
import './calendar/appointment.css'
import { StudioBadge } from '../ui/studio'
import { birthLine, STATUS_LABEL } from '../ui/format'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { NativeDateTime } from '../ui/NativeDateTime'

/**
 * Il modulo messo da parte mentre si crea un paziente nuovo: con la versione di partenza, così al ritorno
 * una modifica arrivata da un altro dispositivo si riconosce ancora. Solo in memoria (le note non vanno
 * nell'indirizzo) e cancellato al blocco.
 */
let parked: { token: string; base?: Appointment; form: Partial<Appointment> } | undefined
vault.onChange(() => {
  if (!vault.unlocked) parked = undefined
})
function unpark(params: URLSearchParams) {
  return parked && parked.token === params.get('bozza') && params.get('patient') ? parked : undefined
}

export function AppointmentForm() {
  const { id } = useParams()
  return <AppointmentLoader key={id ?? 'new'} id={id} />
}
function AppointmentLoader({ id }: { id?: string }) {
  const [params] = useSearchParams()
  const { data: studios, error: studiosError } = useQuery(
    () => store.studios.list({ includeArchived: !!id }),
    [id],
  )
  const { data: treatments, error: treatmentsError } = useQuery(
    () => store.treatmentTypes.list({ includeArchived: !!id }),
    [id],
  )
  const { data: existing, error: loadError } = useQuery(
    async () => (id ? ((await store.appointments.get(id)) ?? null) : null),
    [id],
  )

  if (studiosError || treatmentsError || loadError)
    return (
      <main className="page">
        <p role="alert">Lettura non riuscita. Riprova dall’agenda.</p>
        <Link to="/agenda">Torna all’agenda</Link>
      </main>
    )
  if (!studios || !treatments || existing === undefined) return <main className="page" aria-busy="true" />
  if (id && !existing)
    return (
      <main className="page">
        <PageHeader title="Appuntamento non disponibile" />
        <Link to="/agenda">Torna all’agenda</Link>
      </main>
    )
  return (
    <Editor
      key={`${id ?? ''}?${params}`}
      id={id}
      existing={existing}
      studios={studios.filter((s) => !s.archived || s.id === existing?.studioId)}
      treatments={treatments.filter((t) => !t.archived || t.id === existing?.treatmentTypeId)}
      params={params}
    />
  )
}
function Editor({
  id,
  existing,
  studios,
  treatments,
  params,
}: {
  id?: string
  existing: Appointment | null
  studios: Studio[]
  treatments: TreatmentType[]
  params: URLSearchParams
}) {
  const navigate = useNavigate()
  const toast = useToast()
  const isNew = !id
  const [token] = useState(newId)

  // L'appuntamento com'era all'apertura: si salvano solo i campi cambiati rispetto a questo.
  const [base, setBase] = useState(() => unpark(params)?.base ?? existing ?? undefined)
  const [form, setForm] = useState<Partial<Appointment>>(() => {
    // Ritorno da "Nuovo paziente": il modulo com'era, con il paziente appena creato.
    const back = params.get('patient') ?? undefined
    const draft = unpark(params)?.form ?? existing
    if (draft) return back ? { ...draft, patientId: back } : draft
    const date = params.get('date') ?? today()
    const studioId = params.get('studio') ?? studiosForDate(studios, date)[0]?.id ?? studios[0]?.id ?? ''
    const t = treatments[0]
    return {
      date,
      time: params.get('time') ?? '09:00',
      studioId,
      patientId: params.get('patient') ?? '',
      treatmentTypeId: t?.id ?? '',
      durationMin: t?.durationMin ?? 45,
      status: 'previsto',
    }
  })

  const { data: patient } = useQuery(
    async () => (form?.patientId ? store.patients.get(form.patientId) : undefined),
    [form?.patientId],
  )
  const { data: sameDay } = useQuery(
    async () => (form?.date ? store.appointments.range(form.date, form.date) : []),
    [form?.date],
  )
  const overlaps = useMemo(
    () =>
      form?.date && form.time && form.durationMin && form.status !== 'annullato'
        ? findOverlaps({ id, date: form.date, time: form.time, durationMin: form.durationMin }, sameDay ?? [])
        : [],
    [form, sameDay, id],
  )

  const save = useAsyncAction(async () => {
    if (!form?.patientId) throw new Error('Scegli il paziente.')
    if (!form.studioId) throw new Error('Scegli lo studio.')
    if (!form.treatmentTypeId) throw new Error('Scegli il tipo di seduta.')
    if (patient?.id !== form.patientId) throw new Error('Verifica il paziente selezionato.')
    const draft = {
      ...(form as Appointment),
      durationMin: Number(form.durationMin) || 30,
      notes: form.notes?.trim() || undefined,
    }
    const saved = await saveAppointmentEdit(store, base, draft).catch((e: unknown) => {
      if (base && e instanceof AppointmentChangedError) {
        // Restano le scelte fatte qui, il resto si aggiorna: il prossimo Salva conferma.
        setForm({ ...e.current, ...appointmentPatch(base, draft) })
        setBase(e.current)
      }
      throw e
    })
    toast(isNew ? 'Appuntamento aggiunto' : 'Appuntamento aggiornato')
    navigate(`/giorno/${saved.date}`, { replace: true })
  })

  const remove = useAsyncAction(async () => {
    if (
      !id ||
      !confirm('Eliminare definitivamente questo appuntamento? Per tenerne traccia, usa invece “Annullato”.')
    )
      return
    await store.appointments.remove(id)
    toast('Appuntamento eliminato')
    // Dopo "Nuovo paziente" la pagina prima è ancora questo appuntamento, che non c'è più.
    if (params.has('bozza')) navigate(`/giorno/${existing?.date ?? today()}`, { replace: true })
    else navigate(-1)
  })

  if (!studios.length || !treatments.length)
    return (
      <main className="page">
        <PageHeader title="Nuovo appuntamento" />
        <p className="soft">Prima serve almeno uno studio e un tipo di seduta.</p>
        <Link className="btn btn-primary" to={studios.length ? '/trattamenti' : '/studi/nuovo'}>
          {studios.length ? 'Aggiungi un tipo di seduta' : 'Aggiungi uno studio'}
        </Link>
      </main>
    )

  const upd = (patch: Partial<Appointment>) => setForm((f) => ({ ...f, ...patch }))
  const suggested = form.date ? studiosForDate(studios, form.date) : []

  return (
    <main className="page nc-appointment">
      <PageHeader
        back={
          <button className="btn btn-ghost" onClick={() => navigate(-1)}>
            <Icon name="back" size={18} /> Indietro
          </button>
        }
        title={isNew ? 'Nuovo appuntamento' : 'Modifica appuntamento'}
      />
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          save.run()
        }}
      >
        <div className="field">
          <span>Paziente</span>
          {patient && patient.id === form.patientId ? (
            <div className="card nc-picked">
              <Avatar patient={patient} />
              <div className="grow">
                <p className="strong">{fullName(patient)}</p>
                <p className="muted">
                  {patient.birthDate ? patient.birthDate.split('-').reverse().join('/') : birthLine(patient)}
                </p>
              </div>
              <button type="button" className="btn" onClick={() => upd({ patientId: '' })}>
                Cambia
              </button>
            </div>
          ) : (
            <PatientPicker
              onPick={(p) => upd({ patientId: p.id })}
              newHref={`/pazienti/nuovo?ritorno=${encodeURIComponent(
                id
                  ? `/appuntamento/${id}?bozza=${token}`
                  : `/appuntamento/nuovo?date=${form.date}&time=${form.time}&studio=${form.studioId}&bozza=${token}`,
              )}`}
              onNew={() => {
                parked = { token, base, form }
              }}
            />
          )}
        </div>

        <div className="grid-2">
          <label className="field">
            <span>Giorno</span>
            <NativeDateTime
              className="input"
              type="date"
              value={form.date}
              onChange={(e) => {
                const date = e.target.value
                const s = studiosForDate(studios, date)
                upd({ date, ...(isNew && s.length === 1 ? { studioId: s[0].id } : {}) })
              }}
              required
            />
          </label>
          <label className="field">
            <span>Ora</span>
            <NativeDateTime
              className="input"
              type="time"
              step={300}
              value={form.time}
              onChange={(e) => upd({ time: e.target.value })}
              required
            />
          </label>
        </div>

        <label className="field">
          <span className="row">
            <StudioBadge studio={studios.find((s) => s.id === form.studioId)} size={18} /> Studio
          </span>
          <select
            className="input"
            value={form.studioId}
            onChange={(e) => upd({ studioId: e.target.value })}
            required
          >
            {studios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {suggested.some((x) => x.id === s.id) ? ' (giorno fisso)' : ''}
              </option>
            ))}
          </select>
        </label>

        <div className="grid-2">
          <label className="field">
            <span>Tipo di seduta</span>
            <select
              className="input"
              value={form.treatmentTypeId}
              onChange={(e) => {
                const t = treatments.find((x) => x.id === e.target.value)
                upd({ treatmentTypeId: e.target.value, ...(t ? { durationMin: t.durationMin } : {}) })
              }}
            >
              {treatments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Durata (min)</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={5}
              max={480}
              step={5}
              value={form.durationMin ?? ''}
              onChange={(e) => upd({ durationMin: Number(e.target.value) })}
              required
            />
          </label>
        </div>

        {overlaps.length > 0 && (
          <div className="callout callout-danger" role="alert">
            <p className="callout-title">
              <Icon name="attenzione" size={20} strokeWidth={2} /> Si sovrappone a un altro appuntamento
            </p>
            <p className="small">{overlaps.map((o) => `${o.time} (${o.durationMin} min)`).join(', ')}</p>
          </div>
        )}

        {!isNew && (
          <label className="field">
            <span>Stato</span>
            <select
              className="input"
              value={form.status}
              onChange={(e) => upd({ status: e.target.value as AppointmentStatus })}
            >
              {APPOINTMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="field">
          <span>Note per l'appuntamento (facoltative)</span>
          <textarea
            className="input"
            value={form.notes ?? ''}
            onChange={(e) => upd({ notes: e.target.value })}
            placeholder="Es. ha chiesto di finire entro le 10"
          />
        </label>

        {(save.error || remove.error) && (
          <p role="alert" className="error-text">
            {save.error || remove.error}
          </p>
        )}
        <div className="form-actions">
          {form.time && form.durationMin ? (
            <span className="nc-end">
              Finisce alle <strong>{addMinutes(form.time, form.durationMin)}</strong>
            </span>
          ) : null}
          {!isNew && (
            <button
              type="button"
              disabled={save.busy || remove.busy}
              className="btn btn-danger"
              onClick={() => remove.run()}
            >
              Elimina
            </button>
          )}
          <button className="btn btn-primary" disabled={save.busy || remove.busy}>
            {isNew ? 'Aggiungi' : 'Salva'}
          </button>
        </div>
      </form>
    </main>
  )
}

export function PatientPicker({
  onPick,
  newHref,
  onNew,
}: {
  onPick: (p: Patient) => void
  newHref: string
  onNew?: () => void
}) {
  const [q, setQ] = useState('')
  const { data: studios } = useQuery(() => store.studios.list({ includeArchived: true }), [])
  const { data: search, error } = useQuery(
    async () => ({
      q,
      matches: q.trim() ? await store.patients.search(q, { limit: 8 }) : [],
    }),
    [q],
  )
  // Durante la nuova ricerca non si può scegliere un risultato della precedente.
  const results = !error && search?.q === q ? search.matches : undefined
  const sMap = new Map((studios ?? []).map((s) => [s.id, s]))
  return (
    <div className="stack" style={{ gap: 8 }}>
      <input
        className="input"
        type="search"
        placeholder="Cerca per nome, cognome o anno"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Cerca paziente"
        autoFocus
      />
      {!!error && <p role="alert">Ricerca non riuscita. Riprova.</p>}
      {results?.map((p) => (
        <button
          key={p.id}
          type="button"
          className="card"
          style={{ alignItems: 'center', textAlign: 'left', cursor: 'pointer' }}
          onClick={() => onPick(p)}
        >
          <Avatar patient={p} size={36} />
          <div className="grow">
            <p className="strong">{fullName(p)}</p>
            <p className="muted">
              {p.birthDate ? p.birthDate.split('-').reverse().join('/') : 'senza data di nascita'}
              {p.studioIds.length
                ? ` · ${p.studioIds
                    .map((id) => sMap.get(id)?.name)
                    .filter(Boolean)
                    .join(', ')}`
                : ''}
            </p>
          </div>
        </button>
      ))}
      {q.trim() && results?.length === 0 && <p className="muted">Nessun paziente trovato.</p>}
      <Link className="btn" to={newHref} onClick={onNew}>
        <Icon name="plus" size={18} /> Nuovo paziente
      </Link>
    </div>
  )
}
