import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { deletePatient } from '../share/deletePatient'
import { store } from '../data'
import { formatDate, formatShort, today } from '../domain/dates'
import { currentConsent, latestConsent } from '../domain/informativa'
import { fullName, nameAndBirth } from '../domain/patients'
import { overdueForReview, RETENTION_YEARS } from '../domain/retention'
import { sentShares } from '../share/consentLinks'
import { PageHeader, useToast } from '../ui/Feedback'
import { useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'

/** Strumenti GDPR: registro condivisioni, consensi mancanti, schede da rivedere. */
export function Privacy() {
  const navigate = useNavigate()
  const toast = useToast()
  const [showAll, setShowAll] = useState(false)
  const [allMissing, setAllMissing] = useState(false)
  const { data } = useQuery(async () => {
    const [patients, shares, consents, visits, appts] = await Promise.all([
      store.patients.list({ includeArchived: true }),
      store.shares.list(),
      store.consents.list(),
      store.visits.range('0000-00-00', '9999-99-99'),
      store.appointments.range('0000-00-00', today()),
    ])
    return { patients, shares, consents, visits, appts }
  }, [])
  if (!data) return <main className="page" aria-busy="true" />
  const { patients, consents } = data
  const shares = sentShares(data.shares)
  const byId = new Map(patients.map((p) => [p.id, p]))
  const overdue = overdueForReview(patients, data.visits, data.appts, today())
  const active = patients.filter((p) => !p.archived)
  const withoutConsent = active.filter((p) => !currentConsent(consents.filter((c) => c.patientId === p.id)))
  const shownShares = showAll ? shares : shares.slice(0, 10)

  const remove = async (id: string, name: string) => {
    if (!confirm(`Cancellare per sempre la scheda di ${name}? Visite, foto, consensi e registro di questo paziente spariscono e non si possono recuperare. Per i tuoi compensi restano solo data, studio, tipo e durata delle sedute segnate come fatte o non presentate, senza nome.`)) return
    try {
      if (!(await deletePatient(store, id, (m) => confirm(m)))) return
      toast('Scheda cancellata')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Scheda non cancellata: riprova')
    }
  }

  return (
    <main className="page">
      <PageHeader
        title="Privacy e GDPR"
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
      />

      <section className="box">
        <div className="row-between">
          <p className="eyebrow">Registro delle condivisioni</p>
          <span className="muted small">{shares.length}</span>
        </div>
        {shares.length === 0 && <p className="muted">Nessuna scheda condivisa finora.</p>}
        {shownShares.map((s) => {
          const p = byId.get(s.patientId)
          return (
            <Link key={s.id} to={`/pazienti/${s.patientId}`} className="stack-sm" style={{ color: 'var(--color-text)', paddingBlock: 6 }}>
              <span className="strong small">{formatDate(s.date)} · {p ? fullName(p) : 'Paziente'}</span>
              <span className="muted small">
                A {s.recipient} ({s.recipientRole}){s.purpose ? ` · ${s.purpose}` : ''} · {s.visitCount} visite, {s.photoIds.length} foto · {s.fields.length} sezioni
                {s.consentElsewhere ? ' · consenso raccolto fuori dall’app' : ''}
              </span>
            </Link>
          )
        })}
        {shares.length > 10 && (
          <button className="btn btn-ghost small" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Mostra meno' : `Mostra tutte le ${shares.length}`}</button>
        )}
      </section>

      <section className="box">
        <div className="row-between">
          <p className="eyebrow">Senza consenso firmato</p>
          <span className="muted small">{withoutConsent.length} su {active.length}</span>
        </div>
        {withoutConsent.length === 0 ? (
          <p className="muted">Tutti i pazienti attivi hanno firmato.</p>
        ) : (
          (allMissing ? withoutConsent : withoutConsent.slice(0, 5)).map((p) => (
            <Link key={p.id} to={`/pazienti/${p.id}/consenso`} className="row-between" style={{ color: 'var(--color-text)', minHeight: 40 }}>
              <span className="small">{nameAndBirth(p)}</span>
              <span className="small">{latestConsent(consents.filter((c) => c.patientId === p.id)) ? 'Revocato' : 'Firma'} <Icon name="next" size={16} /></span>
            </Link>
          ))
        )}
        {withoutConsent.length > 5 && (
          <button className="btn btn-ghost small" onClick={() => setAllMissing((x) => !x)}>{allMissing ? 'Mostra meno' : `Mostra tutti i ${withoutConsent.length}`}</button>
        )}
      </section>

      <section className="box">
        <div className="row-between">
          <p className="eyebrow">Schede da rivedere</p>
          <span className="muted small">{overdue.length}</span>
        </div>
        <p className="muted small">Nessuna visita da più di {RETENTION_YEARS} anni: valuta se cancellarle.</p>
        {overdue.length === 0 && <p className="muted">Nessuna scheda oltre i {RETENTION_YEARS} anni.</p>}
        {overdue.map(({ patient: p, lastActivity }) => (
          <div key={p.id} className="row-between" style={{ minHeight: 44 }}>
            <Link to={`/pazienti/${p.id}`} className="stack-sm" style={{ color: 'var(--color-text)' }}>
              <span className="small strong">{nameAndBirth(p)}</span>
              <span className="muted small">Ultima attività {formatShort(lastActivity)} {lastActivity.slice(0, 4)}</span>
            </Link>
            <button className="btn btn-danger small" onClick={() => remove(p.id, nameAndBirth(p))}><Icon name="trash" size={16} /> Cancella</button>
          </div>
        ))}
      </section>

      <p className="muted small" style={{ textAlign: 'center' }}>
        Per una richiesta di accesso o portabilità, condividi la scheda in PDF al paziente stesso. Per una richiesta di cancellazione, usa «Cancella scheda» in fondo alla scheda.
      </p>
    </main>
  )
}
