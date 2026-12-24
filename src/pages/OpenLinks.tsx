/**
 * Link della scheda ancora aperti sul server ma senza una scheda su questo dispositivo: dopo un ripristino di un
 * backup che non ha il paziente, o dopo una cancellazione senza rete. Il server conosce solo date e aperture.
 */
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { store } from '../data'
import { formatStamp } from '../domain/conflictFields'
import { knownLinkIds } from '../share/consentLinks'
import { activeLinks, revokeShareLink, type ActiveLink } from '../share/link'
import { cloudConfigured } from '../sync/cloud'
import { useToast } from '../ui/Feedback'
import { errorMessage, useAsyncAction, useQuery } from '../ui/hooks'

/** undefined = si sta controllando; null = senza accesso al cloud non si può sapere. */
function useUnknownLinks() {
  const [server, setServer] = useState<ActiveLink[] | null>()
  const [error, setError] = useState<string>()
  // Il registro si rilegge a ogni modifica dei dati (ripristino, sincronizzazione), il server solo all'apertura.
  const { data: known } = useQuery(() => knownLinkIds(store), [])
  const reload = useCallback(async () => {
    try {
      setServer(await activeLinks())
      setError(undefined)
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [])
  useEffect(() => void reload(), [reload])
  return { links: server && (known ? server.filter((l) => !known.has(l.id)) : undefined), error, reload }
}

export function UnknownLinks() {
  const toast = useToast()
  const { links, error, reload } = useUnknownLinks()
  const revoke = useAsyncAction(async (l: ActiveLink) => {
    if (!confirm('Revocare questo link? Chi lo ha ricevuto non potrà più aprirlo.')) return
    await revokeShareLink(l.id)
    toast('Link revocato: non si apre più')
    await reload()
  })
  if (!cloudConfigured()) return null
  return (
    <section className="box" aria-label="Link aperti senza scheda">
      <div className="row-between">
        <p className="eyebrow">Link aperti senza scheda</p>
        {links && <span className="muted small">{links.length}</span>}
      </div>
      {error ? (
        <>
          <p role="alert" className="error-text">{error}</p>
          <button className="btn" onClick={() => void reload()}>Riprova</button>
        </>
      ) : links === null ? (
        <p className="muted">Per controllarli serve l’accesso al cloud. <Link to="/impostazioni#sincronizzazione">Accedi</Link></p>
      ) : !links ? (
        <p className="muted">Controllo…</p>
      ) : links.length === 0 ? (
        <p className="muted">Nessuno: tutti i link ancora aperti sono nelle schede dei pazienti.</p>
      ) : (
        <>
          <p className="muted small">
            Mandati prima di ripristinare un backup o di cancellare il paziente, oppure da un altro dispositivo che non si è ancora
            sincronizzato. Il nome non si può sapere: riconoscili dal giorno e dall’ora.
          </p>
          {links.map((l) => (
            <div key={l.id} className="row-between" style={{ minHeight: 44 }}>
              <span className="stack-sm">
                <span className="small strong">Creato il {formatStamp(l.createdAt)}</span>
                <span className="muted small">Fino al {formatStamp(l.expiresAt)}, aperto {l.opened} su {l.maxOpens}</span>
              </span>
              <button className="btn btn-danger small" disabled={revoke.busy} aria-label={`Revoca il link creato il ${formatStamp(l.createdAt)}`} onClick={() => revoke.run(l)}>Revoca</button>
            </div>
          ))}
        </>
      )}
      {revoke.error && <p role="alert" className="error-text">{revoke.error}</p>}
    </section>
  )
}

/** Accanto al ripristino: solo se ce ne sono. */
export function UnknownLinksNotice() {
  const { links } = useUnknownLinks()
  if (!links?.length) return null
  return (
    <p className="small">
      {links.length === 1 ? 'Un link già mandato è ancora aperto' : `${links.length} link già mandati sono ancora aperti`} ma la scheda non è su questo dispositivo.{' '}
      <Link to="/privacy">Controlla e revoca</Link>
    </p>
  )
}
