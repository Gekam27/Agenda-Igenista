/**
 * Pagina PC minima (UI di prova: il design definitivo è di Codex). Stati del contratto:
 * invito (QR) → abbinato (codice di 6 cifre) → nota-pronta ("Mostra nota", testo NON nel DOM) → nota-mostrata
 * (copia per sezione o tutta, solo su clic) → chiusa / scaduta / revocata / errore.
 * La nota sparisce dopo PC_NOTE_TTL_MS dall'arrivo, con "Ho finito" o alla chiusura/nascondimento della pagina.
 */
import { useEffect, useMemo, useState } from 'react'
import { PcReceiver } from '../transfer/pc'
import { pcTransferRemote } from '../transfer/pcRemote'
import { qrPath } from '../transfer/qr'
import type { TransferRemote } from '../transfer/remote'
import { TransferError, type PcState, type TransferPayload } from '../transfer/types'

const env = import.meta.env as Record<string, string | undefined>

function defaultRemote(): TransferRemote | TransferError {
  try {
    return pcTransferRemote(env.VITE_SUPABASE_URL ?? '', env.VITE_SUPABASE_ANON_KEY ?? '')
  } catch (e) {
    return e instanceof TransferError ? e : new TransferError('cloud-non-configurato')
  }
}

const fmtCode = (c: string) => `${c.slice(0, 3)} ${c.slice(3)}`
const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
function fmtLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function sectionText(s: TransferPayload['sections'][number]): string {
  return [s.title, ...s.lines.map((l) => `- ${l}`)].join('\n')
}
const noteText = (p: TransferPayload) => p.sections.map(sectionText).join('\n\n')

function QrSvg({ text }: { text: string }) {
  const { d, size } = useMemo(() => qrPath(text), [text])
  return (
    <svg role="img" aria-label="Codice QR della postazione" viewBox={`0 0 ${size} ${size}`} width={Math.max(240, size * 5)} height={Math.max(240, size * 5)} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  )
}

const END_MESSAGES: Partial<Record<PcState, string>> = {
  chiusa: 'Collegamento chiuso. La nota non è più in questa pagina.',
  scaduta: 'Tempo scaduto. La nota e le chiavi sono state cancellate da questa pagina.',
  revocata: 'Il telefono ha chiuso il collegamento. Niente è rimasto in questa pagina.',
  errore: 'Si è verificato un errore. Niente è rimasto in questa pagina.',
}

interface View {
  inviteText?: string
  inviteExpiresAt?: number
  code?: string
  expiresAt?: number
  label: string
}

const snapshot = (r: PcReceiver): View => ({
  inviteText: r.inviteText,
  inviteExpiresAt: r.inviteExpiresAt,
  code: r.code,
  expiresAt: r.expiresAt,
  label: r.stationLabel,
})

