import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import { RECIPIENT_ROLES, SHARE_FIELDS, type Photo, type RecipientRole, type ShareField, type ShareRecord } from '../data/types'
import { formatDate, formatShort, today } from '../domain/dates'
import { currentConsent } from '../domain/informativa'
import { fullName } from '../domain/patients'
import { buildPatientPdf, DEFAULT_FIELDS, FIELD_LABEL, pdfFileName } from '../share/patientPdf'
import { deliverPdf } from '../share/deliver'
import { createShareLink, LINK_DAYS, linkStats, revokeShareLink, type LinkStat } from '../share/link'
import { currentSession } from '../sync/cloud'
import { PageHeader, useToast } from '../ui/Feedback'
import { useObjectUrl, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'

const ROLE_LABEL: Record<RecipientRole, string> = { dentista: 'Dentista', ortodontista: 'Ortodontista', altro: 'Altro' }
const VISIT_CHOICES = [1, 3, 5, 0] as const

export function SharePatient() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { data } = useQuery(async () => {
    const [patient, visits, photos, studios, treatments, consents, shares, settings] = await Promise.all([
      store.patients.get(id),
      store.visits.byPatient(id),
      store.photos.byPatient(id),
      store.studios.list({ includeArchived: true }),
      store.treatmentTypes.list({ includeArchived: true }),
      store.consents.byPatient(id),
      store.shares.byPatient(id),
      store.settings.get(),
    ])
    return { patient, visits, photos, studios, treatments, consents, shares, settings }
  }, [id])

  const [role, setRole] = useState<RecipientRole>('dentista')
  const [recipient, setRecipient] = useState<string>()
  const [purpose, setPurpose] = useState('')
  const [fields, setFields] = useState<ShareField[]>(DEFAULT_FIELDS)
  const [visitCount, setVisitCount] = useState<number>(3)
  const [photoIds, setPhotoIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [cloud, setCloud] = useState(false)
  useEffect(() => {
    currentSession().then((s) => setCloud(!!s), () => setCloud(false))
  }, [])

  if (!data) return <main className="page" aria-busy="true" />
  const { patient, visits, photos, consents, shares, settings } = data
  if (!patient) return <main className="page"><PageHeader title="Paziente non trovato" /></main>

  const suggested = role === 'dentista' ? patient.dentist : role === 'ortodontista' ? patient.orthodontist : ''
  const to = recipient ?? suggested ?? ''
  const consent = currentConsent(consents)
  const shareable = photos.filter((p) => p.kind !== 'profilo')
  const chosenVisits = visitCount ? visits.slice(0, visitCount) : visits
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x])

  const create = async (method: 'pdf' | 'link') => {
    if (!to.trim()) return toast('Scrivi a chi mandi la scheda')
    setBusy(true)
    try {
      const date = today()
      const chosen: { photo: Photo; jpeg: Uint8Array }[] = []
      for (const ph of shareable.filter((p) => photoIds.includes(p.id))) {
        const blob = await store.photos.image(ph.id)
        if (blob && blob.type === 'image/jpeg') chosen.push({ photo: ph, jpeg: new Uint8Array(await blob.arrayBuffer()) })
      }
      const recipientLine = `${to.trim()} (${ROLE_LABEL[role].toLowerCase()})`
      const bytes = buildPatientPdf({
        patient,
        fields,
        visits: chosenVisits,
        photos: chosen,
        studios: new Map(data.studios.map((s) => [s.id, s])),
        treatments: new Map(data.treatments.map((t) => [t.id, t])),
        recipient: recipientLine,
        purpose: purpose.trim() || undefined,
        author: settings.privacyController,
        date,
      })
      const fileName = pdfFileName(patient, date)
      const title = `Scheda ${fullName(patient)}`
      let link: { id: string; url: string; expiresAt: string } | undefined
      if (method === 'link') {
        link = await createShareLink(bytes, { title, fileName })
        if (!(await deliverLink(link.url, title))) {
          await revokeShareLink(link.id).catch(() => {})
          return
        }
      } else if (!(await deliverPdf(bytes, fileName, title))) return
      await store.shares.add({
        patientId: id,
        date,
        recipient: to.trim(),
        recipientRole: role,
        purpose: purpose.trim() || undefined,
        fields,
        photoIds: chosen.map((c) => c.photo.id),
        visitCount: chosenVisits.length,
        method,
        fileName,
        linkId: link?.id,
        linkExpiresAt: link?.expiresAt,
      })
      toast(link ? 'Link creato e annotato nel registro' : 'PDF creato e annotato nel registro')
      navigate(`/pazienti/${id}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Errore nel creare il PDF')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="page">
      <PageHeader
        eyebrow={fullName(patient)}
        title="Condividi la scheda"
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
      />

      {!consent ? (
        <section className="callout callout-warning">
          <p className="callout-title"><Icon name="attenzione" size={20} strokeWidth={2} /> Manca il consenso firmato</p>
          <p className="small">Prima di inviare dati sanitari serve il consenso del paziente alla condivisione.</p>
          <Link className="btn" to={`/pazienti/${id}/consenso`}>Fai firmare il consenso</Link>
        </section>
      ) : !consent.choices.condivisione ? (
        <section className="callout callout-danger">
          <p className="callout-title"><Icon name="attenzione" size={20} strokeWidth={2} /> Consenso alla condivisione negato</p>
          <p className="small">Il {formatDate(consent.date)} il paziente non ha acconsentito all’invio della scheda. Fai firmare un nuovo consenso se ha cambiato idea.</p>
          <Link className="btn" to={`/pazienti/${id}/consenso`}>Nuovo consenso</Link>
        </section>
      ) : null}

      <section className="box">
        <p className="eyebrow">A chi</p>
        <div className="segmented" role="radiogroup" aria-label="Ruolo">
          {RECIPIENT_ROLES.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={role === r} className={`btn ${role === r ? 'btn-dark' : ''}`}
              onClick={() => { setRole(r); setRecipient(undefined) }}>
              {ROLE_LABEL[r]}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Nome</span>
          <input className="input" value={to} onChange={(e) => setRecipient(e.target.value)} placeholder="Es. Dott.ssa Bianchi" />
        </label>
        <label className="field">
          <span>Motivo (facoltativo)</span>
          <input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Es. valutazione parodontale" />
        </label>
      </section>

      <section className="box">
        <p className="eyebrow">Cosa mettere nel PDF</p>
        <p className="muted small">Metti solo quello che serve al collega.</p>
        {SHARE_FIELDS.map((f) => (
          <label key={f} className="checkbox">
            <input type="checkbox" checked={fields.includes(f)} onChange={() => setFields(toggle(fields, f))} />
            {FIELD_LABEL[f]}
          </label>
        ))}
        {visits.length > 0 && (
          <>
            <p className="muted small">Quante visite</p>
            <div className="segmented" role="radiogroup" aria-label="Quante visite">
              {VISIT_CHOICES.filter((n) => n === 0 || n < visits.length).map((n) => (
                <button key={n} type="button" role="radio" aria-checked={visitCount === n} className={`btn ${visitCount === n ? 'btn-dark' : ''}`} onClick={() => setVisitCount(n)}>
                  {n === 0 ? `Tutte (${visits.length})` : n === 1 ? 'Ultima' : `Ultime ${n}`}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {shareable.length > 0 && (
        <section className="box">
          <div className="row-between">
            <p className="eyebrow">Foto da allegare</p>
            <span className="muted small">{photoIds.length} scelte</span>
          </div>
          <div className="grid-3">
            {shareable.map((p) => (
              <SelectablePhoto key={p.id} photo={p} selected={photoIds.includes(p.id)} onToggle={() => setPhotoIds(toggle(photoIds, p.id))} />
            ))}
          </div>
        </section>
      )}

      <button className="btn btn-primary btn-block" disabled={busy} onClick={() => create('pdf')}>
        <Icon name="pdf" size={18} /> {busy ? 'Creo il PDF…' : 'Crea PDF e condividi'}
      </button>
      {cloud ? (
        <button className="btn btn-block" disabled={busy} onClick={() => create('link')}>
          <Icon name="lock" size={18} /> Manda un link cifrato (scade in {LINK_DAYS} giorni)
        </button>
      ) : null}
      <p className="muted small" style={{ textAlign: 'center' }}>
        Il PDF si crea sul telefono. Ogni invio finisce nel registro delle condivisioni.
        {cloud
          ? ' Il link è cifrato: la chiave è solo nel link, il server non può leggerlo. Puoi revocarlo quando vuoi.'
          : ' Per mandare un link cifrato con scadenza attiva la sincronizzazione nelle impostazioni.'}
      </p>

      {shares.length > 0 && (
        <section className="box">
          <p className="eyebrow">Già condivisa</p>
          <ShareList shares={shares} cloud={cloud} />
        </section>
      )}
    </main>
  )
}

function SelectablePhoto({ photo, selected, onToggle }: { photo: Photo; selected: boolean; onToggle: () => void }) {
  const url = useObjectUrl(() => store.photos.thumb(photo.id), [photo.id])
  return (
    <button type="button" className="photo-tile" onClick={onToggle} aria-pressed={selected}
      style={{ outline: selected ? '3px solid var(--color-primary)' : 'none', outlineOffset: 2, opacity: selected ? 1 : 0.7 }}>
      {url && <img src={url} alt="" />}
      <span className="photo-caption">{selected ? '✓ ' : ''}{photo.caption || photo.kind} · {formatShort(photo.date)}</span>
    </button>
  )
}

/** Manda il link col foglio di condivisione (WhatsApp, Mail…) o lo copia. false = annullato. */
async function deliverLink(url: string, title: string): Promise<boolean> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text: `${title} (link cifrato, scade tra ${LINK_DAYS} giorni)`, url })
      return true
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false
    }
  }
  await navigator.clipboard.writeText(url)
  return true
}

function ShareList({ shares, cloud }: { shares: ShareRecord[]; cloud: boolean }) {
  const toast = useToast()
  const [stats, setStats] = useState<Record<string, LinkStat>>({})
  const [now] = useState(() => Date.now())
  const linkIds = shares.flatMap((s) => (s.linkId ? [s.linkId] : [])).join(',')
  useEffect(() => {
    if (cloud && linkIds) linkStats(linkIds.split(',')).then(setStats, () => {})
  }, [cloud, linkIds])
  const revoke = async (s: ShareRecord) => {
    try {
      await revokeShareLink(s.linkId!)
      await store.shares.add({ ...s, linkRevokedAt: new Date().toISOString() })
      toast('Link revocato: non si apre più')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non riesco a revocare il link')
    }
  }
  return (
    <>
      {shares.map((s) => {
        const st = s.linkId ? stats[s.linkId] : undefined
        const expired = s.linkExpiresAt ? Date.parse(s.linkExpiresAt) < now : false
        const revoked = !!s.linkRevokedAt || !!st?.revoked
        return (
          <div key={s.id} className="row-between">
            <p className="small">
              {formatShort(s.date)} · {s.recipient} ({ROLE_LABEL[s.recipientRole].toLowerCase()}) · {s.visitCount} visite, {s.photoIds.length} foto
              {s.method === 'link' && (
                <span className="muted">
                  {' · link '}
                  {revoked ? 'revocato' : expired ? 'scaduto' : `fino al ${formatShort(s.linkExpiresAt!.slice(0, 10))}`}
                  {st ? `, aperto ${st.opened === 1 ? '1 volta' : `${st.opened} volte`}` : ''}
                </span>
              )}
            </p>
            {s.method === 'link' && cloud && !revoked && !expired && (
              <button className="btn btn-ghost" onClick={() => revoke(s)}>Revoca</button>
            )}
          </div>
        )
      })}
    </>
  )
}
