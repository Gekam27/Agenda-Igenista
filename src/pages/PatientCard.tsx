import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import { PHOTO_KINDS, type Photo, type PhotoKind } from '../data/types'
import { capitalize, formatDate, formatMonth, formatShort, fromISODate, today } from '../domain/dates'
import { currentConsent } from '../domain/informativa'
import { fullName } from '../domain/patients'
import { recallDue, recallMonthsFor } from '../domain/recalls'
import { Avatar } from '../ui/Avatar'
import { PageHeader, Sheet, useToast } from '../ui/Feedback'
import { birthLine } from '../ui/format'
import { StudioBadge, StudioChip } from '../ui/studio'
import { useObjectUrl, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { prepareImage } from '../ui/images'
import { TreatmentChip } from '../ui/TreatmentChip'
import { hasPerioData, perioSummary } from '../domain/perio'
import { PerioChart, PerioLegend, type ChartMode } from '../ui/perio/PerioChart'
import { PerioSummary } from '../ui/perio/PerioEditor'
import type { Visit } from '../data/types'
import { NotesText } from '../ui/Notes'
import { looksTidy } from '../domain/tidyNotes'

/** Minuscola dopo i due punti, senza toccare sigle come "RX" o "OPT". */
function lcFirst(t: string): string {
  return /^[A-ZÀ-Ý][a-zà-ÿ]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t
}

const KIND_LABEL: Record<PhotoKind, string> = {
  profilo: 'Profilo',
  intraorale: 'Intraorale',
  radiografia: 'Radiografia',
  documento: 'Documento',
}

export function PatientCard() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { data } = useQuery(async () => {
    const [patient, visits, appts, photos, studios, treatments] = await Promise.all([
      store.patients.get(id),
      store.visits.byPatient(id),
      store.appointments.byPatient(id),
      store.photos.byPatient(id),
      store.studios.list({ includeArchived: true }),
      store.treatmentTypes.list({ includeArchived: true }),
    ])
    const settings = await store.settings.get()
    return {
      settings,
      patient,
      visits,
      appts,
      photos,
      studios: new Map(studios.map((s) => [s.id, s])),
      treatments: new Map(treatments.map((t) => [t.id, t])),
    }
  }, [id])
  const [showAll, setShowAll] = useState(false)

  if (!data) return <main className="page" aria-busy="true" />
  const { patient, visits, appts, photos, studios, treatments, settings } = data
  if (!patient)
    return (
      <main className="page">
        <PageHeader title="Paziente non trovato" />
        <Link to="/pazienti">Torna all'elenco</Link>
      </main>
    )

  const upcoming = appts.filter((a) => a.date >= today() && a.status === 'previsto')
  const firstYear = [...visits.map((v) => v.date), ...appts.filter((a) => a.status === 'fatto').map((a) => a.date)].sort()[0]
  const recall = visits[0] ? recallDue(patient, visits[0], settings) : undefined
  const shownVisits = showAll ? visits : visits.slice(0, 4)

  return (
    <main className="page">
      {/* Pulsanti compatti: con il font di iPhone i tre in riga uscivano dallo schermo */}
      <div className="row-between" style={{ gap: 8 }}>
        <button className="btn btn-ghost" style={{ paddingInline: 4 }} onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn" style={{ paddingInline: 12 }} to={`/pazienti/${id}/vista`} aria-label="Mostra al paziente"><Icon name="mostra" size={18} /> Mostra</Link>
          <Link className="btn" style={{ paddingInline: 12 }} to={`/pazienti/${id}/modifica`}><Icon name="edit" size={18} /> Modifica</Link>
        </div>
      </div>

      <div className="row" style={{ gap: 16 }}>
        <ProfilePhoto patientId={id} />
        <div className="stack-sm" style={{ minWidth: 0 }}>
          <h1 className="title">{fullName(patient)}</h1>
          <p className="muted">{birthLine(patient)}</p>
          {patient.taxCode && <p className="muted">CF {patient.taxCode}</p>}
        </div>
      </div>

      <div className="row wrap" style={{ gap: 8 }}>
        {patient.studioIds.map((sid) => studios.get(sid)).filter(Boolean).map((s) => (
          <StudioChip key={s!.id} studio={s!} />
        ))}
        {firstYear && <span className="chip">Paziente dal {fromISODate(firstYear).getFullYear()}</span>}
        {patient.archived && <span className="chip">Archiviato</span>}
      </div>

      {(patient.allergies || patient.medicalNotes) && (
        <section className="callout callout-danger" aria-label="Avvertenze">
          <p className="callout-title"><Icon name="attenzione" size={20} strokeWidth={2} /> Attenzione</p>
          {patient.allergies && <p className="small"><span className="strong">Allergie:</span> {patient.allergies}</p>}
          {patient.medicalNotes && <p className="small pre-line">{patient.medicalNotes}</p>}
        </section>
      )}

      <section className="box">
        <p className="eyebrow">Riferimenti</p>
        <div className="grid-2">
          <Info label="Telefono" value={patient.phone} href={patient.phone ? `tel:${patient.phone.replace(/\s/g, '')}` : undefined} />
          <Info label="Prossimo richiamo" value={recall ? capitalize(formatMonth(recall)) : undefined} note={recall ? `ogni ${recallMonthsFor(patient, settings)} mesi` : undefined} />
          <Info label="Dentista" value={patient.dentist} />
          <Info label="Ortodontista" value={patient.orthodontist} />
        </div>
      </section>

      <section className="box">
        <div className="row-between">
          <p className="eyebrow">Prossimi appuntamenti</p>
          <Link className="btn btn-ghost small" to={`/appuntamento/nuovo?patient=${id}`}><Icon name="plus" size={18} /> Fissa</Link>
        </div>
        {upcoming.length ? (
          upcoming.slice(0, 3).map((a) => (
            <Link key={a.id} to={`/appuntamento/${a.id}`} className="row" style={{ color: 'var(--color-text)', alignItems: 'flex-start' }} aria-label={`${capitalize(formatDate(a.date))}, ${a.time}, ${studios.get(a.studioId)?.name ?? ''}`}>
              <StudioBadge studio={studios.get(a.studioId)} />
              <span className="small">
                {capitalize(formatDate(a.date))}, <span className="nowrap">{a.time}</span> · {treatments.get(a.treatmentTypeId)?.name}
              </span>
            </Link>
          ))
        ) : (
          <p className="muted">Nessun appuntamento in programma.</p>
        )}
      </section>

      <LatestPerio visits={visits} />

      <Link to={`/esporta-ai?paziente=${id}`} className="sunken-link">
        <span className="small"><span className="strong">Per la tua AI:</span> esporta la scheda per Claude, ChatGPT…</span>
        <Icon name="avanti" size={20} />
      </Link>

      <section className="box">
        <div className="row-between">
          <p className="eyebrow">Storico visite</p>
          <Link className="btn btn-ghost small" to={`/pazienti/${id}/visita`}><Icon name="plus" size={18} /> Nuova visita</Link>
        </div>
        {visits.length === 0 && <p className="muted">Ancora nessuna visita registrata.</p>}
        <div>
          {shownVisits.map((v, i) => {
            const t = v.treatmentTypeId ? treatments.get(v.treatmentTypeId) : undefined
            return (
              <Link key={v.id} to={`/pazienti/${id}/visita/${v.id}`} className="timeline-item" style={{ color: 'var(--color-text)' }}>
                <div className="timeline-rail">
                  <div className={`timeline-dot${i === 0 ? ' current' : ''}`} />
                  {i < shownVisits.length - 1 && <div className="timeline-line" />}
                </div>
                <div className="timeline-body">
                  <p className="visit-date">{capitalize(formatDate(v.date))}</p>
                  {(t || v.studioId) && (
                    <div className="row wrap" style={{ gap: 8 }}>
                      {t && <TreatmentChip treatment={t} />}
                      {v.studioId && studios.get(v.studioId) && (
                        <span className="row visit-studio" style={{ gap: 5 }}>
                          <StudioBadge studio={studios.get(v.studioId)} size={16} /> {studios.get(v.studioId)!.name}
                        </span>
                      )}
                    </div>
                  )}
                  {v.notes && (looksTidy(v.notes) ? <NotesText text={v.notes} className="quote" /> : <p className="quote pre-line">“{v.notes}”</p>)}
                  {(v.plaqueIndex != null || v.bleedingIndex != null) && (
                    <p className="muted">
                      {v.plaqueIndex != null && `Placca ${v.plaqueIndex}%`}
                      {v.plaqueIndex != null && v.bleedingIndex != null && ' · '}
                      {v.bleedingIndex != null && `Sanguinamento ${v.bleedingIndex}%`}
                    </p>
                  )}
                  {hasPerioData(v.perio) && <p className="muted">Sondaggio: {perioSummary(v.perio)}</p>}
                  {v.probing && <p className="muted pre-line">{hasPerioData(v.perio) ? 'Note sondaggio' : 'Sondaggio'}: {v.probing}</p>}
                  {v.nextTime && <p className="small" style={{ color: 'var(--color-warning-text)' }}>Prossima volta: {lcFirst(v.nextTime)}</p>}
                </div>
              </Link>
            )
          })}
        </div>
        {visits.length > 4 && (
          <button className="btn btn-ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => setShowAll((x) => !x)}>
            {showAll ? 'Mostra meno' : `Mostra tutte le ${visits.length} visite`}
          </button>
        )}
        {appts.some((a) => a.status === 'non_presentato') && (
          <div className="row wrap" style={{ gap: 6 }}>
            {appts.filter((a) => a.status === 'non_presentato').map((a) => (
              <span key={a.id} className="chip chip-critical">
                <Icon name="non-presentato" size={14} strokeWidth={2} /> Non presentato · {formatShort(a.date)}
              </span>
            ))}
          </div>
        )}
      </section>

      <PhotoSection patientId={id} photos={photos} profilePhotoId={patient.profilePhotoId} />

      <PrivacySection patientId={id} name={fullName(patient)} />
    </main>
  )
}

