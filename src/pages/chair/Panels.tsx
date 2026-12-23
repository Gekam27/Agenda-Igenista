import { useState } from 'react'
import { store } from '../../data'
import { DEFAULT_CHAIR_TEMPLATES, type Studio, type TreatmentType } from '../../data/types'
import type { UnfinishedSession } from '../../domain/chair/manager'
import { displayTime, formatDate, today } from '../../domain/dates'
import { fullName } from '../../domain/patients'
import { useQuery } from '../../ui/hooks'
import type { ChairTools } from './service'
import { errorText, seatPath } from './text'

const count = (n: number) => `${n} ${n === 1 ? 'appunto' : 'appunti'}`

/** Avviso delle sedute dimenticate: i giorni li conta il motore (30 = proposta di eliminazione). */
function age(u: UnfinishedSession): string {
  if (u.reminder === 'nessuno') return ''
  return ` · ferma da ${u.ageDays} giorni`
}

/** Frasi rapide: si aggiungono con un tocco, l'elenco si modifica qui. */
export function Phrases({ list, add, save }: { list: string[]; add: (t: string) => void; save: (list: string[]) => Promise<void> }) {
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')
  if (text === undefined) {
    return (
      <>
        {list.map((t) => (
          <button type="button" key={t} className="sc-option" onClick={() => add(t)}>+ {t}</button>
        ))}
        <button type="button" onClick={() => setText(list.join('\n'))}>Modifica l’elenco</button>
      </>
    )
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const next = [...new Set(text.split('\n').map((s) => s.trim()).filter(Boolean))].slice(0, 40)
        save(next).then(() => setText(undefined), (err) => setError(errorText(err)))
      }}
    >
      <p>Una frase per riga. Non scrivere dati dei pazienti: le frasi non sono cifrate.</p>
      <textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} aria-label="Frasi rapide, una per riga" />
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="sc-main">Salva frasi</button>
      <button type="button" onClick={() => setText(DEFAULT_CHAIR_TEMPLATES.join('\n'))}>Ripristina</button>
      <button type="button" onClick={() => setText(undefined)}>Annulla</button>
    </form>
  )
}

/** Seduta senza appuntamento: sede e tipo di seduta, che altrimenti verrebbero dall'agenda. */
export function FreeSeat({ who, studios, preferred, treatments, value, onSave }: {
  who: string
  studios: Studio[]
  preferred: string[]
  treatments: TreatmentType[]
  value: { studioId?: string; treatmentTypeId?: string }
  onSave: (v: { studioId?: string; treatmentTypeId?: string }) => void
}) {
  const own = studios.filter((s) => !s.archived && preferred.includes(s.id))
  const choices = own.length ? own : studios.filter((s) => !s.archived)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        onSave({ studioId: String(f.get('studio') || '') || undefined, treatmentTypeId: String(f.get('tipo') || '') || undefined })
      }}
    >
      <p>{who}</p>
      <label>
        Studio
        <select name="studio" required={choices.length > 0} defaultValue={value.studioId ?? ''}>
          <option value="">Scegli</option>
          {choices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label>
        Tipo di seduta
        <select name="tipo" defaultValue={value.treatmentTypeId ?? ''}>
          <option value="">Da definire</option>
          {treatments.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <button type="submit" className="sc-main">Inizia</button>
    </form>
  )
}

/** Sedute senza appuntamento lasciate a metà per lo stesso paziente. */
export function ResumeOthers({ list, go, fresh }: { list: UnfinishedSession[]; go: (to: string) => void; fresh: () => void }) {
  const { data: visits } = useQuery(async () => new Map((await Promise.all(list.map((u) => store.visits.get(u.visitId)))).flatMap((v) => (v ? [[v.id, v]] : []))), [list])
  return (
    <>
      <p>Questo paziente ha appunti non ancora conclusi su questo dispositivo.</p>
      {list.map((u) => {
        const v = visits?.get(u.visitId)
        return (
          <button type="button" key={u.visitId} onClick={() => go(seatPath(u.patientId, u.visitId, v?.appointmentId))}>
            Riprendi {v ? formatDate(v.date) : 'seduta'} · {count(u.segmentCount)}{age(u)}
          </button>
        )
      })}
      <button type="button" className="sc-main" onClick={fresh}>Nuova seduta</button>
    </>
  )
}

