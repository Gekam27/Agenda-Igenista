import { chairPath } from '../ui/chairPath'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import { PHOTO_KINDS, type Photo, type PhotoKind } from '../data/types'
import { capitalize, formatDate, formatMonth, formatShort, fromISODate, localDay, today } from '../domain/dates'
import { assertPhotoAllowed, latestConsent, needsPhotoConsent, photoBlocked, refusedPurposes, revokedSince } from '../domain/informativa'
import { savePatientEdit } from '../data/rebase'
import { fullName, nameAndBirth } from '../domain/patients'
import { linksToClose, sentShares } from '../share/consentLinks'
import { deletePatient } from '../share/deletePatient'
import { lastSession, recallDue, recallMonthsFor, telLink } from '../domain/recalls'
import { Avatar } from '../ui/Avatar'
import { PageHeader, Sheet, useToast } from '../ui/Feedback'
import { STATUS_LABEL } from '../ui/format'
import { Directory } from './patients/Directory'
import { ageAt, displayTime } from '../domain/dates'
import { indexTrend } from '../domain/progress'
import './patients/patients.css'
import { StudioBadge } from '../ui/studio'
import { useObjectUrl, useQuery } from '../ui/hooks'
import { useModalFocus } from '../ui/useModalFocus'
import { Icon } from '../ui/Icon'
import { prepareImage } from '../ui/images'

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
  const { id } = useParams()
  return (
    <main className={'np-workspace' + (id ? ' np-open' : '')}>
      <Directory selected={id} />
      {id ? (
        <RecordView key={id} id={id} />
      ) : (
        <div className="np-prompt">
          <section>
            <h2>Seleziona un paziente</h2>
            <p>Verifica la data di nascita e lo studio prima di aprire la cartella.</p>
          </section>
        </div>
      )}
    </main>
  )
}