function PrivacySection({ patientId, name }: { patientId: string; name: string }) {
  const navigate = useNavigate()
  const toast = useToast()
  const { data } = useQuery(async () => {
    const [consents, shares] = await Promise.all([store.consents.byPatient(patientId), store.shares.byPatient(patientId)])
    return { consent: currentConsent(consents), shares }
  }, [patientId])
  if (!data) return null
  const { consent, shares } = data
  return (
    <section className="box">
      <p className="eyebrow">Condivisione e privacy</p>
      <Link className="btn btn-primary btn-block" to={`/pazienti/${patientId}/condividi`}>
        <Icon name="condividi" size={18} /> Condividi la scheda (PDF)
      </Link>
      <Link className="row-between" to={`/pazienti/${patientId}/consenso`} style={{ color: 'var(--color-text)', minHeight: 44 }}>
        <span className="small">
          {consent
            ? `Consenso firmato il ${formatShort(consent.date)} ${consent.date.slice(0, 4)}${consent.choices.condivisione ? '' : ' · niente condivisione'}`
            : 'Consenso privacy da far firmare'}
        </span>
        {!consent && <span className="chip chip-critical">Manca</span>}
        <Icon name="next" size={18} />
      </Link>
      {shares.length > 0 && (
        <p className="muted small">
          Condivisa {shares.length === 1 ? '1 volta' : `${shares.length} volte`}, l’ultima il {formatShort(shares[0].date)} con {shares[0].recipient}.
        </p>
      )}
      <button className="btn btn-ghost small" style={{ alignSelf: 'flex-start', color: 'var(--color-danger-text)' }} onClick={async () => {
        if (!confirm(`Cancellare per sempre la scheda di ${name}? Visite, foto, consensi e registro spariscono e non si possono recuperare.`)) return
        await store.patients.remove(patientId)
        toast('Scheda cancellata')
        navigate('/pazienti', { replace: true })
      }}>
        <Icon name="trash" size={16} /> Cancella scheda
      </button>
    </section>
  )
}

