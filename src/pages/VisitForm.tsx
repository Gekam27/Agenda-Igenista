import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { store, vault } from '../data'
import { dropForm, readForm, stashForm } from '../ui/formDraft'
import { ChangedElsewhereError, GoneElsewhereError, onlyEdits, rebase, same, saveVisitEdit, VISIT_GROUPS } from '../data/rebase'
import type { Visit } from '../data/types'
import { capitalize, formatDate, today } from '../domain/dates'
import { nameAndBirth } from '../domain/patients'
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

const FIELD_LABEL: Record<string, string> = {
  notes: 'Note cliniche',
  date: 'Data',
  treatmentTypeId: 'Tipo di seduta',
  studioId: 'Studio',
  plaqueIndex: 'Indice di placca',
  bleedingIndex: 'Sanguinamento',
  perio: 'Sondaggio parodontale',
  probing: 'Note sul sondaggio',
  nextTime: 'Da ricordare la prossima volta',
  nextRecall: 'Prossimo richiamo',
}

/** Quanto dopo l'ultima modifica si salva da soli: meno del blocco automatico più breve (1 minuto). */
const AUTOSAVE_MS = 20_000

/** Il modulo pronto da salvare: testi senza spazi ai lati, percentuali tra 0 e 100, campi vuoti assenti. */
function tidyForm(form: Partial<Visit>): Partial<Visit> {
  const num = (v: unknown) => (v === '' || v == null || Number.isNaN(Number(v)) ? undefined : Math.max(0, Math.min(100, Number(v))))
  return {
    ...form,
    notes: form.notes?.trim() ?? '',
    plaqueIndex: num(form.plaqueIndex),
    bleedingIndex: num(form.bleedingIndex),
    probing: form.probing?.trim() || undefined,
    perio: hasPerioData(form.perio) ? form.perio : undefined,
    nextTime: form.nextTime?.trim() || undefined,
    nextRecall: form.nextRecall || undefined,
  }
}

/** Un modulo per ogni cartella, visita e appuntamento: passando da uno all'altro non resta il testo di prima. */
export function VisitForm() {
  const { id, visitId } = useParams()
  const [params] = useSearchParams()
  const name = [id, visitId ?? '', params.get('appt') ?? ''].join('/')
  return <VisitEditor key={name} draftName={name} />
}

interface Clash {
  fields: string[]
  other: Visit
}
/** Ciò che serve per riprendere un modulo rimasto in sospeso. */
interface Unsaved {
  form: Partial<Visit>
  base: Partial<Visit>
  clash?: Clash
  gone?: boolean
}

/**
 * Note di una seduta. Se arriva da un appuntamento (?appt=), salvando
 * l'appuntamento diventa "fatto" e la visita resta collegata.
 *
 * Le modifiche si salvano da sole quando l'app va in background e dopo una pausa, come in poltrona: un blocco
 * automatico o una telefonata non cancellano le note. L'appuntamento diventa "fatto" solo con il pulsante.
 */
