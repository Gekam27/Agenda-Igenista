import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import { assertPhotoAllowed } from '../domain/informativa'
import { ChangedElsewhereError, onlyEdits, savePatientEdit } from '../data/rebase'
import type { Patient, Studio } from '../data/types'
import { findPossibleDuplicates, fullName } from '../domain/patients'
import { Avatar } from '../ui/Avatar'
import { PageHeader, useToast } from '../ui/Feedback'
import './patients/patients.css'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { prepareImage } from '../ui/images'
import { today } from '../domain/dates'
import { StudioBadge } from '../ui/studio'

export { PatientCard as PatientList } from './PatientCard'

const FIELD_LABEL: Record<string, string> = {
  firstName: 'Nome',
  lastName: 'Cognome',
  birthDate: 'Data di nascita',
  phone: 'Telefono',
  email: 'Email',
  taxCode: 'Codice fiscale',
  allergies: 'Allergie',
  medicalNotes: 'Anamnesi e avvertenze',
  dentist: 'Dentista di riferimento',
  orthodontist: 'Ortodontista',
  studioIds: 'Studi in cui è seguito',
  recallMonths: 'Mesi tra i richiami',
  archived: 'Archiviato',
}

type PatientDraft = Partial<Patient> & { firstName: string; lastName: string; studioIds: string[] }

export function PatientForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  return <PatientFormData key={id ?? 'new'} id={id} params={params} />
}

function PatientFormData({ id, params }: { id?: string; params: URLSearchParams }) {
  const { data, error } = useQuery(async () => {
    const [studios, existing, all] = await Promise.all([
      store.studios.list(),
      id ? store.patients.get(id) : undefined,
      store.patients.list({ includeArchived: true }),
    ])
    return { studios, existing, all }
  }, [id])
  if (error || (id && data && !data.existing))
    return (
      <main className="page">
        <p role="alert">Scheda non disponibile.</p>
        <Link to="/pazienti">Torna ai pazienti</Link>
      </main>
    )
  if (!data) return <main className="page" aria-busy="true" />
  return <PatientEditor {...data} params={params} />
}

function otherValue(field: string, p: Patient, studios: Studio[]): string {
  const v = (p as unknown as Record<string, unknown>)[field]
  if (field === 'studioIds') return p.studioIds.map((id) => studios.find((s) => s.id === id)?.name ?? 'studio archiviato').join(', ') || 'nessuno'
  if (field === 'birthDate' && p.birthDate) return p.birthDate.split('-').reverse().join('/')
  if (field === 'archived') return v ? 'sì' : 'no'
  return v == null || v === '' ? 'vuoto' : String(v)
}