export function PcPage({ remote: injected, now = Date.now }: { remote?: TransferRemote; now?: () => number }) {
  const [remote] = useState(() => injected ?? defaultRemote())
  const [r] = useState(() =>
    remote instanceof TransferError
      ? null
      : new PcReceiver({
          remote,
          now,
          setTimer: (fn, ms) => window.setTimeout(fn, ms),
          clearTimer: (h) => window.clearTimeout(h as number),
        }),
  )
  const [label, setLabel] = useState('Postazione PC')
  const [state, setState] = useState<PcState | 'inizio'>('inizio')
  const [view, setView] = useState<View>({ label: '' })
  const [error, setError] = useState<TransferError | undefined>()
  const [note, setNote] = useState<TransferPayload | null>(null)
  const [copied, setCopied] = useState('')
  const [, setClock] = useState(0)

  useEffect(() => {
    if (!r) return
    const off = r.subscribe((s, e) => {
      setState(s)
      setError(e)
      setView(snapshot(r))
      if (s !== 'nota-mostrata') setNote(null)
    })
    const wipe = () => r.wipe('chiusa')
    const wake = () => {
      if (document.visibilityState === 'visible') void r.tick()
    }
    const tick = window.setInterval(() => setClock((c) => c + 1), 1000)
    window.addEventListener('pagehide', wipe)
    document.addEventListener('visibilitychange', wake)
    return () => {
      off()
      window.clearInterval(tick)
      window.removeEventListener('pagehide', wipe)
      document.removeEventListener('visibilitychange', wake)
      r.wipe('chiusa')
    }
  }, [r])

  if (remote instanceof TransferError || !r) {
    return (
      <main className="pc-page">
        <h1>Ricevi la nota dal telefono</h1>
        <p role="alert">{remote instanceof TransferError ? remote.message : ''}</p>
      </main>
    )
  }

  const start = async () => {
    setNote(null)
    setCopied('')
    try {
      await r.start(label)
    } catch (e) {
      setError(e instanceof TransferError ? e : new TransferError('errore-server'))
    }
  }
  const show = () => {
    try {
      setNote(r.reveal())
    } catch (e) {
      setError(e instanceof TransferError ? e : new TransferError('errore-server'))
    }
  }
  const done = () => {
    setNote(null)
    void r.close()
  }
  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
    } catch {
      setCopied('')
      setError(new TransferError('errore-server', 'Copia non riuscita: seleziona il testo a mano.'))
    }
  }

  const left = (at?: number) => (at ? fmtLeft(at - now()) : '')

  return (
    <main className="pc-page" spellCheck={false}>
      <h1>Ricevi la nota dal telefono</h1>
      {error && state !== 'errore' && <p role="status">{error.message}</p>}

      {state === 'inizio' && (
        <section>
          <p>Questa pagina non usa account e non salva niente. Riceve una sola nota approvata.</p>
          <label>
            Nome della postazione (lo vedrai sul telefono){' '}
            <input value={label} maxLength={24} onChange={(e) => setLabel(e.target.value)} autoComplete="off" />
          </label>{' '}
          <button type="button" className="btn btn-primary" onClick={start}>
            Mostra il codice QR
          </button>
        </section>
      )}

      {state === 'invito' && view.inviteText && (
        <section aria-label="Invito">
          <p>
            Sul telefono apri <strong>Invia al PC</strong> e inquadra il codice. Postazione: <strong>{view.label}</strong>
          </p>
          <QrSvg text={view.inviteText} />
          <p>Il codice cambia tra {left(view.inviteExpiresAt)}.</p>
          <details>
            <summary>Non riesci a inquadrare?</summary>
            <p>Copia questo invito e incollalo nel telefono:</p>
            <code data-testid="invito" className="pc-invite" style={{ wordBreak: 'break-all', userSelect: 'all' }}>{view.inviteText}</code>{' '}
            <button type="button" className="btn" onClick={() => copy('invito', view.inviteText!)}>
              Copia invito
            </button>
          </details>
        </section>
      )}

      {state === 'abbinato' && view.code && (
        <section aria-label="Codice di verifica">
          <p>Controlla che sul telefono compaia lo stesso codice:</p>
          <p className="big-number" data-testid="codice" aria-label={`Codice ${view.code.split('').join(' ')}`}>
            {fmtCode(view.code)}
          </p>
          <p>Poi conferma e invia la nota dal telefono. Collegamento valido fino alle {view.expiresAt ? fmtTime(view.expiresAt) : ''}.</p>
          <button type="button" className="btn" onClick={done}>
            Annulla
          </button>
        </section>
      )}

      {state === 'nota-pronta' && (
        <section aria-label="Nota ricevuta">
          <p>
            <strong>Nota ricevuta</strong> — verifica la cartella del paziente aperta nel gestionale prima di incollare.
          </p>
          <button type="button" className="btn btn-primary" onClick={show}>
            Mostra nota
          </button>{' '}
          <button type="button" className="btn" onClick={done}>
            Ho finito
          </button>
          <p>La nota sparisce da questa pagina tra {left(view.expiresAt)}.</p>
        </section>
      )}

      {state === 'nota-mostrata' && note && (
        <section aria-label="Nota">
          <p>
            Paziente: <strong>{note.patient.initials}</strong>
            {note.patient.birthDate ? ` · nato/a il ${note.patient.birthDate}` : ''} · visita del {note.visitDate}
          </p>
          <article className="pc-note" translate="no">
            {note.sections.map((s) => (
              <div key={s.section} data-section={s.section}>
                <h2>{s.title}</h2>
                <ul>
                  {s.lines.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
                <button type="button" className="btn" onClick={() => copy(s.section, sectionText(s))}>
                  Copia «{s.title}»
                </button>
              </div>
            ))}
          </article>
          <p>
            <button type="button" className="btn btn-primary" onClick={() => copy('tutta', noteText(note))}>
              Copia tutta la nota
            </button>{' '}
            <button type="button" className="btn" onClick={done}>
              Ho finito
            </button>
          </p>
          {copied && <p role="status">Copiato.</p>}
          <p>
            La nota sparisce da questa pagina tra {left(view.expiresAt)}. Le copie già incollate o rimaste negli appunti del
            computer non si cancellano da qui.
          </p>
        </section>
      )}

      {(state === 'chiusa' || state === 'scaduta' || state === 'revocata' || state === 'errore') && (
        <section aria-label="Fine">
          <p role="status">{END_MESSAGES[state]}</p>
          {state === 'errore' && error && <p>{error.message}</p>}
          <button type="button" className="btn btn-primary" onClick={start}>
            Nuovo collegamento
          </button>
        </section>
      )}
    </main>
  )
}