function Info({ label, value, href, note }: { label: string; value?: string; href?: string; note?: string }) {
  return (
    <div>
      <p className="muted" style={{ fontSize: 12 }}>{label}</p>
      {href ? <a href={href} className="info-value">{value}</a> : <p className="info-value nowrap">{value || '—'}</p>}
      {note && <p className="muted" style={{ fontSize: 12 }}>{note}</p>}
    </div>
  )
}

function ProfilePhoto({ patientId }: { patientId: string }) {
  const { data: patient } = useQuery(() => store.patients.get(patientId), [patientId])
  const input = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const onFile = async (f?: File) => {
    if (!f || !patient) return
    const { image, thumb } = await prepareImage(f)
    const ph = await store.photos.add({ patientId, kind: 'profilo', date: today(), image, thumb })
    await store.patients.save({ ...patient, profilePhotoId: ph.id })
    toast('Foto profilo aggiornata')
  }
  return (
    <>
      <button type="button" onClick={() => input.current?.click()} style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', position: 'relative' }} aria-label="Cambia foto profilo">
        <Avatar patient={patient} size={84} />
        <span className="avatar" style={{ position: 'absolute', right: -2, bottom: -2, width: 28, height: 28, background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <Icon name="camera" size={16} />
        </span>
      </button>
      <input ref={input} type="file" accept="image/*" capture="user" hidden onChange={(e) => onFile(e.target.files?.[0])} />
    </>
  )
}

function PhotoSection({ patientId, photos, profilePhotoId }: { patientId: string; photos: Photo[]; profilePhotoId?: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [kind, setKind] = useState<PhotoKind>('intraorale')
  const [pending, setPending] = useState<File[]>()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<Photo>()
  const toast = useToast()
  // Il tipo si sceglie dopo lo scatto, in un foglio che compare subito.
  const save = async () => {
    if (!pending?.length) return
    setBusy(true)
    try {
      for (const f of pending) {
        const { image, thumb } = await prepareImage(f)
        await store.photos.add({ patientId, kind, date: today(), image, thumb })
      }
      toast(pending.length === 1 ? 'Foto aggiunta' : `${pending.length} foto aggiunte`)
      setPending(undefined)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Errore con la foto')
    } finally {
      setBusy(false)
    }
  }
  const pick = () => input.current?.click()
  const list = photos.filter((p) => p.id !== profilePhotoId)
  return (
    <section className="box">
      <div className="row-between">
        <p className="eyebrow">Foto e documenti</p>
        {list.length > 0 && (
          <button type="button" className="btn btn-ghost small" onClick={pick}><Icon name="plus" size={18} /> Aggiungi</button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) setPending(files)
        }}
      />
      {list.length > 0 ? (
        <div className="grid-3">
          {list.map((p) => <PhotoTile key={p.id} photo={p} onOpen={() => setOpen(p)} />)}
        </div>
      ) : (
        <div className="empty-state">
          <span className="empty-icon"><Icon name="foto" size={24} /></span>
          <p className="strong">Ancora nessuna foto</p>
          <p className="muted">Foto intraorali, radiografie e documenti restano cifrati su questo telefono.</p>
          <button type="button" className="btn" onClick={pick}><Icon name="camera" size={18} /> Aggiungi foto</button>
        </div>
      )}
      {pending && (
        <Sheet title={pending.length === 1 ? 'Che foto è?' : `Che foto sono? (${pending.length})`} onClose={() => !busy && setPending(undefined)}>
          <div className="segmented" role="radiogroup" aria-label="Tipo di foto">
            {PHOTO_KINDS.filter((k) => k !== 'profilo').map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className={`btn ${kind === k ? 'btn-dark' : ''}`} onClick={() => setKind(k)}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={save}>
            {busy ? 'Salvo…' : 'Salva'}
          </button>
        </Sheet>
      )}
      {open && <PhotoViewer photo={open} onClose={() => setOpen(undefined)} />}
    </section>
  )
}

function PhotoTile({ photo, onOpen }: { photo: Photo; onOpen: () => void }) {
  const url = useObjectUrl(() => store.photos.thumb(photo.id), [photo.id])
  return (
    <button type="button" className="photo-tile" onClick={onOpen} aria-label={`${KIND_LABEL[photo.kind]} del ${formatShort(photo.date)}`}>
      {url && <img src={url} alt="" />}
      <span className="photo-caption">
        {photo.caption || KIND_LABEL[photo.kind]}
        <br />
        {formatShort(photo.date)}
      </span>
    </button>
  )
}

function PhotoViewer({ photo, onClose }: { photo: Photo; onClose: () => void }) {
  const url = useObjectUrl(() => store.photos.image(photo.id), [photo.id])
  const [edit, setEdit] = useState(false)
  const [caption, setCaption] = useState(photo.caption ?? '')
  const [kind, setKind] = useState(photo.kind)
  const toast = useToast()
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Foto">
      <div className="viewer-bar">
        <button className="btn on-hero" onClick={onClose}><Icon name="close" size={18} /> Chiudi</button>
        <span className="small">{photo.caption || KIND_LABEL[photo.kind]} · {formatShort(photo.date)}</span>
        <button className="btn on-hero" onClick={() => setEdit(true)}><Icon name="edit" size={18} /></button>
      </div>
      {url && <img src={url} alt={photo.caption || KIND_LABEL[photo.kind]} />}
      {edit && (
        <Sheet title="Modifica foto" onClose={() => setEdit(false)}>
          <label className="field">
            <span>Didascalia</span>
            <input className="input" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Es. zona 36-37" />
          </label>
          <label className="field">
            <span>Tipo</span>
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value as PhotoKind)}>
              {PHOTO_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </label>
          <div className="form-actions">
            <button className="btn btn-danger" onClick={async () => {
              if (!confirm('Eliminare questa foto?')) return
              await store.photos.remove(photo.id)
              toast('Foto eliminata')
              onClose()
            }}><Icon name="trash" size={18} /> Elimina</button>
            <button className="btn btn-primary" onClick={async () => {
              await store.photos.update({ ...photo, caption: caption.trim() || undefined, kind })
              toast('Foto aggiornata')
              setEdit(false)
              onClose()
            }}>Salva</button>
          </div>
        </Sheet>
      )}
    </div>
  )
}

/** Ultimo sondaggio disegnato, con confronto rispetto al precedente. */
function LatestPerio({ visits }: { visits: Visit[] }) {
  const [mode, setMode] = useState<ChartMode>('depth')
  const charted = visits.filter((v) => hasPerioData(v.perio))
  if (!charted.length) return null
  const [now, before] = charted
  return (
    <section className="box stack-sm">
      <div className="row-between">
        <p className="eyebrow">Sondaggio · {formatDate(now.date)}{before && mode === 'compare' ? ` vs ${formatDate(before.date)}` : ''}</p>
        {before && (
          <button type="button" className="btn btn-ghost small" onClick={() => setMode(mode === 'depth' ? 'compare' : 'depth')}>
            {mode === 'depth' ? 'Confronta' : 'Profondità'}
          </button>
        )}
      </div>
      <PerioChart chart={now.perio} previous={before?.perio} mode={mode} />
      <PerioLegend mode={mode} />
      <PerioSummary chart={now.perio} previous={before?.perio} />
    </section>
  )
}
