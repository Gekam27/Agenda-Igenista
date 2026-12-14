import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { fromB64Url } from '../data/crypto/crypto'
import { fetchSharedCard, normalizePin, PIN_LENGTH, type OpenResult } from '../share/link'
import { cloudConfigured } from '../sync/cloud'
import { downloadBlob } from '../ui/format'
import { Icon } from '../ui/Icon'

/**
 * Pagina per chi riceve il link (dentista, ortodontista): nessun accesso,
 * nessuna cassaforte. Scarica il testo cifrato e lo apre con la chiave del link.
 */
export function SharedCardPage() {
  const { id = '', key = '' } = useParams()
  const [result, setResult] = useState<OpenResult>()
  const [fetchError, setError] = useState<string>()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const error = cloudConfigured() ? fetchError : 'Questo indirizzo non può aprire schede condivise.'
  // Ogni apertura riuscita consuma una delle aperture del link: una sola richiesta per pagina.
  const asked = useRef('')

  useEffect(() => {
    if (!cloudConfigured() || asked.current === `${id}/${key}`) return
    asked.current = `${id}/${key}`
    fetchSharedCard(id, key).then(setResult, (e: Error) => setError(e.message))
  }, [id, key])

  const tryPin = async () => {
    setBusy(true)
    try {
      setResult(await fetchSharedCard(id, key, pin))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Errore')
    } finally {
      setBusy(false)
    }
  }

  const card = result?.status === 'ok' ? result.card : undefined
  const blob = () => new Blob([fromB64Url(card!.pdf)], { type: 'application/pdf' })
  const fmt = (iso: string) => new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

  return (
    <main className="page" style={{ paddingBottom: 'var(--space-6)' }}>
      <div className="row" style={{ color: 'var(--color-primary)' }}>
        <Icon name="lock" size={28} />
        <p className="eyebrow">Scheda condivisa · Agenda Igienista</p>
      </div>
      {error ? (
        <p className="error-text">{error}</p>
      ) : result === undefined ? (
        <p className="soft" aria-busy="true">Apro la scheda cifrata…</p>
      ) : result.status === 'gone' || result.status === 'used' ? (
        <>
          <h1 className="title">Link non più valido</h1>
          <p className="soft">
            {result.status === 'used'
              ? 'Il link è già stato aperto il numero massimo di volte.'
              : 'Il link è scaduto o è stato revocato.'}{' '}
            Chiedi all'igienista di mandarne uno nuovo.
          </p>
        </>
      ) : result.status === 'pin' ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); tryPin() }}>
          <h1 className="title">Serve il PIN</h1>
          <p className="soft">L'igienista ti ha detto un PIN di {PIN_LENGTH} cifre a voce o per telefono.</p>
          <label className="field">
            <span>PIN</span>
            <input inputMode="numeric" autoComplete="one-time-code" autoFocus value={pin}
              onChange={(e) => setPin(normalizePin(e.target.value).slice(0, PIN_LENGTH))} />
          </label>
          {result.wrong && (
            <p className="error-text">
              PIN sbagliato. {result.left === 1 ? 'Resta un solo tentativo' : `Restano ${result.left} tentativi`}, poi il link si blocca.
            </p>
          )}
          <button className="btn btn-primary btn-block" disabled={busy || pin.length !== PIN_LENGTH}>
            {busy ? 'Controllo…' : 'Apri la scheda'}
          </button>
        </form>
      ) : card ? (
        <>
          <h1 className="title">{card.title}</h1>
          <p className="soft">
            Il documento è cifrato: si è aperto solo su questo dispositivo, con la chiave contenuta nel link.
            Il link scade il {fmt(card.expiresAt)}
            {result.status === 'ok' && (result.left === 0 ? ' e non si potrà più riaprire: scarica il PDF se ti serve.' : ` e si può aprire ancora ${result.left === 1 ? 'una volta' : `${result.left} volte`}.`)}
          </p>
          <button className="btn btn-primary btn-block" onClick={() => {
            const url = URL.createObjectURL(blob())
            window.open(url, '_blank', 'noopener')
            setTimeout(() => URL.revokeObjectURL(url), 60_000)
          }}>
            Apri il PDF
          </button>
          <button className="btn btn-block" onClick={() => downloadBlob(blob(), card.fileName)}>Scarica il PDF</button>
          <p className="muted small">Contiene dati sanitari: conservalo solo se serve alla cura del paziente e non inoltrarlo.</p>
        </>
      ) : null}
    </main>
  )
}
