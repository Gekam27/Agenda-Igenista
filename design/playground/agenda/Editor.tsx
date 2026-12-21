import { useEffect, useRef, useState } from 'react'
import { Icon } from '../oggi/Icon'
import { type Booking, people, studios, treatments, statuses, clock, minutes, fixed } from './model'
import './editor.css'

type Props = {
  initial: Booking
  items: Booking[]
  close: () => void
  save: (b: Booking) => void
  remove: () => void
}

const printDate = (iso: string) => (!iso ? 'Nascita non registrata' : iso.split('-').reverse().join('/'))

export function Editor({ initial, items, close, save, remove }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const restoreDelete = useRef(false)
  const [draft, setDraft] = useState(initial)
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [missing, setMissing] = useState(false)
  const update = (patch: Partial<Booking>) => setDraft((prev) => ({ ...prev, ...patch }))
  const editing = !!initial.id
  const patient = people.find((p) => p.id === draft.patientId)
  const search = query.trim().toLocaleLowerCase('it-IT')
  const matches = search
    ? people
        .filter(
          (p) => p.name.toLocaleLowerCase('it-IT').includes(search) || p.birth.slice(0, 4).includes(search),
        )
        .slice(0, 8)
    : []
  const suggested = draft.date ? fixed(draft.date) : ''
  const start = draft.time ? minutes(draft.time) : 0
  const end = start + draft.durationMin
  // Replica visiva dell’avviso già presente nel modulo, anche tra studi diversi.
  const overlaps = items.filter(
    (item) =>
      item.date === draft.date &&
      item.id !== draft.id &&
      item.status !== 'annullato' &&
      minutes(item.time) < end &&
      start < minutes(item.time) + item.durationMin,
  )
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    if (!initial.id) dialog.querySelector('input')?.focus()
    return () => dialog.close()
  }, [initial.id])
  useEffect(() => {
    if (confirming) {
      restoreDelete.current = true
      ref.current?.querySelector<HTMLButtonElement>('[data-back]')?.focus()
    } else if (restoreDelete.current) {
      restoreDelete.current = false
      ref.current?.querySelector<HTMLButtonElement>('.ed-danger')?.focus()
    }
  }, [confirming])
  const dismiss = () => (confirming ? setConfirming(false) : close())
  return (
    <dialog
      className="agenda-editor"
      ref={ref}
      aria-labelledby="editor-heading"
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
    >
      <div className="ed-head">
        <h2 id="editor-heading">
          {confirming ? 'Eliminare la seduta?' : editing ? 'Modifica appuntamento' : 'Nuovo appuntamento'}
        </h2>
        <button aria-label="Chiudi" onClick={dismiss}>
          <Icon name="close" />
        </button>
      </div>
      {confirming ? (
        <div className="ed-confirm">
          <strong>{people.find((p) => p.id === initial.patientId)?.name}</strong>
          <p>
            {printDate(initial.date)} · {initial.time} ·{' '}
            {studios.find((s) => s.id === initial.studioId)?.name}
          </p>
          <p>
            La rimozione è definitiva. Per mantenere la seduta nello storico, cambia lo stato in «Annullato».
          </p>
          <button data-back onClick={dismiss}>
            Torna alla modifica
          </button>
          <button className="ed-danger" onClick={remove}>
            Elimina definitivamente
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!patient) {
              setMissing(true)
              ref.current?.querySelector('input')?.focus()
              return
            }
            save({ ...draft, notes: draft.notes?.trim() || undefined })
          }}
        >
          <div className="ed-body">
            <div className="ed-person">
              {patient ? (
                <>
                  <div className="ed-identity">
                    <div>
                      <b>{patient.name}</b>
                      <small>{printDate(patient.birth)}</small>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        update({ patientId: '' })
                        setQuery('')
                        requestAnimationFrame(() => ref.current?.querySelector('input')?.focus())
                      }}
                    >
                      Cambia
                    </button>
                  </div>
                  {patient.warning && (
                    <div className="ed-alert" role="status">
                      <Icon name="alert" size={18} />
                      {patient.warning}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <label htmlFor="ed-search">Paziente</label>
                  <input
                    id="ed-search"
                    aria-invalid={missing}
                    aria-label="Cerca paziente"
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown' && matches.length) {
                        e.preventDefault()
                        ref.current?.querySelector<HTMLButtonElement>('.ed-match')?.focus()
                      }
                    }}
                    type="search"
                    autoComplete="off"
                    placeholder="Cerca per nome, cognome o anno"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      setMissing(false)
                    }}
                  />
                  {missing && (
                    <div className="ed-alert" role="alert">
                      Scegli un paziente dall’elenco.
                    </div>
                  )}
                  {search && !matches.length && <small role="status">Nessun paziente trovato.</small>}
                  {matches.map((p, index) => (
                    <button
                      className="ed-match"
                      type="button"
                      key={p.id}
                      onKeyDown={(e) => {
                        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                        e.preventDefault()
                        const next = index + (e.key === 'ArrowUp' ? -1 : 1)
                        if (next < 0) ref.current?.querySelector('input')?.focus()
                        else ref.current?.querySelectorAll<HTMLButtonElement>('.ed-match')[next]?.focus()
                      }}
                      onClick={() => {
                        setMissing(false)
                        update({ patientId: p.id })
                        requestAnimationFrame(() =>
                          ref.current?.querySelector<HTMLInputElement>('input[type="date"]')?.focus(),
                        )
                      }}
                    >
                      {p.name}
                      <small>
                        {printDate(p.birth)} · {studios.find((s) => s.id === p.studioId)?.name}
                      </small>
                    </button>
                  ))}
                </>
              )}
            </div>
            <div className="ed-pair">
              <label>
                Giorno
                <input
                  required
                  type="date"
                  value={draft.date}
                  onChange={(e) => {
                    const date = e.target.value
                    const studioId = date && fixed(date)
                    update({ date, ...(!editing && studioId ? { studioId } : {}) })
                  }}
                />
              </label>
              <label>
                Ora
                <input
                  type="time"
                  required
                  step={300}
                  value={draft.time}
                  onChange={(e) => update({ time: e.target.value })}
                />
              </label>
            </div>
            <label>
              Studio
              <select required value={draft.studioId} onChange={(e) => update({ studioId: e.target.value })}>
                {studios.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.id === suggested ? ' · giorno fisso' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Tipo di seduta
              <select
                required
                value={draft.treatmentTypeId}
                onChange={(e) => {
                  const treatment = treatments.find((t) => t.id === e.target.value)
                  if (treatment) update({ treatmentTypeId: treatment.id, durationMin: treatment.durationMin })
                }}
              >
                {treatments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="ed-pair ed-duration">
              <label>
                Durata (min)
                <input
                  required
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={480}
                  step={5}
                  value={draft.durationMin || ''}
                  onChange={(e) => update({ durationMin: Number(e.target.value) })}
                />
              </label>
              {editing ? (
                <label>
                  Stato
                  <select value={draft.status} onChange={(e) => update({ status: e.target.value })}>
                    {Object.entries(statuses).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <small aria-live="polite">
                Fine prevista
                <time>{draft.time && draft.durationMin > 0 ? clock(end % 1440) : '—'}</time>
              </small>
            </div>
            {draft.time && draft.durationMin > 0 && !!overlaps.length && (
              <div className="ed-finish">
                <div className="ed-alert" role="alert">
                  <Icon name="alert" size={18} />
                  <span>
                    Sovrapposizione con{' '}
                    {overlaps
                      .map(
                        (o) =>
                          o.time +
                          '–' +
                          clock((minutes(o.time) + o.durationMin) % 1440) +
                          ' · ' +
                          studios.find((s) => s.id === o.studioId)?.name,
                      )
                      .join(', ')}
                  </span>
                </div>
              </div>
            )}
            <label>
              Note per l’appuntamento
              <textarea
                rows={2}
                placeholder="Facoltative · Solo dati di fantasia"
                value={draft.notes ?? ''}
                onChange={(e) => update({ notes: e.target.value })}
              />
            </label>
          </div>
          <div className="ed-actions">
            {editing ? (
              <button type="button" className="ed-danger" onClick={() => setConfirming(true)}>
                Elimina
              </button>
            ) : (
              <button type="button" onClick={close}>
                Annulla
              </button>
            )}
            <button type="submit">{editing ? 'Salva' : 'Aggiungi'}</button>
          </div>
        </form>
      )}
    </dialog>
  )
}
