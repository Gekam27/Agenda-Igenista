import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { store } from '../data'
import { RECIPIENT_ROLES, SHARE_FIELDS, type Photo, type RecipientRole, type ShareField, type ShareRecord } from '../data/types'
import { formatDate, formatShort, localDay, today } from '../domain/dates'
import { consentState, isRefused, latestConsent, needsPhotoConsent, revokedSince, shareState } from '../domain/informativa'
import { fullName, nameAndBirth } from '../domain/patients'
import { buildPatientPdf, DEFAULT_FIELDS, FIELD_LABEL, pdfFileName } from '../share/patientPdf'
import { closeLink, linksToClose, sentShares } from '../share/consentLinks'
import { deliverPdf } from '../share/deliver'
import { createShareLink, LINK_DAYS, LINK_MAX_OPENS, LINK_OPEN_CHOICES, linkStats, newPin, revokeShareLink, type LinkStat } from '../share/link'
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
  const [maxOpens, setMaxOpens] = useState<number>(LINK_MAX_OPENS)
  const [pin, setPin] = useState<string>()
  const [cloud, setCloud] = useState(false)
  /** Dichiarazione dell'igienista: il consenso c'è ma non è firmato qui. Vale per il ruolo scelto. */
  const [declared, setDeclared] = useState(false)
  useEffect(() => {
    currentSession().then((s) => setCloud(!!s), () => setCloud(false))
  }, [])

  if (!data) return <main className="page" aria-busy="true" />
  const { patient, visits, photos, consents, shares, settings } = data
  if (!patient) return <main className="page"><PageHeader title="Paziente non trovato" /></main>

  const suggested = role === 'dentista' ? patient.dentist : role === 'ortodontista' ? patient.orthodontist : ''
  const to = recipient ?? suggested ?? ''
  const last = latestConsent(consents)
  const state = shareState(consents, role)
  const photosRefused = isRefused(consentState(consents, 'foto'))
  const allPhotos = photos.filter((p) => p.kind !== 'profilo')
  const shareable = photosRefused ? allPhotos.filter((p) => !needsPhotoConsent(p)) : allPhotos
  const chosenIds = shareable.map((p) => p.id).filter((x) => photoIds.includes(x))
  const canShare = state === 'dato' || (state === 'assente' && declared)
  const chosenVisits = visitCount ? visits.slice(0, visitCount) : visits
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x])

  /** Il consenso com'è ADESSO nel telefono: può essere stato revocato da un altro dispositivo a pagina aperta. */
  const checkConsent = async (withPhotos: boolean) => {
    const now = await store.consents.byPatient(id)
    const st = shareState(now, role)
    if (isRefused(st)) throw new Error(`Il consenso alla condivisione è ${st}: la scheda non si può mandare.`)
    if (st === 'assente' && !declared) throw new Error('Manca il consenso del paziente a questo invio.')
    if (withPhotos && isRefused(consentState(now, 'foto'))) throw new Error('Il consenso alle foto non c’è più: togli le foto e riprova.')
    return { consentElsewhere: st === 'assente' || undefined, consentsSeen: now.map((c) => c.id) }
  }
  /** Aggiorna la riga del registro com'è adesso: intanto il link può essere stato chiuso o la scheda cancellata. */
  const setDelivery = async (shareId: string, delivery?: 'annullato') => {
    const now = (await store.shares.byPatient(id)).find((s) => s.id === shareId)
    return now && store.shares.add({ ...now, delivery })
  }

  const create = async (method: 'pdf' | 'link') => {
    if (!to.trim()) return toast('Scrivi a chi mandi la scheda')
    setBusy(true)
    try {
      const date = today()
      const chosen: { photo: Photo; jpeg: Uint8Array }[] = []
      for (const ph of shareable.filter((p) => chosenIds.includes(p.id))) {
        const blob = await store.photos.image(ph.id)
        // Una foto scelta che manca (non ancora arrivata su questo dispositivo) non si salta in silenzio.
        if (blob?.type !== 'image/jpeg') throw new Error(`La foto del ${formatDate(ph.date)} non è disponibile su questo dispositivo: toglila o riprova dopo la sincronizzazione.`)
        chosen.push({ photo: ph, jpeg: new Uint8Array(await blob.arrayBuffer()) })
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
      const withPhotos = chosen.some((c) => needsPhotoConsent(c.photo))
      const entry = {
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
        // Nel registro PRIMA di mandarla: se l'app si chiude mentre è aperto WhatsApp, l'invio resta annotato e il link si può revocare.
        delivery: 'in-corso' as const,
        ...(await checkConsent(withPhotos)),
      }
      if (method === 'pdf') {
        const share = await store.shares.add(entry)
        let sent = false
        try {
          sent = await deliverPdf(bytes, fileName, title)
        } finally {
          await setDelivery(share.id, sent ? undefined : 'annullato')
        }
        if (!sent) return
        toast('PDF creato e annotato nel registro')
      } else {
        const link = await createShareLink(bytes, { title, fileName, maxOpens, pin })
        const share = await store.shares
          .add({ ...entry, linkId: link.id, linkExpiresAt: link.expiresAt, linkMaxOpens: link.maxOpens, linkPin: pin })
          .catch(async (e) => {
            await revokeShareLink(link.id).catch(() => undefined) // l'indirizzo non è uscito dal telefono
            throw e
          })
        let sent = false
        try {
          await checkConsent(withPhotos)
          sent = await deliverLink(link.url, title, link.maxOpens, !!pin)
        } finally {
          if (!sent) await setDelivery(share.id, 'annullato')
          if (!sent && !(await closeLink(store, share)))
            toast('Il link non è stato mandato, ma non riesco a revocarlo adesso: revocalo dal registro quando torna la rete')
        }
        if (!sent) return
        const now = await setDelivery(share.id)
        if (now?.linkRevokedAt) toast('Il consenso è stato revocato mentre mandavi il link: il link è già chiuso')
        else toast(pin ? `Link creato. Ricorda di dire il PIN ${pin} a voce` : 'Link creato e annotato nel registro')
      }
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
        eyebrow={nameAndBirth(patient)}
        title="Condividi la scheda"
        back={<button className="btn btn-ghost" onClick={() => navigate(-1)}><Icon name="back" size={18} /> Indietro</button>}
      />

      {state === 'assente' ? (
        <section className="callout callout-warning">
          <p className="callout-title"><Icon name="attenzione" size={20} strokeWidth={2} /> {last ? 'Consenso non previsto per questo destinatario' : 'Manca il consenso firmato'}</p>
          <p className="small">
            {last
              ? 'Il paziente ha acconsentito all’invio solo al suo dentista o ortodontista.'
              : 'Prima di inviare dati sanitari serve il consenso del paziente alla condivisione.'}
          </p>
          {!last && <Link className="btn" to={`/pazienti/${id}/consenso`}>Fai firmare il consenso</Link>}
          <label className="checkbox">
            <input type="checkbox" checked={declared} onChange={(e) => setDeclared(e.target.checked)} />
            Ho già il consenso del paziente a questo invio, raccolto in altro modo (per esempio su carta)
          </label>
        </section>
      ) : isRefused(state) && last ? (
        <section className="callout callout-danger">
          <p className="callout-title"><Icon name="attenzione" size={20} strokeWidth={2} /> Consenso alla condivisione {state}</p>
          <p className="small">
            {state === 'negato'
              ? `Il ${formatDate(last.date)} il paziente non ha acconsentito all’invio della scheda.`
              : `Il ${formatDate(localDay(revokedSince(consents, 'condivisione')!))} il paziente ha revocato il consenso all’invio della scheda.`}{' '}
            PDF e link sono bloccati. Se ha cambiato idea, fai firmare un nuovo consenso.
          </p>
          <Link className="btn" to={`/pazienti/${id}/consenso`}>Nuovo consenso</Link>
        </section>
      ) : null}

      <section className="box">
        <p className="eyebrow">A chi</p>
        <div className="segmented" role="radiogroup" aria-label="Ruolo">
          {RECIPIENT_ROLES.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={role === r} className={`btn ${role === r ? 'btn-dark' : ''}`}
              onClick={() => { setRole(r); setRecipient(undefined); setDeclared(false) }}>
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
            <span className="muted small">{chosenIds.length} scelte</span>
          </div>
          <div className="grid-3">
            {shareable.map((p) => (
              <SelectablePhoto key={p.id} photo={p} selected={photoIds.includes(p.id)} onToggle={() => setPhotoIds(toggle(photoIds, p.id))} />
            ))}
          </div>
        </section>
      )}

      {shareable.length < allPhotos.length && (
        <p className="muted small">Foto e radiografie non si possono allegare: il paziente non ha dato il consenso alle foto, o l’ha revocato.</p>
      )}

      <button className="btn btn-primary btn-block" disabled={busy || !canShare} onClick={() => create('pdf')}>
        <Icon name="pdf" size={18} /> {busy ? 'Creo il PDF…' : 'Crea PDF e condividi'}
      </button>
      {cloud ? (
        <section className="box">
          <p className="eyebrow">Link cifrato</p>
          <label className="field">
            <span className="small">Si apre al massimo</span>
            <select value={maxOpens} onChange={(e) => setMaxOpens(Number(e.target.value))}>
              {LINK_OPEN_CHOICES.map((n) => <option key={n} value={n}>{n === 1 ? '1 volta' : `${n} volte`}</option>)}
            </select>
          </label>
          <label className="row small">
            <input type="checkbox" checked={!!pin} onChange={(e) => setPin(e.target.checked ? newPin() : undefined)} />
            Proteggi con un PIN da dire a voce
          </label>
          {pin && (
            <p className="callout callout-neutral small">
              PIN: <strong style={{ fontSize: '1.3em', letterSpacing: '0.15em' }}>{pin.slice(0, 3)} {pin.slice(3)}</strong>
              <br />Dillo a voce o per telefono, mai nello stesso messaggio del link. Dopo 5 PIN sbagliati il link si blocca.
            </p>
          )}
          <button className="btn btn-block" disabled={busy || !canShare} onClick={() => create('link')}>
            <Icon name="lock" size={18} /> Manda il link (scade in {LINK_DAYS} giorni)
          </button>
        </section>
      ) : null}
      <p className="muted small" style={{ textAlign: 'center' }}>
        Il PDF si crea sul telefono. Ogni invio finisce nel registro delle condivisioni.
        {cloud
          ? ' Il link è cifrato: la chiave è solo nel link, il server non può leggerlo. Puoi revocarlo quando vuoi.'
          : ' Per mandare un link cifrato con scadenza attiva la sincronizzazione nelle impostazioni.'}
      </p>

      {sentShares(shares).length > 0 && (
        <section className="box">
          <p className="eyebrow">Già condivisa</p>
          <ShareList patientId={id} shares={sentShares(shares)} cloud={cloud} />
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
async function deliverLink(url: string, title: string, maxOpens: number, withPin: boolean): Promise<boolean> {
  if (typeof navigator.share === 'function') {
    const opens = maxOpens === 1 ? 'si apre una volta sola' : `si apre al massimo ${maxOpens} volte`
    const pinNote = withPin ? ', serve il PIN che ti dico a voce' : ''
    try {
      await navigator.share({ title, text: `${title} (link cifrato, scade tra ${LINK_DAYS} giorni, ${opens}${pinNote})`, url })
      return true
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false
    }
  }
  await navigator.clipboard.writeText(url)
  return true
}

function ShareList({ patientId, shares, cloud }: { patientId: string; shares: ShareRecord[]; cloud: boolean }) {
  const { data: refused } = useQuery(async () => new Set((await linksToClose(store, patientId)).map((s) => s.id)), [patientId])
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
              {s.delivery ? ' · invio non confermato' : ''}
              {s.method === 'link' && (
                <span className="muted">
                  {' · link '}
                  {revoked ? 'revocato' : expired ? 'scaduto' : `fino al ${formatShort(localDay(s.linkExpiresAt!))}`}
                  {st ? `, aperto ${st.opened} su ${st.maxOpens}` : ''}
                  {refused?.has(s.id) && !revoked && !expired ? ', da chiudere: il paziente non lo permette più' : ''}
                  {s.linkPin && !revoked && !expired ? `, PIN ${s.linkPin}` : ''}
                </span>
              )}
            </p>
            {s.method === 'link' && !cloud && !revoked && !expired && <Link className="small" to="/impostazioni#sincronizzazione">Accedi per revocarlo</Link>}
            {s.method === 'link' && cloud && !revoked && !expired && (
              <button className="btn btn-ghost" onClick={() => revoke(s)}>Revoca</button>
            )}
          </div>
        )
      })}
    </>
  )
}