function VisitEditor({ draftName }: { draftName: string }) {
  const { id: patientId = '', visitId: routeVisitId } = useParams()
  const [params, setParams] = useSearchParams()
  // Visita nuova già salvata da sola: il suo id va nell'indirizzo, così una ricarica riapre quella.
  const visitId = routeVisitId ?? params.get('visita') ?? undefined
  const apptId = params.get('appt') ?? undefined
  const navigate = useNavigate()
  const toast = useToast()

  const { data } = useQuery(async () => {
    const [patient, treatments, studios, paramAppt, foundVisit] = await Promise.all([
      store.patients.get(patientId),
      store.treatmentTypes.list({ includeArchived: true }),
      store.studios.list({ includeArchived: true }),
      apptId ? store.appointments.get(apptId) : Promise.resolve(undefined),
      visitId ? store.visits.get(visitId) : apptId ? store.visits.byAppointment(apptId) : Promise.resolve(undefined),
    ])
    // Indirizzo di un'altra cartella: mai mostrare o modificare qui i dati di un altro paziente.
    const existing = foundVisit?.patientId === patientId ? foundVisit : undefined
    const foundAppt = paramAppt ?? (existing?.appointmentId ? await store.appointments.get(existing.appointmentId) : undefined)
    const appt = foundAppt?.patientId === patientId ? foundAppt : undefined
    const refDate = existing?.date ?? appt?.date ?? today()
    const last = await store.visits.lastBefore(patientId, refDate)
    const lastPerio = (await store.visits.byPatient(patientId)).find((v) => v.date < refDate && v.id !== existing?.id && hasPerioData(v.perio))
    if (!patient) dropForm(draftName)
    const unsaved = patient ? await readForm<Unsaved>(vault, draftName) : undefined
    return { patient, treatments, studios, appt, existing, last, lastPerio, unsaved }
  }, [patientId, visitId, apptId])

  const [form, setForm] = useState<Partial<Visit>>()
  const [showPerio, setShowPerio] = useState(false)
  // Il titolo non cambia mentre si scrive, anche se il salvataggio automatico ha già creato la visita.
  const [openedNew, setOpenedNew] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [autosaveError, setAutosaveError] = useState<string>()
  const [autosaved, setAutosaved] = useState(false)
  /** Stessi campi cambiati altrove: si mostra l'altra versione prima di sovrascriverla. */
  const [clash, setClash] = useState<Clash>()
  /** Visita eliminata altrove: non si ricrea da sola. */
  const [gone, setGone] = useState(false)
  /** La versione da cui parte il modulo (senza id se la visita è nuova). */
  const base = useRef<Partial<Visit>>({})
  // Avviso in attesa di decisione. Un ref e non solo lo stato: all'uscita dall'app arrivano due eventi di seguito
  // (visibilitychange e pagehide), e il secondo salvataggio parte prima che l'avviso sia a schermo.
  const pendingNotice = useRef<Error>(undefined)
  const formRef = useRef(form)
  const edits = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const put = useCallback((f: Partial<Visit>) => {
    formRef.current = f
    setForm(f)
  }, [])

  useEffect(() => {
    if (!data || form) return
    const { existing, appt, patient, unsaved } = data
    if (patient && unsaved) {
      base.current = unsaved.base
      if (unsaved.clash || unsaved.gone) pendingNotice.current = new Error('Controlla e salva di nuovo.')
      setClash(unsaved.clash)
      setGone(!!unsaved.gone)
      setDirty(true)
      setOpenedNew(!unsaved.form.id)
      return put(unsaved.form)
    }
    if (!patient || (visitId && !existing)) return
    setOpenedNew(!existing)
    base.current = existing ?? {
      patientId,
      appointmentId: appt?.id,
      date: appt?.date ?? today(),
      studioId: appt?.studioId ?? patient.studioIds[0],
      treatmentTypeId: appt?.treatmentTypeId,
      notes: '',
    }
    put(base.current)
  }, [data, form, patientId, visitId, put])

  // I salvataggi vanno in fila: quello automatico crea la visita, il pulsante aggiorna la stessa.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const persist = useCallback((byUser = false): Promise<Visit> => {
    // Vale solo la scelta di chi l'avviso lo aveva già davanti quando ha premuto Salva.
    const answered = byUser ? pendingNotice.current : undefined
    const run = queue.current.catch(() => {}).then(async () => {
      if (pendingNotice.current && pendingNotice.current !== answered) throw pendingNotice.current
      const at = edits.current
      const sent = formRef.current!
      try {
        const tidy = onlyEdits(sent, tidyForm(sent), base.current)
        const saved = await saveVisitEdit(store, tidy as Visit, base.current)
        // Quello che si è scritto durante il salvataggio resta; il resto segue la versione salvata.
        const now = formRef.current as Visit
        const after = rebase(sent as Visit, now, saved, VISIT_GROUPS)
        const next: Record<string, unknown> = { ...after.merged }
        // Salvato così com'è scritto: nel campo restano anche spazi e a capo finali, si sta ancora scrivendo.
        for (const k of Object.keys(now) as (keyof Visit)[]) if (k !== 'updatedAt' && same(tidy[k], saved[k])) next[k] = now[k]
        base.current = saved
        put(next as Partial<Visit>)
        // Il salvataggio ha portato qui una modifica altrui a un campo che intanto si stava scrivendo.
        const taken = after.fields.filter((k) => !same(tidy[k as keyof Visit], saved[k as keyof Visit]))
        if (taken.length) {
          setClash({ fields: taken, other: saved })
          pendingNotice.current = new ChangedElsewhereError(taken, saved, next as unknown as Visit)
          throw pendingNotice.current
        }
        if (edits.current === at) setDirty(false)
        pendingNotice.current = undefined
        setClash(undefined)
        setGone(false)
        dropForm(draftName)
        return saved
      } catch (e) {
        if (e instanceof ChangedElsewhereError && (e.current as unknown as Visit) !== base.current) {
          const { fields, current, merged } = e as unknown as ChangedElsewhereError<Visit>
          const { merged: next } = rebase(sent as Visit, formRef.current as Visit, merged, VISIT_GROUPS)
          pendingNotice.current = e
          base.current = current
          put(next)
          setClash({ fields, other: current })
        } else if (e instanceof GoneElsewhereError && e.what === 'visit') {
          // Il testo resta nel modulo; la visita si ricrea (nuova) solo se si preme Salva.
          const asNew = (v: Partial<Visit>) => ({ ...v, id: undefined, createdAt: undefined, updatedAt: undefined })
          base.current = asNew(base.current)
          put(asNew(formRef.current!))
          pendingNotice.current = e
          setGone(true)
        }
        throw e
      }
    })
    queue.current = run
    return run
  }, [put, draftName])

  const autosave = useCallback(() => {
    const isNew = !base.current.id
    persist().then(
      (v) => {
        setAutosaved(true)
        setAutosaveError(undefined)
        if (isNew && !routeVisitId && alive.current)
          setParams((p) => new URLSearchParams([...p, ['visita', v.id]]), { replace: true })
      },
      (e) => setAutosaveError(e instanceof Error ? e.message : String(e)), // L'avviso resta a schermo; si riprova alla prossima modifica o con il pulsante.
    )
  }, [persist, routeVisitId, setParams])
  // Con un avviso aperto la visita non si tocca (decide chi scrive, con il pulsante): si conserva solo il modulo.
  const waiting = !!clash || gone
  const stash = useCallback(() => {
    const unsaved: Unsaved = { form: formRef.current!, base: base.current, clash, gone }
    stashForm(vault, draftName, unsaved).catch(() => {})
  }, [clash, gone, draftName])
  useEffect(() => {
    if (waiting) stash()
  }, [waiting, stash])
  const canAutosave = dirty && (waiting || !!form?.date)
  useEffect(() => {
    if (!canAutosave) return
    const keep = waiting ? stash : autosave
    const t = window.setTimeout(keep, AUTOSAVE_MS)
    const flush = (e: Event) => {
      if (e.type === 'pagehide' || document.visibilityState === 'hidden') keep()
    }
    document.addEventListener('visibilitychange', flush)
    window.addEventListener('pagehide', flush)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('visibilitychange', flush)
      window.removeEventListener('pagehide', flush)
    }
  }, [canAutosave, form, autosave, waiting, stash])

  const save = useAsyncAction(async () => {
    if (!form) return
    setAutosaveError(undefined)
    const saved = await persist(true)
    // Solo se l'appuntamento è ancora di questo paziente.
    const appt = saved.appointmentId ? await store.appointments.get(saved.appointmentId) : undefined
    if (appt?.patientId === patientId) await store.appointments.setStatus(appt.id, 'fatto')
    toast('Visita salvata')
    // Se intanto si è già passati a un'altra pagina, non si torna indietro da lì.
    if (alive.current) navigate(-1)
  })

  const remove = useAsyncAction(async () => {
    if (!form?.id || !confirm('Eliminare questa visita dallo storico?')) return
    await queue.current.catch(() => {})
    await store.visits.remove(form.id)
    dropForm(draftName)
    toast('Visita eliminata')
    navigate(-1)
  })

  if (data && (!data.patient || (visitId && !data.existing && !form)))
    return (
      <main className="page">
        <PageHeader title={data.patient ? 'Visita non disponibile' : 'Paziente non trovato'} />
        <Link to={data.patient ? `/pazienti/${patientId}` : '/pazienti'}>{data.patient ? 'Torna alla cartella' : 'Torna ai pazienti'}</Link>
      </main>
    )
  if (!data || !form) return <main className="page" aria-busy="true" />
  const { patient, treatments, studios, last, lastPerio } = data
  const upd = (p: Partial<Visit>) => {
    edits.current++
    setDirty(true)
    put({ ...formRef.current, ...p })
  }
  const back = () => {
    if (dirty && !confirm('Uscire senza salvare le ultime modifiche?')) return
    dropForm(draftName)
    navigate(-1)
  }
  const shown = (v: unknown, field: string) =>
    v == null || v === ''
      ? 'vuoto'
      : field === 'perio'
        ? perioSummary(v as Visit['perio'])
        : field === 'treatmentTypeId'
          ? (treatments.find((t) => t.id === v)?.name ?? '—')
          : field === 'studioId'
            ? (studios.find((x) => x.id === v)?.name ?? '—')
            : String(v)

  return (
    <main className="page">
      <PageHeader
        back={<button className="btn btn-ghost" onClick={back}><Icon name="back" size={18} /> Indietro</button>}
        eyebrow={patient ? nameAndBirth(patient) : ''}
        title={openedNew ? 'Note della seduta' : 'Visita'}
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
        {clash && (
          <div className="callout callout-warning" role="alert">
            <p className="callout-title"><Icon name="attenzione" size={20} strokeWidth={2} /> Questa visita è cambiata altrove mentre la modificavi</p>
            {clash.fields.map((f) => (
              <div key={f}>
                <p className="small strong">{FIELD_LABEL[f] ?? f}: l’altra versione</p>
                {f === 'notes' && clash.other.notes ? (
                  <NotesText text={clash.other.notes} className="soft" />
                ) : (
                  <p className="small pre-line">{shown((clash.other as unknown as Record<string, unknown>)[f], f)}</p>
                )}
              </div>
            ))}
            <p className="small">Nel modulo c’è la tua versione. Copia ciò che ti serve, poi salva di nuovo: sostituirà l’altra.</p>
          </div>
        )}
        {(save.error || autosaveError) && !clash && <p className="error-text" role="alert">{save.error || autosaveError}</p>}
        {autosaved && !dirty && <p className="muted small" role="status">Salvata in automatico</p>}
        <div className="form-actions">
          {form.id && <button type="button" className="btn btn-danger" onClick={() => remove.run()}>Elimina</button>}
          <button className="btn btn-primary" disabled={save.busy}>
            {data.appt && data.appt.status !== 'fatto' ? 'Salva e segna come fatta' : 'Salva'}
          </button>
        </div>
      </form>
    </main>
  )
}