// La chiave sul componente separa anche query, foto e pannelli della scheda precedente.
function RecordView({ id }: { id: string }) {
  const [dialog, setDialog] = useState<'tools' | 'chair' | 'appointments' | 'indices'>()
  const photosRef = useRef<HTMLDivElement>(null)
  const close = () => setDialog(undefined)
  const { data, error } = useQuery(async () => {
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

  if (error) return <p role="alert">Cartella non disponibile. Riprova.</p>
  if (!data) return <section aria-busy="true" />
  const { patient, visits, appts, photos, studios, treatments, settings } = data
  if (!patient)
    return (
      <section className="page">
        <PageHeader title="Paziente non trovato" />
        <Link to="/pazienti">Torna all'elenco</Link>
      </section>
    )

  const date = today()
  const upcoming = appts.filter((a) => a.date >= date && a.status === 'previsto')
  const firstYear = [
    ...visits.map((v) => v.date),
    ...appts.filter((a) => a.status === 'fatto').map((a) => a.date),
  ].sort()[0]
  const last = lastSession(visits, appts, date)
  const recall = last ? recallDue(patient, last, settings) : undefined
  const shownVisits = showAll ? visits : visits.slice(0, 4)

  const next = upcoming[0]
  const todays = upcoming.filter((a) => a.date === date)
  const photoCount = photos.filter((p) => p.id !== patient.profilePhotoId).length
  const indices = [indexTrend(visits, 'plaqueIndex'), indexTrend(visits, 'bleedingIndex')]
  const appointment = (a: (typeof appts)[number], compact = false) => (
    <Link key={a.id} className="np-entry" to={'/appuntamento/' + a.id}>
      <div>
        {a.date === date ? 'Oggi' : formatShort(a.date)}
        {a.date !== date && <small>{a.date.slice(0, 4)}</small>}
        <strong>{displayTime(a.time)}</strong>
      </div>
      <div>
        <b>{treatments.get(a.treatmentTypeId)?.name || 'Appuntamento'}</b>
        <p className="np-meta">
          {a.durationMin} min · {studios.get(a.studioId)?.name} {!compact && ' · ' + STATUS_LABEL[a.status]}
        </p>
      </div>
      <Icon name="next" size={16} />
    </Link>
  )
  return (
    <article className="np-record">
      <div className="np-toolbar">
        <Link to="/pazienti" className="np-link">
          <Icon name="back" size={16} /> Pazienti
        </Link>
        <Link className="np-link" to={`/pazienti/${id}/vista`} aria-label="Mostra al paziente">
          Mostra
        </Link>
        <Link className="np-link" to={`/pazienti/${id}/modifica`}>
          <Icon name="edit" size={16} /> Modifica
        </Link>
        <button className="np-link" aria-label="Altre azioni" onClick={() => setDialog('tools')}>
          <Icon name="altro" size={18} />
        </button>
      </div>
      <header className="np-id">
        <div className="np-identity">
          {patient.profilePhotoId && <ProfilePhoto patientId={id} />}
          <div>
            <h1>{fullName(patient)}</h1>
            <div className="np-meta">
              {patient.birthDate
                ? patient.birthDate.split('-').reverse().join('/') +
                  ' · ' +
                  ageAt(patient.birthDate, today()) +
                  ' anni'
                : 'Nascita non registrata'}
              {patient.studioIds
                .map((sid) => studios.get(sid))
                .map(
                  (s) =>
                    s && (
                      <span key={s.id}>
                        <StudioBadge studio={s} size={18} />
                        {s.name}
                      </span>
                    ),
                )}
              {patient.archived && <b>Archiviato</b>}
            </div>
          </div>
        </div>
        {(patient.allergies || patient.medicalNotes) && (
          <section aria-label="Avvertenze" className="np-warning">
            <Icon name="attenzione" size={18} />
            <div>
              {patient.allergies && <b>Allergie · {patient.allergies}</b>}
              {patient.medicalNotes && <span className="pre-line">{patient.medicalNotes}</span>}
            </div>
          </section>
        )}
        <div className="np-start">
          {todays.length ? (
            <button className="btn btn-primary" onClick={() => setDialog('chair')}>
              In poltrona <Icon name="next" size={17} />
            </button>
          ) : (
            <Link className="btn btn-primary" to={chairPath(id)}>
              In poltrona <Icon name="next" size={17} />
            </Link>
          )}
          <button
            className="np-link"
            onClick={() => {
              photosRef.current?.focus()
              photosRef.current?.scrollIntoView({ block: 'start' })
            }}
          >
            Allegati · {photoCount}
          </button>
        </div>
      </header>
      <div className="np-columns">
        <div>
          <div className="row-between">
            <h2>
              <button className="np-link" onClick={() => setDialog('appointments')}>
                Appuntamenti <Icon name="next" size={16} />
              </button>
            </h2>
            <Link className="np-link" to={`/appuntamento/nuovo?patient=${id}`}>
              <Icon name="plus" size={16} /> Fissa
            </Link>
          </div>
          {next ? appointment(next, true) : <p className="muted">Nessun appuntamento in programma.</p>}
          {visits[0]?.nextTime && (
            <div className="np-plan">
              <b>
                Dalla visita del {formatShort(visits[0].date)} {visits[0].date.slice(0, 4)}
              </b>
              <p className="pre-line">{visits[0].nextTime}</p>
            </div>
          )}
          <div className="row-between np-section">
            <h2>
              Visite <small>{visits.length}</small>
            </h2>
            <Link className="np-link" to={`/pazienti/${id}/visita`}>
              <Icon name="plus" size={16} /> Nuova visita
            </Link>
          </div>
          {visits.length === 0 && <p className="muted">Ancora nessuna visita registrata.</p>}
          <div>
            {shownVisits.map((v, i) => {
              const t = v.treatmentTypeId ? treatments.get(v.treatmentTypeId) : undefined
              return (
                <Link key={v.id} to={`/pazienti/${id}/visita/${v.id}`} className="np-entry">
                  <div>
                    {formatShort(v.date)}
                    <small>{v.date.slice(0, 4)}</small>
                  </div>
                  <div className="np-visit">
                    <b>{t?.name || 'Visita'}</b>
                    {v.studioId && <div className="np-meta">{studios.get(v.studioId)?.name}</div>}
                    {v.notes &&
                      (looksTidy(v.notes) ? (
                        <NotesText text={v.notes} className="quote" />
                      ) : (
                        <p className="quote pre-line">“{v.notes}”</p>
                      ))}
                    {(v.plaqueIndex != null || v.bleedingIndex != null) && (
                      <p className="muted">
                        {v.plaqueIndex != null && `Placca ${v.plaqueIndex}%`}
                        {v.plaqueIndex != null && v.bleedingIndex != null && ' · '}
                        {v.bleedingIndex != null && `Sanguinamento ${v.bleedingIndex}%`}
                      </p>
                    )}
                    {hasPerioData(v.perio) && <p className="muted">Sondaggio: {perioSummary(v.perio)}</p>}
                    {v.probing && (
                      <p className="muted pre-line">
                        {hasPerioData(v.perio) ? 'Note sondaggio' : 'Sondaggio'}: {v.probing}
                      </p>
                    )}
                    {i > 0 && v.nextTime && (
                      <p className="small" style={{ color: 'var(--color-warning-text)' }}>
                        Prossima volta: {lcFirst(v.nextTime)}
                      </p>
                    )}
                  </div>
                  <Icon name="next" size={16} />
                </Link>
              )
            })}
          </div>
          {visits.length > 4 && (
            <button
              className="btn btn-ghost small"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => setShowAll((x) => !x)}
            >
              {showAll ? 'Mostra meno' : `Mostra tutte le ${visits.length} visite`}
            </button>
          )}
          {appts.some((a) => a.status === 'non_presentato') && (
            <div className="row wrap" style={{ gap: 6 }}>
              {appts
                .filter((a) => a.status === 'non_presentato')
                .map((a) => (
                  <span key={a.id} className="chip chip-critical">
                    <Icon name="non-presentato" size={14} strokeWidth={2} /> Non presentato ·{' '}
                    {formatShort(a.date)}
                  </span>
                ))}
            </div>
          )}
        </div>
        <aside className="np-facts">
          <h2>Indici clinici</h2>
          <div className="np-pair" title="Andamento delle ultime sei misure disponibili">
            {indices.map(({ key, last, points }) => {
              const series = points.slice(-6)
              return (
                <div key={key}>
                  {key === 'plaqueIndex' ? 'Placca' : 'Sanguinamento'}
                  {last ? (
                    <>
                      <div className="row">
                        <b>{last.value}%</b>
                        {series.length > 1 && (
                          <svg aria-hidden="true" viewBox="0 0 64 32" width={64}>
                            <polyline
                              stroke="currentColor"
                              fill="none"
                              points={series
                                .map((p, i) =>
                                  [2 + (i * 60) / (series.length - 1), 30 - p.value * 0.28].join(','),
                                )
                                .join(' ')}
                            />
                            {series.map((p, i) => (
                              <circle
                                key={i}
                                cx={2 + (i * 60) / (series.length - 1)}
                                cy={30 - p.value * 0.28}
                                r={1.8}
                                fill="currentColor"
                              />
                            ))}
                          </svg>
                        )}
                      </div>
                      {formatShort(last.date)} {last.date.slice(0, 4)}
                    </>
                  ) : (
                    <p>Non rilevato</p>
                  )}
                </div>
              )
            })}
          </div>
          {indices.some((x) => x.last) && (
            <button className="np-link" onClick={() => setDialog('indices')}>
              Confronta le visite
              <Icon name="next" size={16} />
            </button>
          )}
          {visits.some((v) => hasPerioData(v.perio)) && (
            <button className="np-link" onClick={() => document.getElementById('np-perio')?.focus()}>
              Sondaggio parodontale
              <Icon name="next" size={16} />
            </button>
          )}
          <h2>Archivio</h2>
          <button className="np-link" onClick={() => photosRef.current?.focus()}>
            Foto e documenti · {photoCount}
            <Icon name="next" size={16} />
          </button>
          <button className="np-link" onClick={() => document.getElementById('np-privacy')?.focus()}>
            Consenso e privacy
            <Icon name="next" size={16} />
          </button>
          <h2>Riferimenti</h2>
          <Info
            label="Telefono"
            value={patient.phone}
            href={telLink(patient.phone)}
          />
          <Info
            label="Prossimo richiamo"
            value={recall ? capitalize(formatMonth(recall)) : undefined}
            note={recall ? `ogni ${recallMonthsFor(patient, settings)} mesi` : undefined}
          />
          <Info label="Dentista" value={patient.dentist} />
          <Info label="Ortodontista" value={patient.orthodontist} />
          {firstYear && <Info label="Paziente dal" value={String(fromISODate(firstYear).getFullYear())} />}
          {patient.taxCode && <Info label="Codice fiscale" value={patient.taxCode} />}
          {patient.email && <Info label="Email" value={patient.email} />}
        </aside>
      </div>
      <div tabIndex={-1} id="np-perio">
        <LatestPerio visits={visits} />
      </div>
      <div tabIndex={-1} ref={photosRef}>
        <PhotoSection patientId={id} photos={photos} profilePhotoId={patient.profilePhotoId} />
      </div>
      <div tabIndex={-1} id="np-privacy">
        <PrivacySection patientId={id} name={nameAndBirth(patient)} />
      </div>
      {dialog && (
        <Sheet
          title={
            {
              chair: 'In poltrona',
              appointments: 'Appuntamenti',
              indices: 'Indici clinici',
              tools: 'Altre azioni',
            }[dialog]
          }
          onClose={close}
        >
          <p>
            {fullName(patient)} ·{' '}
            {patient.birthDate?.split('-').reverse().join('/') || 'Nascita non registrata'}
          </p>
          {dialog === 'appointments' && (
            <>
              <Link className="btn btn-primary" to={`/appuntamento/nuovo?patient=${id}`}>
                Fissa appuntamento
              </Link>
              {appts.length === 0 && <p>Nessun appuntamento</p>}
              {appts.map((a) => appointment(a))}
            </>
          )}
          {dialog === 'indices' && (
            <table className="np-index">
              <thead>
                <tr>
                  <th>Visita</th>
                  <th>Placca</th>
                  <th>Sanguinamento</th>
                </tr>
              </thead>
              <tbody>
                {visits.map((v) => (
                  <tr key={v.id}>
                    <td>
                      {formatShort(v.date)} {v.date.slice(0, 4)}
                    </td>
                    <td>{v.plaqueIndex == null ? '—' : v.plaqueIndex + '%'}</td>
                    <td>{v.bleedingIndex == null ? '—' : v.bleedingIndex + '%'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {dialog === 'chair' && (
            <>
              <p>Scegli l’appuntamento di oggi</p>
              {todays.map((a) => (
                <Link className="btn" key={a.id} to={chairPath(a)}>
                  {displayTime(a.time)} · {studios.get(a.studioId)?.name} ·{' '}
                  {treatments.get(a.treatmentTypeId)?.name}
                </Link>
              ))}
              <Link className="btn btn-ghost" to={chairPath(id)}>
                Senza appuntamento
              </Link>
            </>
          )}
          {dialog === 'tools' && (
            <>
              <div className="row">
                <ProfilePhoto patientId={id} />
                Foto profilo
              </div>
              <Link className="np-link" to={`/pazienti/${id}/condividi`}>
                Condividi la scheda (PDF)
              </Link>
              <Link className="np-link" to={`/pazienti/${id}/consenso`}>
                Consenso e privacy
              </Link>
              <Link className="np-link" to={`/esporta-ai?paziente=${id}`}>
                Esporta la scheda per AI
              </Link>
            </>
          )}
        </Sheet>
      )}
    </article>
  )
}

function PrivacySection({ patientId, name }: { patientId: string; name: string }) {
  const navigate = useNavigate()
  const toast = useToast()
  const { data } = useQuery(async () => {
    const [consents, shares, refused] = await Promise.all([
      store.consents.byPatient(patientId),
      store.shares.byPatient(patientId),
      linksToClose(store, patientId),
    ])
    return { consent: latestConsent(consents), revokedAt: revokedSince(consents, 'tutto'), no: refusedPurposes(consents), shares: sentShares(shares), refused: refused.length }
  }, [patientId])
  if (!data) return null
  const { consent, revokedAt, no, shares, refused } = data
  return (
    <section className="box">
      <p className="eyebrow">Condivisione e privacy</p>
      <Link className="btn btn-primary btn-block" to={`/pazienti/${patientId}/condividi`}>
        <Icon name="condividi" size={18} /> Condividi la scheda (PDF)
      </Link>
      <Link
        className="row-between"
        to={`/pazienti/${patientId}/consenso`}
        style={{ color: 'var(--color-text)', minHeight: 44 }}
      >
        <span className="small">
          {!consent
            ? 'Consenso privacy da far firmare'
            : revokedAt
              ? `Consenso revocato il ${formatDate(localDay(revokedAt))}`
              : `Consenso firmato il ${formatShort(consent.date)} ${consent.date.slice(0, 4)}${no ? ` · ${no}` : ''}`}
        </span>
        {!consent && <span className="chip chip-critical">Manca</span>}
        <Icon name="next" size={18} />
      </Link>
      {refused > 0 && (
        <p className="callout callout-danger small">
          {refused === 1 ? 'Un link già mandato è ancora aperto' : `${refused} link già mandati sono ancora aperti`}, ma il paziente
          non lo permette più. Si chiude da solo appena c’è il collegamento al cloud.
        </p>
      )}
      {shares.length > 0 && (
        <p className="muted small">
          Condivisa {shares.length === 1 ? '1 volta' : `${shares.length} volte`}, l’ultima il{' '}
          {formatShort(shares[0].date)} con {shares[0].recipient}.
        </p>
      )}
      <button
        className="btn btn-ghost small"
        style={{ alignSelf: 'flex-start', color: 'var(--color-danger-text)' }}
        onClick={async () => {
          if (
            !confirm(
              `Cancellare per sempre la scheda di ${name}? Visite, foto, consensi e registro spariscono e non si possono recuperare. Per i tuoi compensi restano solo data, studio, tipo e durata delle sedute segnate come fatte o non presentate, senza nome.`,
            )
          )
            return
          try {
            if (!(await deletePatient(store, patientId, (m) => confirm(m)))) return
            toast('Scheda cancellata')
            navigate('/pazienti', { replace: true })
          } catch (e) {
            toast(e instanceof Error ? e.message : 'Scheda non cancellata: riprova')
          }
        }}
      >
        <Icon name="trash" size={16} /> Cancella scheda
      </button>
    </section>
  )
}

function Info({ label, value, href, note }: { label: string; value?: string; href?: string; note?: string }) {
  return (
    <div>
      <p className="muted" style={{ fontSize: 14 }}>
        {label}
      </p>
      {href ? (
        <a href={href} className="info-value">
          {value}
        </a>
      ) : (
        <p className="info-value nowrap">{value || '—'}</p>
      )}
      {note && (
        <p className="muted" style={{ fontSize: 14 }}>
          {note}
        </p>
      )}
    </div>
  )
}

function ProfilePhoto({ patientId }: { patientId: string }) {
  const { data: patient } = useQuery(() => store.patients.get(patientId), [patientId])
  const refused = usePhotosRefused(patientId)
  const input = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const onFile = async (f?: File) => {
    if (!f || !patient) return
    try {
      const { image, thumb } = await prepareImage(f)
      await assertPhotoAllowed(store, patientId, 'profilo')
      const ph = await store.photos.add({ patientId, kind: 'profilo', date: today(), image, thumb })
      try {
        await savePatientEdit(store, { ...patient, profilePhotoId: ph.id }, patient)
      } catch (e) {
        await store.photos.remove(ph.id)
        throw e
      }
      toast('Foto profilo aggiornata')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Errore con la foto')
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={() => (refused ? toast(PHOTOS_REFUSED) : input.current?.click())}
        style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', position: 'relative' }}
        aria-label="Cambia foto profilo"
      >
        <Avatar patient={patient} size={56} />
        <span
          className="avatar"
          style={{
            position: 'absolute',
            right: -2,
            bottom: -2,
            width: 23,
            height: 23,
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
          }}
        >
          <Icon name="camera" size={16} />
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="user"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          onFile(f)
        }}
      />
    </>
  )
}

const PHOTOS_REFUSED = 'Il paziente ha negato o revocato il consenso alle foto: si possono aggiungere solo documenti.'
/** Il paziente ha negato o revocato il consenso alle foto. */
function usePhotosRefused(patientId: string): boolean {
  return !!useQuery(async () => photoBlocked(await store.consents.byPatient(patientId), 'intraorale'), [patientId]).data
}

function PhotoSection({
  patientId,
  photos,
  profilePhotoId,
}: {
  patientId: string
  photos: Photo[]
  profilePhotoId?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState('')
  const refused = usePhotosRefused(patientId)
  const [kind, setKind] = useState<PhotoKind>('intraorale')
  const [pending, setPending] = useState<File[]>()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<Photo>()
  const toast = useToast()
  // Il tipo si sceglie dopo lo scatto, in un foglio che compare subito.
  const save = async () => {
    if (!pending?.length) return
    setBusy(true)
    // Una foto che non si legge non blocca le altre; da riprovare restano solo quelle non salvate (niente doppioni).
    const failed: File[] = []
    let reason = ''
    for (const f of pending) {
      try {
        const { image, thumb } = await prepareImage(f)
        // A ogni foto: il no può arrivare a metà. Il tipo già scelto non diventa mai «documento» da solo.
        await assertPhotoAllowed(store, patientId, kind)
        await store.photos.add({ patientId, kind, date: today(), image, thumb })
      } catch (e) {
        failed.push(f)
        reason = e instanceof Error ? e.message : 'Errore con la foto'
      }
    }
    const added = pending.length - failed.length
    const done = added === 1 ? 'Foto aggiunta' : `${added} foto aggiunte`
    toast(!failed.length ? done : `${added ? `${done}, ${failed.length} no. ` : ''}${reason}`)
    setPending(failed.length ? failed : undefined)
    setBusy(false)
  }
  const pick = () => input.current?.click()
  const list = photos.filter((p) => p.id !== profilePhotoId)
  return (
    <section className="box">
      <div className="row-between">
        <p className="eyebrow">Foto e documenti</p>
        {list.length > 0 && (
          <button type="button" className="btn btn-ghost small" onClick={pick}>
            <Icon name="plus" size={18} /> Aggiungi
          </button>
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
          if (refused) setKind('documento')
          if (files.length) setPending(files)
        }}
      />
      {refused && <p className="muted small">{PHOTOS_REFUSED}</p>}
      {list.length > 0 ? (
        <>
          <select
            className="input"
            aria-label="Filtra gli allegati"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">Tutti gli allegati · {list.length}</option>
            {PHOTO_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]} · {list.filter((x) => x.kind === k).length}
              </option>
            ))}
          </select>
          <div className="grid-3">
            {list
              .filter((x) => !filter || filter === x.kind)
              .map((p) => (
                <PhotoTile key={p.id} photo={p} onOpen={() => setOpen(p)} />
              ))}
          </div>
        </>
      ) : (
        <div className="empty-state">
          <span className="empty-icon">
            <Icon name="foto" size={24} />
          </span>
          <p className="strong">Ancora nessuna foto</p>
          <p className="muted">
            Foto intraorali, radiografie e documenti restano cifrati su questo telefono.
          </p>
          <button type="button" className="btn" onClick={pick}>
            <Icon name="camera" size={18} /> {refused ? 'Aggiungi documento' : 'Aggiungi foto'}
          </button>
        </div>
      )}
      {pending && (
        <Sheet
          title={pending.length === 1 ? 'Che foto è?' : `Che foto sono? (${pending.length})`}
          onClose={() => !busy && setPending(undefined)}
        >
          <div className="segmented" role="radiogroup" aria-label="Tipo di foto">
            {PHOTO_KINDS.filter((k) => k !== 'profilo' && !(refused && needsPhotoConsent({ kind: k }))).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                className={`btn ${kind === k ? 'btn-dark' : ''}`}
                onClick={() => setKind(k)}
              >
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
    <button
      type="button"
      className="photo-tile"
      onClick={onOpen}
      aria-label={`${KIND_LABEL[photo.kind]} del ${formatShort(photo.date)}`}
    >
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
  const { data: available, error: unreadable } = useQuery(async () => !!(await store.photos.image(photo.id)), [photo.id])
  const [edit, setEdit] = useState(false)
  const [caption, setCaption] = useState(photo.caption ?? '')
  const [kind, setKind] = useState(photo.kind)
  const refused = usePhotosRefused(photo.patientId)
  const toast = useToast()
  const ref = useModalFocus<HTMLDivElement>(onClose)
  return (
    <div className="viewer" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Foto">
      <div className="viewer-bar">
        <button className="btn on-hero" onClick={onClose}>
          <Icon name="close" size={18} /> Chiudi
        </button>
        <span className="small">
          {photo.caption || KIND_LABEL[photo.kind]} · {formatShort(photo.date)}
        </span>
        <button className="btn on-hero" aria-label="Modifica foto" onClick={() => setEdit(true)}>
          <Icon name="edit" size={18} />
        </button>
      </div>
      {url && <img src={url} alt={photo.caption || KIND_LABEL[photo.kind]} />}
      {(available === false || !!unreadable) && <p role="alert">Questa foto non è disponibile su questo dispositivo.</p>}
      {edit && (
        <Sheet title="Modifica foto" onClose={() => setEdit(false)}>
          <label className="field">
            <span>Didascalia</span>
            <input
              className="input"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Es. zona 36-37"
            />
          </label>
          <label className="field">
            <span>Tipo</span>
            <select className="input" value={refused ? photo.kind : kind} disabled={refused} onChange={(e) => setKind(e.target.value as PhotoKind)}>
              {PHOTO_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <div className="form-actions">
            <button
              className="btn btn-danger"
              onClick={async () => {
                if (!confirm('Eliminare questa foto?')) return
                await store.photos.remove(photo.id)
                toast('Foto eliminata')
                onClose()
              }}
            >
              <Icon name="trash" size={18} /> Elimina
            </button>
            <button
              className="btn btn-primary"
              onClick={async () => {
                try {
                  // Cambiare tipo aggirerebbe il no alle foto, in un verso e nell'altro. La didascalia si corregge sempre.
                  let no: unknown
                  if (kind !== photo.kind) await assertPhotoAllowed(store, photo.patientId, photo.kind, kind).catch((e) => (no = e))
                  await store.photos.update({ ...photo, caption: caption.trim() || undefined, kind: no ? photo.kind : kind })
                  toast(no ? 'Didascalia salvata. Il tipo non si può cambiare: il paziente non permette le foto.' : 'Foto aggiornata')
                } catch (e) {
                  toast(e instanceof Error ? e.message : 'Foto non aggiornata')
                }
                setEdit(false)
                onClose()
              }}
            >
              Salva
            </button>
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
        <p className="eyebrow">
          Sondaggio · {formatDate(now.date)}
          {before && mode === 'compare' ? ` vs ${formatDate(before.date)}` : ''}
        </p>
        {before && (
          <button
            type="button"
            className="btn btn-ghost small"
            onClick={() => setMode(mode === 'depth' ? 'compare' : 'depth')}
          >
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
