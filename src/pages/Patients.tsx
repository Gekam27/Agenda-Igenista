import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import type { Patient } from '../data/types'
import { findPossibleDuplicates, fullName } from '../domain/patients'
import { Avatar } from '../ui/Avatar'
import { Empty, PageHeader, useToast } from '../ui/Feedback'
import { birthLine } from '../ui/format'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { prepareImage } from '../ui/images'
import { today } from '../domain/dates'
import { StudioBadge } from '../ui/studio'

export function PatientList() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const studioId = params.get('studio') ?? ''
  const { data: studios } = useQuery(() => store.studios.list(), [])
  const { data: patients } = useQuery(
    () => (q.trim() ? store.patients.search(q, { studioId: studioId || undefined }) : store.patients.list({ studioId: studioId || undefined })),
    [q, studioId],
  )
  const sMap = new Map((studios ?? []).map((s) => [s.id, s]))
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params)
    v ? n.set(k, v) : n.delete(k)
    setParams(n, { replace: true })
  }
  return (
    <main className="page">
      <PageHeader
        title="Pazienti"
        action={<Link className="btn btn-primary" to="/pazienti/nuovo"><Icon name="plus" size={18} /> Nuovo</Link>}
      />
      <input className="input" type="search" placeholder="Cerca per nome, cognome, anno, telefono" value={q} onChange={(e) => set('q', e.target.value)} aria-label="Cerca paziente" />
      {(studios?.length ?? 0) > 1 && (
        <div className="segmented studio-filter" role="group" aria-label="Filtra per studio">
          <button type="button" className={`btn ${!studioId ? 'btn-dark' : ''}`} onClick={() => set('studio', '')}>Tutti</button>
          {studios!.map((s) => (
            <button key={s.id} type="button" className={`btn ${studioId === s.id ? 'btn-dark' : ''}`} onClick={() => set('studio', s.id)}>
              <StudioBadge studio={s} /> {s.name}
            </button>
          ))}
        </div>
      )}
      {patients && <p className="muted">{patients.length} {patients.length === 1 ? 'paziente' : 'pazienti'}</p>}
      <div className="stack" style={{ gap: 8 }}>
        {patients?.map((p) => (
          <Link key={p.id} to={`/pazienti/${p.id}`} className="card" style={{ alignItems: 'center' }}>
            <Avatar patient={p} />
            <div className="grow stack-sm" style={{ gap: 2 }}>
              <p className="strong truncate">{p.lastName} {p.firstName}</p>
              <p className="muted truncate">
                {p.birthDate ? birthLine(p) : 'Data di nascita non inserita'}
              </p>
            </div>
            <div className="row" style={{ gap: 4 }}>
              {p.studioIds.map((id) => sMap.get(id)).filter(Boolean).map((s) => (
                <StudioBadge key={s!.id} studio={s!} />
              ))}
            </div>
          </Link>
        ))}
      </div>
      {patients?.length === 0 && (
        <Empty>
          <p>{q ? 'Nessun paziente trovato.' : 'Ancora nessun paziente.'}</p>
        </Empty>
      )}
    </main>
  )
}

type PatientDraft = Partial<Patient> & { firstName: string; lastName: string; studioIds: string[] }