function PatientEditor({
  studios,
  existing,
  all,
  params,
}: {
  studios: Studio[]
  existing?: Patient
  all: Patient[]
  params: URLSearchParams
}) {
  const navigate = useNavigate()
  const toast = useToast()
  // La versione da cui parte il modulo: serve a non riportare indietro ciò che nel frattempo è cambiato altrove.
  const [base, setBase] = useState(existing)
  const [clash, setClash] = useState<{ fields: string[]; other: Patient }>()
  const isNew = !base
  const [form, setForm] = useState<PatientDraft>(() => {
    const studio = new URLSearchParams(params.get('ritorno')?.split('?')[1] ?? '').get('studio')
    return (
      existing ?? {
        firstName: '',
        lastName: '',
        studioIds: studio ? [studio] : studios.length === 1 ? [studios[0].id] : [],
      }
    )
  })
  const [photo, setPhoto] = useState<File>()
  const [confirmDup, setConfirmDup] = useState(false)
  const dups = form.firstName && form.lastName ? findPossibleDuplicates(form, all) : []

  const save = useAsyncAction(async () => {
    if (!form.firstName.trim() || !form.lastName.trim()) throw new Error('Nome e cognome sono obbligatori.')
    if (isNew && dups.length && !confirmDup) {
      setConfirmDup(true)
      throw new Error('Controlla i possibili omonimi qui sopra prima di salvare.')
    }
    if (form.birthDate && (form.birthDate > today() || form.birthDate < '1900-01-01'))
      throw new Error('Controlla la data di nascita.')
    const clean = (s?: string) => s?.trim() || undefined
    // Prima di creare la scheda: una foto illeggibile non deve lasciare un paziente salvato a metà.
    const picture = photo && (await prepareImage(photo))
    setClash(undefined)
    const draft = {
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
    }
    let saved: Patient
    try {
      saved = base ? await savePatientEdit(store, onlyEdits(form as Patient, draft, base), base) : await store.patients.save(draft)
    } catch (e) {
      if (e instanceof ChangedElsewhereError) {
        const { fields, current, merged } = e as unknown as ChangedElsewhereError<Patient>
        setBase(current)
        setForm(merged)
        setClash({ fields, other: current })
      }
      throw e
    }
    // Se adesso fallisce la foto, un nuovo tentativo aggiorna questa scheda: non ne crea una seconda.
    setBase(saved)
    setForm(saved)
    if (picture) {
      await assertPhotoAllowed(store, saved.id, 'profilo')
      const ph = await store.photos.add({ patientId: saved.id, kind: 'profilo', date: today(), ...picture })
      try {
        saved = await savePatientEdit(store, { ...saved, profilePhotoId: ph.id }, saved)
      } catch (e) {
        await store.photos.remove(ph.id) // riprovando se ne aggiungerebbe un'altra
        throw e
      }
    }
    toast(isNew ? 'Paziente creato' : 'Scheda aggiornata')
    const back = params.get('ritorno')
    if (back) navigate(`${back}${back.includes('?') ? '&' : '?'}patient=${saved.id}`, { replace: true })
    else navigate(`/pazienti/${saved.id}`, { replace: true })
  })

  const upd = (patch: Partial<Patient>) => {
    setConfirmDup(false)
    setForm((f) => ({ ...f, ...patch }))
  }
  const text = (
    k: keyof Patient,
    label: string,
    opts: { type?: string; placeholder?: string; area?: boolean; autoComplete?: string } = {},
  ) => (
    <label className="field">
      <span>{label}</span>
      {opts.area ? (
        <textarea
          className="input"
          value={(form[k] as string) ?? ''}
          placeholder={opts.placeholder}
          onChange={(e) => upd({ [k]: e.target.value })}
        />
      ) : (
        <input
          className="input"
          type={opts.type ?? 'text'}
          value={(form[k] as string) ?? ''}
          placeholder={opts.placeholder}
          autoComplete={opts.autoComplete ?? 'off'}
          onChange={(e) => upd({ [k]: e.target.value })}
        />
      )}
    </label>
  )

  return (
    <main className="page np-form">
      <PageHeader
        back={
          <button className="btn btn-ghost" onClick={() => navigate(-1)}>
            <Icon name="back" size={18} /> Indietro
          </button>
        }
        title={isNew ? 'Nuovo paziente' : 'Modifica paziente'}
      />
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          save.run()
        }}
      >
        <div className="grid-2">
          {text('firstName', 'Nome', { autoComplete: 'off' })}
          {text('lastName', 'Cognome')}
        </div>
        <div className="grid-2">
          {text('birthDate', 'Data di nascita', { type: 'date' })}
          {text('phone', 'Telefono', { type: 'tel' })}
        </div>

        {dups.length > 0 && (
          <div
            className={`callout ${dups.some((d) => d.level === 'stesso_nome_e_data') ? 'callout-danger' : 'callout-warning'}`}
            role="alert"
          >
            <p className="callout-title">
              {dups.some((d) => d.level === 'stesso_nome_e_data')
                ? 'Questo paziente esiste già?'
                : 'Esiste già un paziente con questo nome'}
            </p>
            {dups.map(({ patient: p }) => (
              <Link
                key={p.id}
                to={`/pazienti/${p.id}`}
                className="row"
                style={{ color: 'var(--color-text)' }}
              >
                <Avatar patient={p} size={32} />
                <span className="small">
                  {fullName(p)} · {p.birthDate ? p.birthDate.split('-').reverse().join('/') : 'senza data'}
                  {p.taxCode ? ` · ${p.taxCode}` : ''}
                </span>
              </Link>
            ))}
            {isNew && (
              <p className="small">
                Se è una persona diversa, salva di nuovo: aggiungi la data di nascita o una foto per
                distinguerli.
              </p>
            )}
          </div>
        )}

        <div className="field">
          <span>Studi in cui è seguito</span>
          <div className="segmented">
            {studios.map((s) => {
              const on = form.studioIds.includes(s.id)
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={on}
                  className={`btn ${on ? 'btn-dark' : ''}`}
                  onClick={() =>
                    upd({
                      studioIds: on ? form.studioIds.filter((x) => x !== s.id) : [...form.studioIds, s.id],
                    })
                  }
                >
                  <StudioBadge studio={s} /> {s.name}
                </button>
              )
            })}
          </div>
        </div>

        {isNew && (
          <label className="field">
            <span>Foto profilo (aiuta a distinguere gli omonimi)</span>
            <span className="np-photo">
              <Icon name="plus" size={18} />
              {photo?.name || 'Aggiungi foto'}
            </span>
            <input
              className="np-file"
              type="file"
              accept="image/*"
              capture="user"
              onChange={(e) => setPhoto(e.target.files?.[0])}
            />
          </label>
        )}

        <h2>Informazioni cliniche</h2>
        {text('allergies', 'Allergie', { placeholder: 'Es. lattice, penicillina' })}
        {text('medicalNotes', 'Anamnesi e avvertenze', {
          area: true,
          placeholder: 'Farmaci, fumo, patologie, gravidanza…',
        })}
        <div className="grid-2">
          {text('dentist', 'Dentista di riferimento')}
          {text('orthodontist', 'Ortodontista')}
        </div>
        <label className="field">
          <span>Richiamo per l’igiene</span>
          <select
            className="input"
            value={form.recallMonths ?? ''}
            onChange={(e) => upd({ recallMonths: e.target.value ? Number(e.target.value) : undefined })}
          >
            <option value="">Predefinito (dalle impostazioni)</option>
            {[3, 4, 6, 9, 12].map((m) => (
              <option key={m} value={m}>
                Ogni {m} mesi
              </option>
            ))}
          </select>
        </label>
        <h2>Altri riferimenti</h2>
        <div className="grid-2">
          {text('taxCode', 'Codice fiscale (facoltativo)')}
          {text('email', 'Email', { type: 'email' })}
        </div>
        {!isNew && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={!!form.archived}
              onChange={(e) => upd({ archived: e.target.checked })}
            />
            Archiviato (non compare negli elenchi, lo storico resta)
          </label>
        )}
        {clash && (
          <div className="callout callout-warning" role="alert">
            <p className="callout-title">Questa scheda è cambiata altrove mentre la modificavi</p>
            {clash.fields.map((f) => (
              <p key={f} className="small pre-line">
                <strong>{FIELD_LABEL[f] ?? f}, l’altra versione:</strong> {otherValue(f, clash.other, studios)}
              </p>
            ))}
            <p className="small">Nel modulo c’è la tua versione. Correggila se serve, poi salva di nuovo: sostituirà l’altra.</p>
          </div>
        )}
        {save.error && !clash && <p role="alert" className="error-text">{save.error}</p>}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={save.busy}>
            {save.busy ? 'Salvo…' : confirmDup ? 'Salva comunque' : 'Salva'}
          </button>
        </div>
      </form>
    </main>
  )
}
