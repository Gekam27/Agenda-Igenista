import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import { APPOINTMENT_STATUSES, type Appointment, type AppointmentStatus, type Patient } from '../data/types'
import { addMinutes, today } from '../domain/dates'
import { findOverlaps, fullName, studiosForDate } from '../domain/patients'
import { Avatar } from '../ui/Avatar'
import { PageHeader, useToast } from '../ui/Feedback'
import { birthLine, STATUS_LABEL } from '../ui/format'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { NativeDateTime } from '../ui/NativeDateTime'

export function AppointmentForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const isNew = !id

  const { data: studios } = useQuery(() => store.studios.list(), [])
  const { data: treatments } = useQuery(() => store.treatmentTypes.list(), [])
  const { data: existing } = useQuery(async () => (id ? (await store.appointments.get(id)) ?? null : null), [id])

  const [form, setForm] = useState<Partial<Appointment>>()
  useEffect(() => {
    if (form || !studios || !treatments || existing === undefined) return
    if (existing) {
      setForm(existing)
      return
    }
    const date = params.get('date') ?? today()
    const studioId = params.get('studio') ?? studiosForDate(studios, date)[0]?.id ?? studios[0]?.id ?? ''
    const t = treatments[0]
    setForm({
      date,
      time: params.get('time') ?? '09:00',
      studioId,
      patientId: params.get('patient') ?? '',
      treatmentTypeId: t?.id ?? '',
      durationMin: t?.durationMin ?? 45,
      status: 'previsto',
    })
  }, [studios, treatments, existing, form, params])

  const { data: patient } = useQuery(async () => (form?.patientId ? store.patients.get(form.patientId) : undefined), [form?.patientId])
  const { data: sameDay } = useQuery(async () => (form?.date ? store.appointments.range(form.date, form.date) : []), [form?.date])
  const overlaps = useMemo(
    () => (form?.date && form.time && form.durationMin ? findOverlaps({ id, date: form.date, time: form.time, durationMin: form.durationMin }, sameDay ?? []) : []),
    [form?.date, form?.time, form?.durationMin, sameDay, id],
  )

  const save = useAsyncAction(async () => {
    if (!form?.patientId) throw new Error('Scegli il paziente.')
    if (!form.studioId) throw new Error('Scegli lo studio.')
    if (!form.treatmentTypeId) throw new Error('Scegli il tipo di seduta.')
    const saved = await store.appointments.save({
      ...(form as Appointment),
      durationMin: Number(form.durationMin) || 30,
      notes: form.notes?.trim() || undefined,
    })
    // Il paziente risulta seguito anche in questo studio.
    if (patient && !patient.studioIds.includes(saved.studioId)) {
      await store.patients.save({ ...patient, studioIds: [...patient.studioIds, saved.studioId] })
    }
    toast(isNew ? 'Appuntamento aggiunto' : 'Appuntamento aggiornato')
    navigate(`/giorno/${saved.date}`, { replace: true })
  })

  const remove = useAsyncAction(async () => {
    if (!id || !confirm('Eliminare definitivamente questo appuntamento? Per tenerne traccia, usa invece “Annullato”.')) return
    await store.appointments.remove(id)
    toast('Appuntamento eliminato')
    navigate(-1)
  })

  if (!form || !studios || !treatments) return <main className="page" aria-busy="true" />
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
    <main className="page">
      <PageHeader
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
        title={isNew ? 'Nuovo appuntamento' : 'Modifica appuntamento'}
      />
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <div className="field">
          <span>Paziente</span>
          {patient ? (
            <div className="card" style={{ alignItems: 'center' }}>
              <Avatar patient={patient} />
              <div className="grow">
                <p className="strong">{fullName(patient)}</p>
                <p className="muted">{birthLine(patient)}</p>
              </div>
              <button type="button" className="btn" onClick={() => upd({ patientId: '' })}>Cambia</button>
            </div>
          ) : (
            <PatientPicker
              onPick={(p) => upd({ patientId: p.id })}
              newHref={`/pazienti/nuovo?ritorno=${encodeURIComponent(`/appuntamento/nuovo?date=${form.date}&time=${form.time}&studio=${form.studioId}`)}`}
            />
          )}
        </div>

        <div className="grid-2">
          <label className="field">
            <span>Giorno</span>
            <NativeDateTime className="input" type="date" value={form.date} onChange={(e) => {
              const date = e.target.value
              const s = studiosForDate(studios, date)
              upd({ date, ...(isNew && s.length === 1 ? { studioId: s[0].id } : {}) })
            }} required />
          </label>
          <label className="field">
            <span>Ora</span>
            <NativeDateTime className="input" type="time" step={300} value={form.time} onChange={(e) => upd({ time: e.target.value })} required />
          </label>
        </div>

        <label className="field">
          <span>Studio</span>
          <select className="input" value={form.studioId} onChange={(e) => upd({ studioId: e.target.value })} required>
            {studios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}{suggested.some((x) => x.id === s.id) ? ' (giorno fisso)' : ''}
              </option>
            ))}
          </select>
        </label>

        <div className="grid-2">
          <label className="field">
            <span>Tipo di seduta</span>
            <select className="input" value={form.treatmentTypeId} onChange={(e) => {
              const t = treatments.find((x) => x.id === e.target.value)
              upd({ treatmentTypeId: e.target.value, ...(t ? { durationMin: t.durationMin } : {}) })
            }}>
              {treatments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Durata (min)</span>
            <input className="input" type="number" inputMode="numeric" min={5} max={480} step={5} value={form.durationMin ?? ''} onChange={(e) => upd({ durationMin: Number(e.target.value) })} required />
          </label>
        </div>
        {form.time && form.durationMin ? <p className="muted">Finisce alle {addMinutes(form.time, form.durationMin)}</p> : null}

        {overlaps.length > 0 && (
          <div className="callout callout-danger" role="alert">
            <p className="callout-title"><Icon name="attenzione" size={20} strokeWidth={2} /> Si sovrappone a un altro appuntamento</p>
            <p className="small">{overlaps.map((o) => `${o.time} (${o.durationMin} min)`).join(', ')}</p>
          </div>
        )}

        {!isNew && (
          <label className="field">
            <span>Stato</span>
            <select className="input" value={form.status} onChange={(e) => upd({ status: e.target.value as AppointmentStatus })}>
              {APPOINTMENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
        )}

        <label className="field">
          <span>Note per l'appuntamento (facoltative)</span>
          <textarea className="input" value={form.notes ?? ''} onChange={(e) => upd({ notes: e.target.value })} placeholder="Es. ha chiesto di finire entro le 10" />
        </label>

        {save.error && <p className="error-text">{save.error}</p>}
        <div className="form-actions">
          {!isNew && <button type="button" className="btn btn-danger" onClick={() => remove.run()}>Elimina</button>}
          <button className="btn btn-primary" disabled={save.busy}>{isNew ? 'Aggiungi' : 'Salva'}</button>
        </div>
      </form>
    </main>
  )
}