export function PatientForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const isNew = !id
  const { data: studios } = useQuery(() => store.studios.list(), [])
  const { data: existing } = useQuery(async () => (id ? (await store.patients.get(id)) ?? null : null), [id])
  const { data: all } = useQuery(() => store.patients.list({ includeArchived: true }), [])
  const [form, setForm] = useState<PatientDraft>()
  const [photo, setPhoto] = useState<File>()
  const [confirmDup, setConfirmDup] = useState(false)

  useEffect(() => {
    if (form || existing === undefined || !studios) return
    const studio = new URLSearchParams(params.get('ritorno')?.split('?')[1] ?? '').get('studio')
    setForm(existing ?? { firstName: '', lastName: '', studioIds: studio ? [studio] : studios.length === 1 ? [studios[0].id] : [] })
  }, [existing, studios, form, params])

  const dups = form && all && form.firstName && form.lastName ? findPossibleDuplicates(form, all) : []

  const save = useAsyncAction(async () => {
    if (!form) return
    if (!form.firstName.trim() || !form.lastName.trim()) throw new Error('Nome e cognome sono obbligatori.')
    if (isNew && dups.length && !confirmDup) {
      setConfirmDup(true)
      throw new Error('Controlla i possibili omonimi qui sopra prima di salvare.')
    }
    const clean = (s?: string) => s?.trim() || undefined
    let saved = await store.patients.save({
      ...(form as Patient),
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      taxCode: clean(form.taxCode)?.toUpperCase(),
      phone: clean(form.phone),
      email: clean(form.email),
      allergies: clean(form.allergies),
      medicalNotes: clean(form.medicalNotes),
      dentist: clean(form.dentist),
      orthodontist: clean(form.orthodontist),
      birthDate: clean(form.birthDate),
    })
    if (photo) {
      const { image, thumb } = await prepareImage(photo)
      const ph = await store.photos.add({ patientId: saved.id, kind: 'profilo', date: today(), image, thumb })
      saved = await store.patients.save({ ...saved, profilePhotoId: ph.id })
    }
    toast(isNew ? 'Paziente creato' : 'Scheda aggiornata')
    const back = params.get('ritorno')
    if (back) navigate(`${back}${back.includes('?') ? '&' : '?'}patient=${saved.id}`, { replace: true })
    else navigate(`/pazienti/${saved.id}`, { replace: true })
  })

  if (!form || !studios) return <main className="page" aria-busy="true" />
  const upd = (patch: Partial<Patient>) => {
    setConfirmDup(false)
    setForm((f) => ({ ...f!, ...patch }))
  }
  const text = (k: keyof Patient, label: string, opts: { type?: string; placeholder?: string; area?: boolean; autoComplete?: string } = {}) => (
    <label className="field">
      <span>{label}</span>
      {opts.area ? (
        <textarea className="input" value={(form[k] as string) ?? ''} placeholder={opts.placeholder} onChange={(e) => upd({ [k]: e.target.value })} />
      ) : (
        <input className="input" type={opts.type ?? 'text'} value={(form[k] as string) ?? ''} placeholder={opts.placeholder} autoComplete={opts.autoComplete ?? 'off'} onChange={(e) => upd({ [k]: e.target.value })} />
      )}
    </label>
  )

  return (
    <main className="page">
      <PageHeader back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>} title={isNew ? 'Nuovo paziente' : 'Modifica paziente'} />
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <div className="grid-2">
          {text('firstName', 'Nome', { autoComplete: 'off' })}
          {text('lastName', 'Cognome')}
        </div>
        <div className="grid-2">
          {text('birthDate', 'Data di nascita', { type: 'date' })}
          {text('phone', 'Telefono', { type: 'tel' })}
        </div>

        {dups.length > 0 && (
          <div className={`callout ${dups.some((d) => d.level === 'stesso_nome_e_data') ? 'callout-danger' : 'callout-warning'}`} role="alert">
            <p className="callout-title">
              {dups.some((d) => d.level === 'stesso_nome_e_data') ? 'Questo paziente esiste già?' : 'Esiste già un paziente con questo nome'}
            </p>
            {dups.map(({ patient: p }) => (
              <Link key={p.id} to={`/pazienti/${p.id}`} className="row" style={{ color: 'var(--color-text)' }}>
                <Avatar patient={p} size={32} />
                <span className="small">{fullName(p)} · {p.birthDate ? p.birthDate.split('-').reverse().join('/') : 'senza data'}{p.taxCode ? ` · ${p.taxCode}` : ''}</span>
              </Link>
            ))}
            {isNew && <p className="small">Se è una persona diversa, salva di nuovo: aggiungi la data di nascita o una foto per distinguerli.</p>}
          </div>
        )}

        <div className="field">
          <span>Studi in cui è seguito</span>
          <div className="segmented">
            {studios.map((s) => {
              const on = form.studioIds.includes(s.id)
              return (
                <button key={s.id} type="button" className={`btn ${on ? 'btn-dark' : ''}`} aria-pressed={on}
                  onClick={() => upd({ studioIds: on ? form.studioIds.filter((x) => x !== s.id) : [...form.studioIds, s.id] })}>
                  <StudioBadge studio={s} /> {s.name}
                </button>
              )
            })}
          </div>
        </div>

        {isNew && (
          <label className="field">
            <span>Foto profilo (aiuta a distinguere gli omonimi)</span>
            <input className="input" type="file" accept="image/*" capture="user" onChange={(e) => setPhoto(e.target.files?.[0])} />
          </label>
        )}

        {text('allergies', 'Allergie', { placeholder: 'Es. lattice, penicillina' })}
        {text('medicalNotes', 'Anamnesi e avvertenze', { area: true, placeholder: 'Farmaci, fumo, patologie, gravidanza…' })}
        <div className="grid-2">
          {text('dentist', 'Dentista di riferimento')}
          {text('orthodontist', 'Ortodontista')}
        </div>
        <label className="field">
          <span>Richiamo per l’igiene</span>
          <select className="input" value={form.recallMonths ?? ''} onChange={(e) => upd({ recallMonths: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">Predefinito (dalle impostazioni)</option>
            {[3, 4, 6, 9, 12].map((m) => <option key={m} value={m}>Ogni {m} mesi</option>)}
          </select>
        </label>
        <div className="grid-2">
          {text('taxCode', 'Codice fiscale (facoltativo)')}
          {text('email', 'Email', { type: 'email' })}
        </div>
        {!isNew && (
          <label className="checkbox">
            <input type="checkbox" checked={!!form.archived} onChange={(e) => upd({ archived: e.target.checked })} />
            Archiviato (non compare negli elenchi, lo storico resta)
          </label>
        )}
        {save.error && <p className="error-text">{save.error}</p>}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={save.busy}>
            {save.busy ? 'Salvo…' : confirmDup ? 'Salva comunque' : 'Salva'}
          </button>
        </div>
      </form>
    </main>
  )
}
