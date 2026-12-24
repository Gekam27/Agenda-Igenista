import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import type { Draft } from '../data/store'
import type { Deadline, DocCategory, EcmCourse, Payment, Studio, WorkDoc, WorkDocInput } from '../data/types'
import { DEADLINE_CATEGORIES, DOC_CATEGORIES, ECM_KINDS } from '../data/types'
import { capitalize, formatDate, formatMonth, today } from '../domain/dates'
import {
  DEADLINE_CATEGORY_LABEL,
  DEADLINE_PRESETS,
  DEFAULT_ECM_START,
  DEFAULT_ECM_TARGET,
  DOC_CATEGORY_LABEL,
  PAY_MODEL_LABEL,
  addMonthsYM,
  balances,
  completeDeadline,
  deadlinePresetDate,
  daysUntil,
  deadlineState,
  earnings,
  ecmProgress,
  euro,
  expectedPaymentDate,
  monthOf,
  monthRange,
  mergeEdits,
  parseField,
  parseMonth,
  parseNum,
  trienniumFor,
  whenText,
} from '../domain/work'
import { Empty, PageHeader, Sheet, useToast } from '../ui/Feedback'
import { downloadBlob } from '../ui/format'
import { useAsyncAction, useObjectUrl, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { prepareImage } from '../ui/images'
import { NativeDateTime } from '../ui/NativeDateTime'
import { StudioBadge } from '../ui/studio'

const numText = (n: number | undefined) => (n === undefined ? '' : String(n).replace('.', ','))

function Back() {
  const navigate = useNavigate()
  return (
    <button className="btn btn-ghost" onClick={() => navigate(-1)}>
      <Icon name="back" size={18} /> Indietro
    </button>
  )
}

function NavRow({ to, title, detail, alert }: { to: string; title: string; detail: string; alert?: boolean }) {
  return (
    <Link to={to} className="row-between" style={{ color: 'var(--color-text)', minHeight: 52 }}>
      <span className="stack-sm" style={{ gap: 2 }}>
        <span className="strong">{title}</span>
        <span className={alert ? 'error-text small' : 'muted small'}>{detail}</span>
      </span>
      <Icon name="next" size={18} />
    </Link>
  )
}

// =====================================================================
// Hub: compensi del mese, da incassare, ECM, scadenze, documenti
// =====================================================================

export function Work() {
  const [params, setParams] = useSearchParams()
  const now = today()
  const month = parseMonth(params.get('mese') ?? '') ?? monthOf(now)
  const [payment, setPayment] = useState<Partial<Payment>>()
  const [showAllDue, setShowAllDue] = useState(false)
  const [showAllPaid, setShowAllPaid] = useState(false)

  const { data } = useQuery(async () => {
    const months = Array.from({ length: 12 }, (_, i) => addMonthsYM(monthOf(now), -11 + i))
    const from = monthRange(months[0] < month ? months[0] : month).from
    const to = monthRange(month > months[11] ? month : months[11]).to
    const settings = await store.settings.get()
    const [studios, appts, savedPayments, ecm, deadlines, docs] = await Promise.all([
      store.studios.list({ includeArchived: true }),
      store.appointments.worked(from, to),
      store.payments.list(),
      store.ecm.list(),
      store.deadlines.list(),
      store.docs.list(),
    ])
    // Mesi scritti a mano nel campo di testo prima che venissero controllati ("11/2026").
    const payments = savedPayments.map((p) => ({ ...p, month: parseMonth(p.month) ?? monthOf(p.date) }))
    const inMonth = appts.filter((a) => monthOf(a.date) === month)
    const start = settings.ecmTrienniumStart ?? trienniumFor(Number(now.slice(0, 4)))
    return {
      studios,
      byId: new Map(studios.map((s) => [s.id, s])),
      monthEarnings: earnings(studios, inMonth, { months: [month], now }),
      monthPayments: payments.filter((p) => p.month === month),
      // Solo i mesi chiusi (o quello in corso) con qualcosa ancora da incassare.
      due: balances(studios, appts, payments, months.filter((m) => m <= monthOf(now))).filter((b) => b.due > 0.009),
      payments,
      ecm: ecmProgress(ecm, start, settings.ecmTarget ?? DEFAULT_ECM_TARGET, now),
      deadlines,
      docs,
    }
  }, [month])

  if (!data) return <main className="page" aria-busy="true" />
  const total = data.monthEarnings.reduce((t, e) => t + e.earned, 0)
  const planned = data.monthEarnings.reduce((t, e) => t + e.planned, 0)
  const received = data.monthPayments.reduce((t, p) => t + p.amount, 0)
  const noPay = data.studios.filter((s) => !s.archived && !s.pay)
  const overdue = data.deadlines.filter((d) => deadlineState(d, now) === 'scaduta').length
  const soon = data.deadlines.filter((d) => deadlineState(d, now) === 'imminente').length
  const expiringDocs = data.docs.filter((d) => d.expires && daysUntil(d.expires, now) <= 30).length
  const totalDue = data.due.reduce((t, b) => t + b.due, 0)
  const go = (m: string) => setParams(m === monthOf(now) ? {} : { mese: m }, { replace: true })

  return (
    <main className="page">
      <PageHeader back={<Back />} title="Lavoro" />

      <section className="box" aria-label="Compensi del mese">
        <div className="row-between">
          <p className="eyebrow">Compensi · {capitalize(formatMonth(month))}</p>
          <div className="row" style={{ gap: 0 }}>
            <button className="btn btn-ghost" style={{ padding: '0 10px' }} onClick={() => go(addMonthsYM(month, -1))} aria-label="Mese prima"><Icon name="back" /></button>
            <button className="btn btn-ghost" style={{ padding: '0 10px' }} onClick={() => go(addMonthsYM(month, 1))} aria-label="Mese dopo"><Icon name="next" /></button>
          </div>
        </div>
        <p className="row wrap" style={{ alignItems: 'baseline', gap: 10 }}>
          <span className="big-number num">{euro(total, 0)}</span>
          <span className="muted">maturati</span>
        </p>
        <p className="soft small">
          {planned > 0 && `Altri ${euro(planned, 0)} ancora previsti. `}
          Incassati per questo mese: {euro(received, 0)}. Importi lordi, calcolati dalle sedute segnate come fatte.
        </p>
        {data.monthEarnings.map((e) => {
          const s = data.byId.get(e.studioId)
          const got = data.monthPayments.filter((p) => p.studioId === e.studioId).reduce((t, p) => t + p.amount, 0)
          return (
            <div key={e.studioId} className="row" style={{ gap: 10, alignItems: 'center' }}>
              <StudioBadge studio={s} size={28} />
              <div className="grow stack-sm" style={{ gap: 2 }}>
                <p className="strong">{s?.name}</p>
                <p className="muted small">
                  {e.model ? PAY_MODEL_LABEL[e.model] : 'Compenso non impostato'} · {e.sessions} {e.sessions === 1 ? 'seduta' : 'sedute'} · {e.days} {e.days === 1 ? 'giorno' : 'giorni'}
                  {got > 0 && ` · incassati ${euro(got, 0)}`}
                </p>
                {e.incomplete && (
                  <Link to={`/studi/${e.studioId}`} className="small error-text">
                    {s?.pay ? 'Mancano dei prezzi nel listino: completali' : 'Imposta come ti paga questo studio'}
                  </Link>
                )}
              </div>
              <p className="strong num">{euro(e.earned, 0)}</p>
            </div>
          )
        })}
        {data.monthEarnings.length === 0 && <p className="muted">Nessuna seduta in questo mese.</p>}
        {noPay.length > 0 && data.monthEarnings.length > 0 && !data.monthEarnings.some((e) => e.incomplete) && (
          <p className="muted small">
            Senza compenso impostato: {noPay.map((s) => s.name).join(', ')}. <Link to="/studi">Imposta</Link>
          </p>
        )}
        <button className="btn" onClick={() => setPayment({ month, date: now })}>
          <Icon name="plus" size={18} /> Segna un pagamento ricevuto
        </button>
      </section>

      <section className="box" aria-label="Da incassare">
        <p className="eyebrow">Da incassare{totalDue > 0 ? ` · ${euro(totalDue, 0)}` : ''}</p>
        {data.due.length === 0 && <p className="muted">Nulla in sospeso negli ultimi 12 mesi.</p>}
        {(showAllDue ? data.due : data.due.slice(0, 5)).map((b) => {
          const s = data.byId.get(b.studioId)
          const by = expectedPaymentDate(b.month, s?.pay)
          const late = by && daysUntil(by, now) < 0
          return (
            <button
              key={`${b.month}-${b.studioId}`}
              type="button"
              className="row"
              style={{ gap: 10, alignItems: 'center', textAlign: 'left', background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', minHeight: 44 }}
              onClick={() => setPayment({ studioId: b.studioId, month: b.month, date: now, amount: b.due })}
            >
              <StudioBadge studio={s} size={24} />
              <span className="grow stack-sm" style={{ gap: 2 }}>
                <span className="strong">{s?.name} · {formatMonth(b.month)}</span>
                <span className={late ? 'error-text small' : 'muted small'}>
                  Maturati {euro(b.earned, 0)}{b.received ? `, ricevuti ${euro(b.received, 0)}` : ''}
                  {by ? ` · ${late ? 'doveva pagare entro' : 'paga di solito entro'} il ${formatDate(by)}` : ''}
                </span>
              </span>
              <span className="strong num">{euro(b.due, 0)}</span>
            </button>
          )
        })}
        {data.due.length > 5 && !showAllDue && (
          <button className="btn btn-ghost small" onClick={() => setShowAllDue(true)}>Mostra tutti ({data.due.length})</button>
        )}
      </section>

      {data.payments.length > 0 && (
        <section className="box" aria-label="Pagamenti ricevuti">
          <p className="eyebrow">Ultimi pagamenti ricevuti</p>
          {(showAllPaid ? data.payments : data.payments.slice(0, 8)).map((p) => (
            <button
              key={p.id}
              type="button"
              className="row-between small"
              style={{ background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', minHeight: 40, textAlign: 'left' }}
              onClick={() => setPayment(p)}
            >
              <span>
                {formatDate(p.date)} · {data.byId.get(p.studioId)?.name ?? 'Studio'} <span className="muted">({formatMonth(p.month)}{p.reference ? `, ${p.reference}` : ''})</span>
              </span>
              <span className="strong num">{euro(p.amount)}</span>
            </button>
          ))}
          {data.payments.length > 8 && !showAllPaid && (
            <button className="btn btn-ghost small" onClick={() => setShowAllPaid(true)}>Mostra tutti ({data.payments.length})</button>
          )}
        </section>
      )}

      <section className="box" aria-label="Formazione e documenti">
        <p className="eyebrow">Professione</p>
        <div className="stack-sm">
          <NavRow
            to="/lavoro/ecm"
            title={`ECM ${data.ecm.from}–${data.ecm.to}: ${numText(data.ecm.total)} di ${data.ecm.target} crediti`}
            detail={data.ecm.remaining ? `Ne mancano ${numText(data.ecm.remaining)}: circa ${data.ecm.perYearLeft} l'anno` : 'Obiettivo raggiunto'}
          />
          <div className="meter" aria-hidden="true"><div style={{ width: `${Math.min(100, (data.ecm.total / Math.max(1, data.ecm.target)) * 100)}%` }} /></div>
        </div>
        <NavRow
          to="/lavoro/scadenze"
          title="Scadenze"
          detail={overdue ? `${overdue} scadute, ${soon} entro 30 giorni` : soon ? `${soon} entro 30 giorni` : `${data.deadlines.filter((d) => !d.done).length} in programma`}
          alert={overdue > 0}
        />
        <NavRow
          to="/lavoro/documenti"
          title="Documenti"
          detail={`${data.docs.length} salvati, cifrati${expiringDocs ? ` · ${expiringDocs} in scadenza` : ''}`}
          alert={expiringDocs > 0}
        />
        <NavRow to="/studi" title="Studi e compensi" detail="Come ti paga ogni studio, listino per tipo di seduta" />
      </section>

      {payment && <PaymentSheet initial={payment} studios={data.studios} onClose={() => setPayment(undefined)} />}
    </main>
  )
}

function PaymentSheet({ initial, studios, onClose }: { initial: Partial<Payment>; studios: Studio[]; onClose: () => void }) {
  const toast = useToast()
  // Anche gli archiviati, in fondo: l'ultimo pagamento arriva spesso quando non ci lavori più.
  const active = [...studios.filter((s) => !s.archived), ...studios.filter((s) => s.archived)]
  const [f, setF] = useState({ ...initial, studioId: initial.studioId ?? active[0]?.id, amountText: numText(initial.amount) })
  const upd = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const save = useAsyncAction(async () => {
    const amount = parseNum(f.amountText)
    const month = parseMonth(f.month)
    if (!f.studioId) throw new Error('Scegli lo studio.')
    if (!amount || amount <= 0) throw new Error("Scrivi l'importo.")
    if (!f.date || !month) throw new Error('Servono la data e il mese (come 11/2026).')
    const mine = {
      id: f.id,
      studioId: f.studioId,
      date: f.date,
      month,
      amount,
      method: f.method,
      reference: f.reference?.trim() || undefined,
      notes: f.notes?.trim() || undefined,
    }
    await store.payments.save(mergeEdits<Draft<Payment>>(initial, mine, f.id ? (await store.payments.list()).find((p) => p.id === f.id) : undefined))
    toast('Pagamento salvato')
    onClose()
  })
  const remove = useAsyncAction(async () => {
    if (!f.id || !confirm('Eliminare questo pagamento?')) return
    await store.payments.remove(f.id)
    toast('Pagamento eliminato')
    onClose()
  })
  return (
    <Sheet title={f.id ? 'Modifica pagamento' : 'Pagamento ricevuto'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <label className="field">
          <span>Studio</span>
          <select className="input" value={f.studioId ?? ''} onChange={(e) => upd({ studioId: e.target.value })}>
            {active.map((s) => <option key={s.id} value={s.id}>{s.name}{s.archived ? ' (archiviato)' : ''}</option>)}
          </select>
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Importo lordo (€)</span>
            <input className="input num" inputMode="decimal" value={f.amountText} onChange={(e) => upd({ amountText: e.target.value })} placeholder="0,00" autoFocus={!f.id} />
          </label>
          <label className="field">
            <span>Arrivato il</span>
            <NativeDateTime className="input" type="date" value={f.date ?? ''} onChange={(e) => upd({ date: e.target.value })} />
          </label>
        </div>
        <div className="grid-2">
          <label className="field">
            <span>Per il lavoro di</span>
            <input className="input" type="month" placeholder="Es. 11/2026" value={f.month ?? ''} onChange={(e) => upd({ month: e.target.value })} />
          </label>
          <label className="field">
            <span>Come</span>
            <select className="input" value={f.method ?? ''} onChange={(e) => upd({ method: (e.target.value || undefined) as Payment['method'] })}>
              <option value="">—</option>
              <option value="bonifico">Bonifico</option>
              <option value="contanti">Contanti</option>
              <option value="assegno">Assegno</option>
              <option value="altro">Altro</option>
            </select>
          </label>
        </div>
        <label className="field">
          <span>Fattura o ricevuta n.</span>
          <input className="input" value={f.reference ?? ''} onChange={(e) => upd({ reference: e.target.value })} placeholder="Es. 12/2026" />
        </label>
        <label className="field">
          <span>Note</span>
          <input className="input" value={f.notes ?? ''} onChange={(e) => upd({ notes: e.target.value })} />
        </label>
        {(save.error || remove.error) && <p role="alert" className="error-text">{save.error || remove.error}</p>}
        <div className="form-actions">
          {f.id && <button type="button" className="btn btn-danger" onClick={() => remove.run()} disabled={remove.busy}>Elimina</button>}
          <button className="btn btn-primary" disabled={save.busy}>Salva</button>
        </div>
      </form>
    </Sheet>
  )
}

// =====================================================================
// ECM
// =====================================================================

export function EcmPage() {
  const now = today()
  const [edit, setEdit] = useState<Partial<EcmCourse> & { creditsText?: string; file?: File }>()
  const [cfg, setCfg] = useState(false)
  const { data } = useQuery(async () => {
    const settings = await store.settings.get()
    const start = settings.ecmTrienniumStart ?? trienniumFor(Number(now.slice(0, 4)))
    const target = settings.ecmTarget ?? DEFAULT_ECM_TARGET
    const [all, docs] = await Promise.all([store.ecm.list(), store.docs.list()])
    return { settings, start, target, all, docIds: new Set(docs.map((d) => d.id)), p: ecmProgress(all, start, target, now) }
  }, [])
  if (!data) return <main className="page" aria-busy="true" />
  const { p } = data
  const older = data.all.filter((c) => !p.courses.includes(c))
  return (
    <main className="page">
      <PageHeader
        back={<Back />}
        title="Crediti ECM"
        action={<button className="btn btn-primary" onClick={() => setEdit({ date: now, kind: 'FAD' })}><Icon name="plus" size={18} /> Corso</button>}
      />
      <section className="box">
        <div className="row-between">
          <p className="eyebrow">Triennio {p.from}–{p.to}</p>
          <button className="btn btn-ghost small" onClick={() => setCfg(true)}>Modifica</button>
        </div>
        <p className="row wrap" style={{ alignItems: 'baseline', gap: 10 }}>
          <span className="big-number num">{numText(p.total)}</span>
          <span className="muted">di {p.target} crediti</span>
        </p>
        <div className="meter" aria-hidden="true"><div style={{ width: `${Math.min(100, (p.total / Math.max(1, p.target)) * 100)}%` }} /></div>
        <p className="soft small">
          {p.remaining ? `Ne mancano ${numText(p.remaining)}: circa ${p.perYearLeft} per ogni anno che resta.` : 'Obiettivo del triennio raggiunto.'}
        </p>
        <div className="grid-3">
          {p.byYear.map((y) => (
            <div key={y.year} className="stack-sm" style={{ gap: 2 }}>
              <p className="strong num">{numText(y.credits)}</p>
              <p className="muted small">{y.year}</p>
            </div>
          ))}
        </div>
        {Object.keys(p.byKind).length > 0 && (
          <p className="muted small">{Object.entries(p.byKind).map(([k, v]) => `${k} ${numText(v)}`).join(' · ')}</p>
        )}
        <p className="muted small">
          L'obbligo standard è di {DEFAULT_ECM_TARGET} crediti per triennio; esoneri, riduzioni e bonus (per esempio il dossier formativo) lo cambiano.
          Il conteggio ufficiale è quello di Co.Ge.A.P.S.: qui tieni il tuo, con gli attestati a portata di mano.
        </p>
      </section>

      {p.courses.length === 0 && <Empty><p>Aggiungi i corsi ECM fatti in questo triennio.</p></Empty>}
      <div className="stack" style={{ gap: 8 }}>
        {[...p.courses, ...older].map((c, i) => (
          <div key={c.id} className="stack-sm">
            {i === p.courses.length && <p className="eyebrow" style={{ marginTop: 8 }}>{older.some((o) => Number(o.date.slice(0, 4)) > p.to) ? 'Altri trienni' : 'Trienni precedenti'}</p>}
            <button type="button" className="card" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setEdit({ ...c, creditsText: numText(c.credits) })}>
              <div className="grow stack-sm" style={{ gap: 2 }}>
                <p className="strong">{c.title}</p>
                <p className="muted small">{formatDate(c.date)} · {c.kind}{c.provider ? ` · ${c.provider}` : ''}{c.docId && data.docIds.has(c.docId) ? ' · attestato' : ''}</p>
              </div>
              <p className="strong num">{numText(c.credits)}</p>
            </button>
          </div>
        ))}
      </div>

      {edit && <EcmSheet edit={edit} setEdit={setEdit} hasDoc={!!edit.docId && data.docIds.has(edit.docId)} />}
      {cfg && <EcmConfigSheet start={data.start} target={data.target} onClose={() => setCfg(false)} />}
    </main>
  )
}

function EcmSheet({ edit, setEdit, hasDoc }: { edit: Partial<EcmCourse> & { creditsText?: string; file?: File }; setEdit: (e?: typeof edit) => void; hasDoc: boolean }) {
  const toast = useToast()
  const [start] = useState(edit)
  const upd = (p: Partial<typeof edit>) => setEdit({ ...edit, ...p })
  const save = useAsyncAction(async () => {
    const credits = parseNum(edit.creditsText)
    if (!edit.title?.trim()) throw new Error('Scrivi il titolo del corso.')
    if (credits === undefined || credits < 0) throw new Error('Scrivi i crediti.')
    if (!edit.date) throw new Error('Serve la data.')
    let docId = edit.docId
    if (edit.file) {
      const file = await prepareDoc(edit.file)
      // Se l'attestato è stato cancellato dai documenti se ne crea uno nuovo; se c'è, si cambia solo il file.
      const old = docId ? await store.docs.get(docId) : undefined
      const doc = await store.docs.save({
        id: old?.id,
        title: old?.title ?? `Attestato ECM: ${edit.title.trim()}`,
        category: old?.category ?? 'ecm',
        date: old?.date ?? edit.date,
        expires: old?.expires,
        notes: old?.notes,
        ...file,
      })
      docId = doc.id
      // Se il salvataggio del corso non riesce, riprovando non si crea un secondo documento.
      setEdit({ ...edit, docId, file: undefined })
    }
    const mine = {
      id: edit.id,
      title: edit.title.trim(),
      provider: edit.provider?.trim() || undefined,
      date: edit.date,
      credits,
      kind: edit.kind ?? 'FAD',
      docId,
      notes: edit.notes?.trim() || undefined,
    }
    await store.ecm.save(mergeEdits<Draft<EcmCourse>>(start, mine, edit.id ? (await store.ecm.list()).find((c) => c.id === edit.id) : undefined))
    toast('Corso salvato')
    setEdit(undefined)
  })
  const remove = useAsyncAction(async () => {
    if (!edit.id || !confirm('Eliminare questo corso? L’attestato resta tra i documenti.')) return
    await store.ecm.remove(edit.id)
    setEdit(undefined)
  })
  return (
    <Sheet title={edit.id ? 'Modifica corso' : 'Nuovo corso ECM'} onClose={() => setEdit(undefined)}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <label className="field">
          <span>Titolo</span>
          <input className="input" value={edit.title ?? ''} onChange={(e) => upd({ title: e.target.value })} autoFocus={!edit.id} required />
        </label>
        <label className="field">
          <span>Provider</span>
          <input className="input" value={edit.provider ?? ''} onChange={(e) => upd({ provider: e.target.value })} placeholder="Chi ha organizzato il corso" />
        </label>
        <div className="grid-3">
          <label className="field">
            <span>Crediti</span>
            <input className="input num" inputMode="decimal" value={edit.creditsText ?? ''} onChange={(e) => upd({ creditsText: e.target.value })} />
          </label>
          <label className="field">
            <span>Tipo</span>
            <select className="input" value={edit.kind ?? 'FAD'} onChange={(e) => upd({ kind: e.target.value as EcmCourse['kind'] })}>
              {ECM_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Data</span>
            <NativeDateTime className="input" type="date" value={edit.date ?? ''} onChange={(e) => upd({ date: e.target.value })} />
          </label>
        </div>
        <label className="field">
          <span>{hasDoc ? 'Sostituisci l’attestato' : 'Attestato (foto o PDF)'}</span>
          <input className="input" type="file" accept="image/*,application/pdf" onChange={(e) => upd({ file: e.target.files?.[0] })} />
        </label>
        {hasDoc && edit.docId && <DocOpenButton id={edit.docId} label="Apri l’attestato" />}
        <label className="field">
          <span>Note</span>
          <input className="input" value={edit.notes ?? ''} onChange={(e) => upd({ notes: e.target.value })} />
        </label>
        {(save.error || remove.error) && <p role="alert" className="error-text">{save.error || remove.error}</p>}
        <div className="form-actions">
          {edit.id && <button type="button" className="btn btn-danger" onClick={() => remove.run()}>Elimina</button>}
          <button className="btn btn-primary" disabled={save.busy}>Salva</button>
        </div>
      </form>
    </Sheet>
  )
}

function EcmConfigSheet({ start, target, onClose }: { start: number; target: number; onClose: () => void }) {
  const [s, setS] = useState(String(start))
  const [t, setT] = useState(String(target))
  const save = useAsyncAction(async () => {
    const st = Number(s)
    const tg = parseNum(t)
    if (!Number.isInteger(st) || st < 2000 || st > 2100) throw new Error('Anno non valido.')
    if (tg === undefined || tg < 0) throw new Error('Obiettivo non valido.')
    const settings = await store.settings.get()
    // Il triennio in corso non si salva: così a fine triennio si passa da soli al successivo.
    const current = trienniumFor(Number(today().slice(0, 4)))
    await store.settings.save({ ...settings, ecmTrienniumStart: st === current ? undefined : st, ecmTarget: tg })
    onClose()
  })
  return (
    <Sheet title="Obiettivo ECM" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <div className="grid-2">
          <label className="field">
            <span>Il triennio inizia nel</span>
            <input className="input num" inputMode="numeric" value={s} onChange={(e) => setS(e.target.value)} />
          </label>
          <label className="field">
            <span>Crediti da fare</span>
            <input className="input num" inputMode="decimal" value={t} onChange={(e) => setT(e.target.value)} />
          </label>
        </div>
        <p className="muted small">
          Triennio in corso: {DEFAULT_ECM_START}–{DEFAULT_ECM_START + 2}, {DEFAULT_ECM_TARGET} crediti. Se hai esoneri o riduzioni, metti qui il tuo numero
          (lo trovi nel tuo profilo su Co.Ge.A.P.S.).
        </p>
        {save.error && <p role="alert" className="error-text">{save.error}</p>}
        <div className="form-actions"><button className="btn btn-primary" disabled={save.busy}>Salva</button></div>
      </form>
    </Sheet>
  )
}

// =====================================================================
// Scadenze
// =====================================================================

export function DeadlinesPage() {
  const now = today()
  const toast = useToast()
  const [edit, setEdit] = useState<Partial<Deadline> & { amountText?: string }>()
  const { data: list } = useQuery(() => store.deadlines.list(), [])
  const done = useAsyncAction(async (d: Deadline) => {
    const cur = (await store.deadlines.list()).find((x) => x.id === d.id)
    if (!cur) return
    const next = completeDeadline(cur, now)
    if (next !== cur) await store.deadlines.save(next)
    toast(d.repeat === 'annuale' ? `Fatto: la prossima è il ${formatDate(next.due)}` : 'Fatto')
  })
  if (!list) return <main className="page" aria-busy="true" />
  const open = list.filter((d) => !d.done)
  const closed = list.filter((d) => d.done)
  const missingPresets = DEADLINE_PRESETS.filter((p) => !list.some((d) => d.title === p.title))
  const addPreset = (p: (typeof DEADLINE_PRESETS)[number]) =>
    setEdit({ title: p.title, category: p.category, due: deadlinePresetDate(p, now), repeat: p.repeat, notes: p.notes })
  return (
    <main className="page">
      <PageHeader
        back={<Back />}
        title="Scadenze"
        action={<button className="btn btn-primary" onClick={() => setEdit({ due: now, repeat: 'annuale', category: 'altro' })}><Icon name="plus" size={18} /> Nuova</button>}
      />
      <p className="soft">Albo, assicurazione, PEC e tutto quello che si rinnova. Quelle vicine compaiono anche in Oggi, 30 giorni prima.</p>
      {missingPresets.length > 0 && (
        <section className="box">
          <p className="eyebrow">Aggiungi con un tocco</p>
          <div className="row wrap" style={{ gap: 8 }}>
            {missingPresets.map((p) => (
              <button key={p.title} className="chip" style={{ cursor: 'pointer', whiteSpace: 'normal', textAlign: 'left', maxWidth: '100%', borderRadius: 14 }} onClick={() => addPreset(p)}>
                <Icon name="plus" size={14} /> {p.title}
              </button>
            ))}
          </div>
        </section>
      )}

      {open.length === 0 && <Empty><p>Nessuna scadenza in programma.</p></Empty>}
      <div className="stack" style={{ gap: 8 }}>
        {open.map((d) => {
          const st = deadlineState(d, now)
          const days = daysUntil(d.due, now)
          return (
            <div key={d.id} className="card" style={{ alignItems: 'center' }}>
              <button type="button" className="grow stack-sm" style={{ gap: 2, textAlign: 'left', background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer' }}
                onClick={() => setEdit({ ...d, amountText: numText(d.amount) })}>
                <span className="strong">{d.title}</span>
                <span className={st === 'scaduta' ? 'error-text small' : st === 'imminente' ? 'small strong' : 'muted small'}>
                  {formatDate(d.due)} · {whenText(days)} · {DEADLINE_CATEGORY_LABEL[d.category]}{d.repeat === 'annuale' ? ' · ogni anno' : ''}{d.amount ? ` · ${euro(d.amount)}` : ''}
                </span>
              </button>
              <button className="btn" onClick={() => done.run(d)} disabled={done.busy} aria-label={`Segna fatta: ${d.title}`}>
                <Icon name="fatto" size={18} /> Fatto
              </button>
            </div>
          )
        })}
      </div>


      {closed.length > 0 && (
        <section className="stack-sm">
          <p className="eyebrow">Fatte</p>
          {closed.map((d) => (
            <button key={d.id} type="button" className="row-between small" style={{ background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', minHeight: 40 }}
              onClick={() => setEdit({ ...d, amountText: numText(d.amount) })}>
              <span>{d.title}</span>
              <span className="muted">{d.lastDoneAt ? formatDate(d.lastDoneAt) : formatDate(d.due)}</span>
            </button>
          ))}
        </section>
      )}
      {edit && <DeadlineSheet edit={edit} setEdit={setEdit} />}
    </main>
  )
}

function DeadlineSheet({ edit, setEdit }: { edit: Partial<Deadline> & { amountText?: string }; setEdit: (e?: typeof edit) => void }) {
  const toast = useToast()
  const [start] = useState(edit)
  const upd = (p: Partial<typeof edit>) => setEdit({ ...edit, ...p })
  const save = useAsyncAction(async () => {
    if (!edit.title?.trim()) throw new Error('Scrivi cosa scade.')
    if (!edit.due) throw new Error('Serve la data.')
    const amount = parseField(edit.amountText)
    if (amount !== undefined && !(amount >= 0)) throw new Error("L'importo non si legge: scrivilo come 120 o 120,50.")
    const repeat = edit.repeat ?? 'nessuna'
    const mine = {
      id: edit.id,
      title: edit.title.trim(),
      category: edit.category ?? 'altro',
      due: edit.due,
      repeat,
      amount,
      notes: edit.notes?.trim() || undefined,
      // Una che si ripete non è mai chiusa; con una data nuova è di nuovo da fare.
      done: repeat === 'annuale' ? undefined : edit.done,
      lastDoneAt: edit.due === start.due ? edit.lastDoneAt : undefined,
    }
    await store.deadlines.save(mergeEdits<Draft<Deadline>>(start, mine, edit.id ? (await store.deadlines.list()).find((d) => d.id === edit.id) : undefined))
    toast('Scadenza salvata')
    setEdit(undefined)
  })
  const remove = useAsyncAction(async () => {
    if (!edit.id || !confirm('Eliminare questa scadenza?')) return
    await store.deadlines.remove(edit.id)
    setEdit(undefined)
  })
  return (
    <Sheet title={edit.id ? 'Modifica scadenza' : 'Nuova scadenza'} onClose={() => setEdit(undefined)}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <label className="field">
          <span>Cosa</span>
          <input className="input" value={edit.title ?? ''} onChange={(e) => upd({ title: e.target.value })} autoFocus={!edit.id} required />
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Scade il</span>
            <NativeDateTime className="input" type="date" value={edit.due ?? ''} onChange={(e) => upd({ due: e.target.value })} />
          </label>
          <label className="field">
            <span>Categoria</span>
            <select className="input" value={edit.category ?? 'altro'} onChange={(e) => upd({ category: e.target.value as Deadline['category'] })}>
              {DEADLINE_CATEGORIES.map((c) => <option key={c} value={c}>{DEADLINE_CATEGORY_LABEL[c]}</option>)}
            </select>
          </label>
        </div>
        <div className="grid-2">
          <label className="field">
            <span>Importo (€)</span>
            <input className="input num" inputMode="decimal" value={edit.amountText ?? ''} onChange={(e) => upd({ amountText: e.target.value })} placeholder="Facoltativo" />
          </label>
          <label className="checkbox" style={{ alignSelf: 'end', minHeight: 44 }}>
            <input type="checkbox" checked={edit.repeat === 'annuale'} onChange={(e) => upd({ repeat: e.target.checked ? 'annuale' : 'nessuna' })} />
            Si ripete ogni anno
          </label>
        </div>
        <label className="field">
          <span>Note</span>
          <input className="input" value={edit.notes ?? ''} onChange={(e) => upd({ notes: e.target.value })} />
        </label>
        {edit.done && (
          <label className="checkbox">
            <input type="checkbox" checked={!edit.done} onChange={(e) => upd({ done: !e.target.checked })} />
            Riapri (non è ancora fatta)
          </label>
        )}
        {(save.error || remove.error) && <p role="alert" className="error-text">{save.error || remove.error}</p>}
        <div className="form-actions">
          {edit.id && <button type="button" className="btn btn-danger" onClick={() => remove.run()}>Elimina</button>}
          <button className="btn btn-primary" disabled={save.busy}>Salva</button>
        </div>
      </form>
    </Sheet>
  )
}

// =====================================================================
// Documenti
// =====================================================================

function fileSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
}

function DocOpenButton({ id, label = 'Apri' }: { id: string; label?: string }) {
  const open = useAsyncAction(async () => {
    const [doc, blob] = await Promise.all([store.docs.get(id), store.docs.file(id)])
    if (!doc || !blob) throw new Error('File non trovato.')
    downloadBlob(blob, doc.fileName)
  })
  return (
    <>
      <button type="button" className="btn" onClick={() => open.run()} disabled={open.busy}>
        <Icon name="pdf" size={18} /> {label}
      </button>
      {open.error && <p role="alert" className="error-text">{open.error}</p>}
    </>
  )
}

function DocThumb({ doc }: { doc: WorkDoc }) {
  const url = useObjectUrl(doc.mime.startsWith('image/') ? () => store.docs.thumb(doc.id) : null, [doc.id, doc.updatedAt])
  return (
    <span
      aria-hidden="true"
      style={{ width: 44, height: 44, borderRadius: 10, flex: 'none', display: 'grid', placeItems: 'center', overflow: 'hidden', background: 'var(--color-surface-sunken, rgba(127,127,127,.12))' }}
    >
      {url ? <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Icon name={doc.mime.startsWith('image/') ? 'foto' : 'pdf'} size={22} />}
    </span>
  )
}

/** Il cloud accetta file fino a 10 MB (migrazione 0001), compresi i pochi byte in più della cifratura. */
const MAX_DOC = 10 * 1024 * 1024 - 1024
const checkSize = (b: Blob) => {
  if (b.size > MAX_DOC) throw new Error('Il file è troppo grande (massimo 10 MB).')
}

/** Il file pronto da salvare: le foto si ridimensionano e perdono i dati EXIF (come la posizione). */
async function prepareDoc(file: File): Promise<{ file: Blob; fileName: string; thumb?: Blob }> {
  if (!file.size) throw new Error('Il file è vuoto.')
  if (!file.type.startsWith('image/')) {
    checkSize(file)
    return { file, fileName: file.name }
  }
  const { image, thumb } = await prepareImage(file).catch(() => {
    throw new Error('Questa foto non si riesce a leggere: prova con un JPEG, un PNG o un PDF.')
  })
  checkSize(image)
  return { file: image, fileName: file.name.replace(/\.[^.]+$/, '') + '.jpg', thumb }
}

export function DocsPage() {
  const now = today()
  const [edit, setEdit] = useState<Partial<WorkDoc> & { file?: File }>()
  const { data: docs } = useQuery(() => store.docs.list(), [])
  if (!docs) return <main className="page" aria-busy="true" />
  const groups = DOC_CATEGORIES.map((c) => ({ c, items: docs.filter((d) => d.category === c) })).filter((g) => g.items.length)
  return (
    <main className="page">
      <PageHeader
        back={<Back />}
        title="Documenti"
        action={<button className="btn btn-primary" onClick={() => setEdit({ date: now, category: 'altro' })}><Icon name="plus" size={18} /> Nuovo</button>}
      />
      <p className="soft">Carta d'identità, laurea, iscrizione all'albo, polizza, contratti con gli studi. Restano cifrati come le schede dei pazienti.</p>
      {docs.length === 0 && <Empty><p>Fotografa o carica i tuoi documenti di lavoro.</p></Empty>}
      {groups.map((g) => (
        <section key={g.c} className="stack-sm">
          <p className="eyebrow">{DOC_CATEGORY_LABEL[g.c]}</p>
          {g.items.map((d) => {
            const days = d.expires ? daysUntil(d.expires, now) : undefined
            return (
              <button key={d.id} type="button" className="card" style={{ textAlign: 'left', cursor: 'pointer', alignItems: 'center' }} onClick={() => setEdit(d)}>
                <DocThumb doc={d} />
                <div className="grow stack-sm" style={{ gap: 2 }}>
                  <p className="strong">{d.title}</p>
                  <p className={days !== undefined && days <= 30 ? 'error-text small' : 'muted small'}>
                    {d.expires ? `Scade il ${formatDate(d.expires)} (${whenText(days!)})` : formatDate(d.date)} · {fileSize(d.size)}
                  </p>
                </div>
              </button>
            )
          })}
        </section>
      ))}
      {edit && <DocSheet edit={edit} setEdit={setEdit} />}
    </main>
  )
}

function DocSheet({ edit, setEdit }: { edit: Partial<WorkDoc> & { file?: File }; setEdit: (e?: typeof edit) => void }) {
  const toast = useToast()
  const [start] = useState(edit)
  const upd = (p: Partial<typeof edit>) => setEdit({ ...edit, ...p })
  const save = useAsyncAction(async () => {
    if (!edit.id && !edit.file) throw new Error('Scegli il file o scatta una foto.')
    if (!edit.title?.trim()) throw new Error('Dai un nome al documento.')
    const file = edit.file ? await prepareDoc(edit.file) : undefined
    const mine: WorkDocInput = {
      id: edit.id,
      title: edit.title.trim(),
      category: edit.category ?? 'altro',
      date: edit.date ?? today(),
      expires: edit.expires || undefined,
      notes: edit.notes?.trim() || undefined,
    }
    const { id, title, category, date, expires, notes } = mergeEdits<WorkDocInput>(start, mine, edit.id ? await store.docs.get(edit.id) : undefined)
    await store.docs.save({ id, title, category, date, expires, notes, ...file })
    toast('Documento salvato')
    setEdit(undefined)
  })
  const remove = useAsyncAction(async () => {
    if (!edit.id || !confirm('Eliminare questo documento per sempre?')) return
    await store.docs.remove(edit.id)
    // Il corso ECM che lo usava come attestato non deve puntare a un documento che non c'è più.
    for (const c of await store.ecm.list()) if (c.docId === edit.id) await store.ecm.save({ ...c, docId: undefined })
    setEdit(undefined)
  })
  return (
    <Sheet title={edit.id ? 'Documento' : 'Nuovo documento'} onClose={() => setEdit(undefined)}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        {edit.id && <DocOpenButton id={edit.id} label={`Apri ${edit.fileName ?? ''}`} />}
        <label className="field">
          <span>{edit.id ? 'Sostituisci il file' : 'File o foto'}</span>
          <input
            className="input"
            type="file"
            accept="image/*,application/pdf"
            onChange={(e) => {
              const file = e.target.files?.[0]
              upd({ file, title: edit.title || file?.name.replace(/\.[^.]+$/, '') })
            }}
          />
        </label>
        <label className="field">
          <span>Nome</span>
          <input className="input" value={edit.title ?? ''} onChange={(e) => upd({ title: e.target.value })} placeholder="Es. Polizza RC 2027" />
        </label>
        <label className="field">
          <span>Categoria</span>
          <select className="input" value={edit.category ?? 'altro'} onChange={(e) => upd({ category: e.target.value as DocCategory })}>
            {DOC_CATEGORIES.map((c) => <option key={c} value={c}>{DOC_CATEGORY_LABEL[c]}</option>)}
          </select>
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Data</span>
            <NativeDateTime className="input" type="date" value={edit.date ?? ''} onChange={(e) => upd({ date: e.target.value })} />
          </label>
          <label className="field">
            <span>Scade il</span>
            <NativeDateTime className="input" type="date" value={edit.expires ?? ''} onChange={(e) => upd({ expires: e.target.value })} />
          </label>
        </div>
        <label className="field">
          <span>Note</span>
          <input className="input" value={edit.notes ?? ''} onChange={(e) => upd({ notes: e.target.value })} />
        </label>
        {(save.error || remove.error) && <p role="alert" className="error-text">{save.error || remove.error}</p>}
        <div className="form-actions">
          {edit.id && <button type="button" className="btn btn-danger" onClick={() => remove.run()}>Elimina</button>}
          <button className="btn btn-primary" disabled={save.busy}>Salva</button>
        </div>
      </form>
    </Sheet>
  )
}
