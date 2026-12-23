import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import type { Visit } from '../data/types'
import { capitalize, formatDate, today } from '../domain/dates'
import { fullName } from '../domain/patients'
import { PageHeader, useToast } from '../ui/Feedback'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { PerioEditor } from '../ui/perio/PerioEditor'
import { hasPerioData, perioSummary } from '../domain/perio'
import { NativeDateTime } from '../ui/NativeDateTime'
import { NotesText, TidyNotesButton } from '../ui/Notes'
import { looksTidy } from '../domain/tidyNotes'

/** Richiamo tra N mesi da una data, come 'YYYY-MM'. */
function recallIn(date: string, months: number): string {
  const [y, m] = date.split('-').map(Number)
  const total = y * 12 + (m - 1) + months
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/**
 * Note di una seduta. Se arriva da un appuntamento (?appt=), salvando
 * l'appuntamento diventa "fatto" e la visita resta collegata.
 */
export function VisitForm() {
  const { id: patientId = '', visitId } = useParams()
  const [params] = useSearchParams()
  const apptId = params.get('appt') ?? undefined
  const navigate = useNavigate()
  const toast = useToast()

  const { data } = useQuery(async () => {
    const [patient, treatments, studios, appt, existing] = await Promise.all([
      store.patients.get(patientId),
      store.treatmentTypes.list({ includeArchived: true }),
      store.studios.list({ includeArchived: true }),
      apptId ? store.appointments.get(apptId) : Promise.resolve(undefined),
      visitId ? store.visits.get(visitId) : apptId ? store.visits.byAppointment(apptId) : Promise.resolve(undefined),
    ])
    const refDate = existing?.date ?? appt?.date ?? today()
    const last = await store.visits.lastBefore(patientId, refDate)
    const lastPerio = (await store.visits.byPatient(patientId)).find((v) => v.date < refDate && v.id !== existing?.id && hasPerioData(v.perio))
    return { patient, treatments, studios, appt, existing, last, lastPerio }
  }, [patientId, visitId, apptId])

  const [form, setForm] = useState<Partial<Visit>>()
  const [showPerio, setShowPerio] = useState(false)
  useEffect(() => {
    if (!data || form) return
    const { existing, appt, patient } = data
    setForm(
      existing ?? {
        patientId,
        appointmentId: appt?.id,
        date: appt?.date ?? today(),
        studioId: appt?.studioId ?? patient?.studioIds[0],
        treatmentTypeId: appt?.treatmentTypeId,
        notes: '',
      },
    )
  }, [data, form, patientId])

  const save = useAsyncAction(async () => {
    if (!form) return
    const num = (v: unknown) => (v === '' || v == null || Number.isNaN(Number(v)) ? undefined : Math.max(0, Math.min(100, Number(v))))
    await store.visits.save({
      ...(form as Visit),
      notes: form.notes?.trim() ?? '',
      plaqueIndex: num(form.plaqueIndex),
      bleedingIndex: num(form.bleedingIndex),
      probing: form.probing?.trim() || undefined,
      perio: hasPerioData(form.perio) ? form.perio : undefined,
      nextTime: form.nextTime?.trim() || undefined,
      nextRecall: form.nextRecall || undefined,
    })
    if (form.appointmentId) await store.appointments.setStatus(form.appointmentId, 'fatto')
    toast('Visita salvata')
    navigate(-1)
  })

  const remove = useAsyncAction(async () => {
    if (!form?.id || !confirm('Eliminare questa visita dallo storico?')) return
    await store.visits.remove(form.id)
    toast('Visita eliminata')
    navigate(-1)
  })

  if (!data || !form) return <main className="page" aria-busy="true" />
  const { patient, treatments, studios, last, lastPerio } = data
  const upd = (p: Partial<Visit>) => setForm((f) => ({ ...f, ...p }))

  return (
    <main className="page">
      <PageHeader
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
        eyebrow={patient ? fullName(patient) : ''}
        title={form.id ? 'Visita' : 'Note della seduta'}
      />
      {last && (
        <div className="dashed stack-sm">
          <p className="small strong">Volta scorsa · {capitalize(formatDate(last.date))}</p>
          {last.notes && <NotesText text={last.notes} className="soft" />}
          {last.plaqueIndex != null && <p className="muted">Placca {last.plaqueIndex}%{last.bleedingIndex != null ? ` · Sanguinamento ${last.bleedingIndex}%` : ''}</p>}
          {last.perio && hasPerioData(last.perio) && <p className="muted">Sondaggio: {perioSummary(last.perio)}</p>}
          {last.nextTime && <p className="small" style={{ color: 'var(--color-warning-text)' }}>Da fare: {last.nextTime}</p>}
        </div>
      )}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <div className="grid-2">
          <label className="field">
            <span>Data</span>
            <NativeDateTime className="input" type="date" value={form.date} onChange={(e) => upd({ date: e.target.value })} required />
          </label>
          <label className="field">
            <span>Tipo di seduta</span>
            <select className="input" value={form.treatmentTypeId ?? ''} onChange={(e) => upd({ treatmentTypeId: e.target.value || undefined })}>
              <option value="">—</option>
              {treatments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </div>
        <label className="field">
          <span>Studio</span>
          <select className="input" value={form.studioId ?? ''} onChange={(e) => upd({ studioId: e.target.value || undefined })}>
            <option value="">—</option>
            {studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Note cliniche</span>
          <textarea className="input" rows={looksTidy(form.notes ?? '') ? 10 : 5} value={form.notes ?? ''} onChange={(e) => upd({ notes: e.target.value })} placeholder="Cosa hai visto e fatto, consigli dati al paziente" autoFocus={!form.id} />
        </label>
        <TidyNotesButton notes={form.notes ?? ''} notesHistory={form.notesHistory} onApply={(next) => upd(next)} />
        <div className="grid-2">
          <label className="field">
            <span>Indice di placca (%)</span>
            <input className="input" type="number" inputMode="numeric" min={0} max={100} value={form.plaqueIndex ?? ''} onChange={(e) => upd({ plaqueIndex: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </label>
          <label className="field">
            <span>Sanguinamento (%)</span>
            <input className="input" type="number" inputMode="numeric" min={0} max={100} value={form.bleedingIndex ?? ''} onChange={(e) => upd({ bleedingIndex: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </label>
        </div>
        <div className="field">
          <span>Sondaggio parodontale</span>
          {showPerio ? (
            <PerioEditor
              chart={form.perio}
              previous={lastPerio?.perio}
              previousLabel={lastPerio ? formatDate(lastPerio.date) : undefined}
              onChange={(perio) => upd({ perio })}
            />
          ) : (
            <button type="button" className="btn btn-block" onClick={() => setShowPerio(true)}>
              <Icon name="parodontale" size={20} /> {hasPerioData(form.perio) ? `Sondaggio: ${perioSummary(form.perio)}` : 'Apri il grafico dei denti'}
            </button>
          )}
          <textarea className="input" value={form.probing ?? ''} onChange={(e) => upd({ probing: e.target.value })} placeholder="Note sul sondaggio (facoltative)" aria-label="Note sul sondaggio" />
        </div>
        <label className="field">
          <span>Da ricordare la prossima volta</span>
          <input className="input" value={form.nextTime ?? ''} onChange={(e) => upd({ nextTime: e.target.value })} placeholder="Finisce in “Da preparare” del prossimo appuntamento" />
        </label>
        <div className="field">
          <span>Prossimo richiamo</span>
          <div className="segmented">
            {[3, 4, 6, 12].map((m) => {
              const v = recallIn(form.date ?? today(), m)
              return (
                <button key={m} type="button" aria-pressed={form.nextRecall === v} className={`btn ${form.nextRecall === v ? 'btn-dark' : ''}`} onClick={() => upd({ nextRecall: form.nextRecall === v ? undefined : v })}>
                  {m} mesi
                </button>
              )
            })}
          </div>
          <input className="input" type="month" value={form.nextRecall ?? ''} onChange={(e) => upd({ nextRecall: e.target.value || undefined })} aria-label="Mese del prossimo richiamo" />
        </div>
        {save.error && <p role="alert" className="error-text">{save.error}</p>}
        <div className="form-actions">
          {form.id && <button type="button" className="btn btn-danger" onClick={() => remove.run()}>Elimina</button>}
          <button className="btn btn-primary" disabled={save.busy}>
            {form.appointmentId && data.appt?.status !== 'fatto' ? 'Salva e segna come fatta' : 'Salva'}
          </button>
        </div>
      </form>
    </main>
  )
}