/** Cambio paziente dall'agenda di oggi o da una seduta da completare: sempre dall'appuntamento o dalla visita, mai dal nome. */
export function ChangePatient({ tools, current, go }: {
  tools: ChairTools
  current: { patientId: string; visitId: string; appointmentId?: string }
  go: (to: string) => void
}) {
  const [remove, setRemove] = useState<UnfinishedSession>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const { data } = useQuery(async () => {
    const [appts, studios, open] = await Promise.all([store.appointments.range(today(), today()), store.studios.list({ includeArchived: true }), tools.cp.manager.unfinished()])
    const others = open.filter((u) => u.visitId !== current.visitId && u.segmentCount > 0)
    const visits = new Map((await Promise.all(others.map((u) => store.visits.get(u.visitId)))).flatMap((v) => (v ? [[v.id, v] as const] : [])))
    const ids = [...new Set([...appts, ...others].map((x) => x.patientId))]
    const patients = new Map((await Promise.all(ids.map((id) => store.patients.get(id)))).flatMap((p) => (p ? [[p.id, p] as const] : [])))
    return { appts, studios: new Map(studios.map((s) => [s.id, s.name])), others, visits, patients }
  }, [tools, current.visitId, reload])
  if (!data) return <p>Un momento…</p>
  const name = (id: string) => {
    const p = data.patients.get(id)
    return p ? `${fullName(p)} · ${p.birthDate ? formatDate(p.birthDate) : 'nascita mancante'}` : 'Paziente non trovato'
  }
  const appts = data.appts.filter((a) => a.id !== current.appointmentId && a.status !== 'annullato' && data.patients.has(a.patientId))
  if (remove) {
    return (
      <>
        <p>{name(remove.patientId)}. Eliminare {count(remove.segmentCount)} e la bozza di questa seduta? La cartella non cambia.</p>
        {error && <p role="alert">{error}</p>}
        <button type="button" onClick={() => setRemove(undefined)}>Conserva</button>
        <button
          type="button"
          className="sc-delete"
          onClick={() =>
            tools.cp.manager.deleteSession({ visitId: remove.visitId, patientId: remove.patientId }).then(
              () => {
                setRemove(undefined)
                setReload((n) => n + 1)
              },
              (e) => setError(errorText(e)),
            )
          }
        >
          Elimina gli appunti
        </button>
      </>
    )
  }
  return (
    <>
      <small>Gli appunti di questa seduta restano salvati.</small>
      <h3>Agenda di oggi</h3>
      {appts.map((a) => (
        <button type="button" className="sc-option" key={a.id} onClick={() => go(seatPath(a.patientId, '', a.id))}>
          <span>
            {displayTime(a.time)} · {name(a.patientId)}
            <small>{data.studios.get(a.studioId) ?? ''}</small>
          </span>
        </button>
      ))}
      {!appts.length && <p>Nessun altro appuntamento oggi.</p>}
      {data.others.length > 0 && <h3>Sedute da completare</h3>}
      {data.others.map((u) => {
        const v = data.visits.get(u.visitId)
        return (
          <div key={u.visitId} className="sc-line">
            <button type="button" className="sc-option" onClick={() => go(seatPath(u.patientId, u.visitId, v?.appointmentId))}>
              <span>
                {name(u.patientId)}
                <small>{v ? `${formatDate(v.date)} · ` : ''}{count(u.segmentCount)}{age(u)}</small>
              </span>
            </button>
            {u.reminder === 'proposta-eliminazione' && (
              <button type="button" className="sc-delete" onClick={() => setRemove(u)}>Elimina</button>
            )}
          </div>
        )
      })}
    </>
  )
}
