import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { fromB64Url } from '../data/crypto/crypto'
import { fetchSharedCard, type SharedCard } from '../share/link'
import { cloudConfigured } from '../sync/cloud'
import { downloadBlob } from '../ui/format'
import { Icon } from '../ui/Icon'

/**
 * Pagina per chi riceve il link (dentista, ortodontista): nessun accesso,
 * nessuna cassaforte. Scarica il testo cifrato e lo apre con la chiave del link.
 */
export function SharedCardPage() {
  const { id = '', key = '' } = useParams()
  const [card, setCard] = useState<SharedCard | null>()
  const [fetchError, setError] = useState<string>()
  const error = cloudConfigured() ? fetchError : 'Questo indirizzo non può aprire schede condivise.'

  useEffect(() => {
    if (!cloudConfigured()) return
    fetchSharedCard(id, key).then((c) => setCard(c ?? null), (e: Error) => setError(e.message))
  }, [id, key])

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
      ) : card === undefined ? (
        <p className="soft" aria-busy="true">Apro la scheda cifrata…</p>
      ) : card === null ? (
        <>
          <h1 className="title">Link non più valido</h1>
          <p className="soft">Il link è scaduto o è stato revocato. Chiedi all'igienista di mandarne uno nuovo.</p>
        </>
      ) : (
        <>
          <h1 className="title">{card.title}</h1>
          <p className="soft">
            Il documento è cifrato: si è aperto solo su questo dispositivo, con la chiave contenuta nel link.
            Il link scade il {fmt(card.expiresAt)}.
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
      )}
    </main>
  )
}