export function PatientPicker({ onPick, newHref }: { onPick: (p: Patient) => void; newHref: string }) {
  const [q, setQ] = useState('')
  const { data: studios } = useQuery(() => store.studios.list({ includeArchived: true }), [])
  const { data: results } = useQuery(() => (q.trim() ? store.patients.search(q, { limit: 8 }) : Promise.resolve([])), [q])
  const sMap = new Map((studios ?? []).map((s) => [s.id, s]))
  return (
    <div className="stack" style={{ gap: 8 }}>
      <input className="input" type="search" placeholder="Cerca per nome, cognome o anno" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cerca paziente" autoFocus />
      {results?.map((p) => (
        <button key={p.id} type="button" className="card" style={{ alignItems: 'center', textAlign: 'left', cursor: 'pointer' }} onClick={() => onPick(p)}>
          <Avatar patient={p} size={36} />
          <div className="grow">
            <p className="strong">{fullName(p)}</p>
            <p className="muted">
              {p.birthDate ? p.birthDate.split('-').reverse().join('/') : 'senza data di nascita'}
              {p.studioIds.length ? ` · ${p.studioIds.map((id) => sMap.get(id)?.name).filter(Boolean).join(', ')}` : ''}
            </p>
          </div>
        </button>
      ))}
      {q.trim() && results?.length === 0 && <p className="muted">Nessun paziente trovato.</p>}
      <Link className="btn" to={newHref}><Icon name="plus" size={18} /> Nuovo paziente</Link>
    </div>
  )
}
