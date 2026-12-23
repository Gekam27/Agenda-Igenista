/**
 * In poltrona, Fase 4 — UI MINIMA DI PROVA del trasferimento telefono → PC (modalità A). Il design definitivo è di
 * Codex: qui solo il funzionamento. Raggiungibile da #/prova/invia-pc.
 *
 * Passi: scegli una visita con nota APPROVATA (o la nota sintetica in memoria) → inquadra il QR del PC (o incolla
 * l'invito) → confronta il codice di 6 cifre e conferma la postazione → anteprima (sezioni intere escludibili) →
 * invia → stato "inviata" / "ritirata dal PC" (mai "letta") · revoca in ogni momento.
 * Serve l'accesso al cloud con il secondo fattore (aal2). Il PC non riceve mai account, token o appunti personali.
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { store } from '../data'
import type { ClinicalSection, Patient, Visit } from '../data/types'
import { formatDate } from '../domain/dates'
import { fullName } from '../domain/patients'
import { PhoneTransfer } from '../transfer/phone'
import { decodeQrFrame } from '../transfer/qrScan'
import type { TransferRemote } from '../transfer/remote'
import { phoneTransferRemote } from '../transfer/supabaseRemote'
import { SYNTHETIC_PERSONAL_MARKER, SYNTHETIC_VISIT_ID, syntheticApprovedVisit } from '../transfer/synthetic'
import { TransferError, asTransferError, type PcInvite, type PhoneState, type TransferPayload } from '../transfer/types'
import { PageHeader } from '../ui/Feedback'
import { testModeOn } from '../ui/testMode'
import { useQuery } from '../ui/hooks'

const fmtCode = (c: string) => `${c.slice(0, 3)} ${c.slice(3)}`
const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })

const STATE_TEXT: Partial<Record<PhoneState, string>> = {
  inviata: 'Inviata. In attesa che il PC la ritiri.',
  ritirata: 'Ritirata dal PC: il PC l’ha scaricata e la sessione è chiusa.',
  scaduta: 'Collegamento scaduto. Sul server non resta niente da ritirare.',
  revocata: 'Collegamento chiuso. Una nota non ritirata è stata cancellata dal server.',
}

/** Scanner del QR con la fotocamera posteriore (getUserMedia + jsQR, tutto in locale). */
function QrScanner({ onText, onError }: { onText: (t: string) => void; onError: (m: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const cb = useRef({ onText, onError })
  useEffect(() => {
    cb.current = { onText, onError }
  })
  useEffect(() => {
    let stream: MediaStream | undefined
    let timer: number | undefined
    let stopped = false
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const scan = () => {
      const v = videoRef.current
      if (stopped || !v || !ctx) return
      if (v.readyState >= 2 && v.videoWidth) {
        const scale = Math.min(1, 640 / v.videoWidth)
        canvas.width = Math.round(v.videoWidth * scale)
        canvas.height = Math.round(v.videoHeight * scale)
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const text = decodeQrFrame(img.data, img.width, img.height)
        if (text) {
          stopped = true
          cb.current.onText(text)
          return
        }
      }
      timer = window.setTimeout(scan, 200)
    }
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('fotocamera non disponibile')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (stopped) return
        const v = videoRef.current!
        v.srcObject = stream
        await v.play().catch(() => {})
        scan()
      } catch {
        cb.current.onError('Fotocamera non disponibile o permesso negato: incolla il testo dell’invito.')
      }
    })()
    return () => {
      stopped = true
      if (timer) window.clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [])
  return <video ref={videoRef} muted playsInline aria-label="Inquadratura del codice QR" width={320} height={240} />
}

interface Candidate {
  visit: Visit
  patient: Patient
  synthetic?: boolean
}

/** Prova tecnica disponibile solo in modalità di test (Impostazioni → Prove tecniche). */
export function InviaPcProva(props: { remote?: TransferRemote } = {}) {
  if (!testModeOn()) {
    return (
      <main className="page">
        <PageHeader eyebrow="Prova tecnica" title="Invia la nota al PC" back={<Link to="/impostazioni">Indietro</Link>} />
        <p className="soft" data-testid="modalita-test-spenta">
          Questa prova è disponibile solo in modalità di test. <Link to="/impostazioni#test">Attivala nelle Impostazioni</Link>.
        </p>
      </main>
    )
  }
  return <InviaPcProvaPagina {...props} />
}

function InviaPcProvaPagina({ remote: injected }: { remote?: TransferRemote } = {}) {
  const [remote, setRemote] = useState<TransferRemote | null>(injected ?? null)
  const [setupError, setSetupError] = useState<TransferError | null>(null)
  const [synthetic, setSynthetic] = useState<Candidate | null>(null)
  const [chosen, setChosen] = useState<string>('')
  const [phone, setPhone] = useState<PhoneTransfer | null>(null)
  const [state, setState] = useState<PhoneState>('pronto')
  const [error, setError] = useState<TransferError | undefined>()
  const [scanning, setScanning] = useState(false)
  const [pasted, setPasted] = useState('')
  const [paired, setPaired] = useState<{ code: string; label: string; expiresAt: number } | null>(null)
  const [preview, setPreview] = useState<TransferPayload | null>(null)
  const [excluded, setExcluded] = useState<ClinicalSection[]>([])
  const [busy, setBusy] = useState(false)

  const { data: real } = useQuery(async () => {
    const visits = (await store.visits.range('0000-00-00', '9999-99-99')).filter((v) => v.approvedNote)
    const out: Candidate[] = []
    for (const v of visits.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30)) {
      const p = await store.patients.get(v.patientId)
      if (p) out.push({ visit: v, patient: p })
    }
    return out
  }, [])

  useEffect(() => {
    if (injected) return
    let alive = true
    phoneTransferRemote().then(
      (r) => alive && setRemote(r),
      (e) => alive && setSetupError(asTransferError(e)),
    )
    return () => {
      alive = false
    }
  }, [injected])

  // stato dal server mentre la nota aspetta il ritiro
  useEffect(() => {
    if (!phone || (state !== 'inviata' && state !== 'abbinato' && state !== 'confermato')) return
    const id = window.setInterval(() => void phone.refresh(), 3000)
    return () => window.clearInterval(id)
  }, [phone, state])

  useEffect(() => () => phone?.dispose(), [phone])

  const candidates: Candidate[] = [...(synthetic ? [synthetic] : []), ...(real ?? [])]
  const current = candidates.find((c) => c.visit.id === chosen)

  const fail = (e: unknown) => setError(asTransferError(e))

  const newPhone = (): PhoneTransfer | null => {
    if (!remote) return null
    const p = new PhoneTransfer({
      remote,
      now: Date.now,
      newId: () => crypto.randomUUID(),
      loadVisit: async (id) => {
        if (id === SYNTHETIC_VISIT_ID && synthetic) return { visit: synthetic.visit, patient: synthetic.patient }
        const visit = await store.visits.get(id)
        const patient = visit && (await store.patients.get(visit.patientId))
        if (!visit || !patient) throw new TransferError('nota-non-approvata', 'Visita non trovata.')
        return { visit, patient }
      },
    })
    p.subscribe((s, e) => {
      setState(s)
      setError(e)
    })
    return p
  }

  const pairWith = async (text: string) => {
    setScanning(false)
    setError(undefined)
    const p = newPhone()
    if (!p) return
    let invite: PcInvite
    try {
      invite = p.parseQr(text)
    } catch (e) {
      return fail(e)
    }
    setBusy(true)
    try {
      setPhone(p)
      setPaired(await p.pair(invite))
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const confirm = async () => {
    if (!phone || !paired) return
    try {
      phone.confirmStation(paired.code)
      setPreview(await phone.preview(chosen))
    } catch (e) {
      fail(e)
    }
  }

  const sections = preview ? preview.sections.filter((s) => !excluded.includes(s.section)).map((s) => s.section) : []

  const send = async () => {
    if (!phone) return
    setBusy(true)
    try {
      await phone.send(chosen, sections)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const revoke = async () => {
    if (!phone) return
    try {
      await phone.revoke()
    } catch (e) {
      fail(e)
    }
  }

  const restart = () => {
    phone?.dispose()
    setPhone(null)
    setPaired(null)
    setPreview(null)
    setExcluded([])
    setPasted('')
    setState('pronto')
    setError(undefined)
  }

  const live = phone && paired && !['scaduta', 'revocata', 'ritirata'].includes(state)

  return (
    <main className="page">
      <PageHeader eyebrow="Prova tecnica" title="Invia la nota al PC" back={<Link to="/impostazioni">Indietro</Link>} />
      <p className="callout callout-warning">
        Pagina di prova del trasferimento (modalità A). Usa solo dati sintetici. Il PC riceve solo la nota approvata, mai
        gli appunti personali, e non accede al tuo account.
      </p>

      {setupError && (
        <p role="alert" className="callout callout-danger">
          {setupError.message}{' '}
          {setupError.code === 'non-autenticato' && <Link to="/impostazioni">Accedi al cloud dalle impostazioni.</Link>}
        </p>
      )}
      {error && <p role="alert" className="callout callout-danger">{error.message}</p>}

      {!phone && (
        <section aria-label="Nota da inviare">
          <h2>1. Nota da inviare</h2>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const s = syntheticApprovedVisit(new Date())
              setSynthetic({ ...s, synthetic: true })
              setChosen(s.visit.id)
            }}
          >
            Crea la nota sintetica di prova (solo in memoria)
          </button>
          {synthetic && (
            <p>
              La nota sintetica contiene anche un appunto personale con «{SYNTHETIC_PERSONAL_MARKER}»: sul PC non deve
              comparire.
            </p>
          )}
          {candidates.length > 0 ? (
            <ul>
              {candidates.map((c) => (
                <li key={c.visit.id}>
                  <label>
                    <input type="radio" name="visita" checked={chosen === c.visit.id} onChange={() => setChosen(c.visit.id)} />{' '}
                    {c.synthetic ? 'SINTETICA · ' : ''}
                    {fullName(c.patient)} · {formatDate(c.visit.date)} · nota v{c.visit.approvedNote!.version}
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nessuna visita con nota approvata su questo telefono.</p>
          )}

          {current && remote && (
            <>
              <h2>2. Collega il PC</h2>
              <p>Sul PC apri la pagina «Ricevi la nota» e inquadra il codice QR.</p>
              {scanning ? (
                <>
                  <QrScanner onText={pairWith} onError={(m) => (setScanning(false), setError(new TransferError('qr-non-valido', m)))} />
                  <button type="button" className="btn" onClick={() => setScanning(false)}>
                    Chiudi la fotocamera
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => setScanning(true)} disabled={busy}>
                  Inquadra il QR del PC
                </button>
              )}
              <p>
                <label>
                  Oppure incolla l’invito mostrato dal PC
                  <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={3} autoComplete="off" spellCheck={false} />
                </label>
                <button type="button" className="btn" disabled={!pasted.trim() || busy} onClick={() => pairWith(pasted)}>
                  Usa l’invito
                </button>
              </p>
            </>
          )}
        </section>
      )}

      {phone && paired && state === 'abbinato' && (
        <section aria-label="Conferma della postazione">
          <h2>3. Conferma la postazione</h2>
          <p>
            Postazione: <strong>{paired.label || '(senza nome)'}</strong> · valido fino alle {fmtTime(paired.expiresAt)}
          </p>
          <p className="big-number" data-testid="codice-telefono">
            {fmtCode(paired.code)}
          </p>
          <p>Sul PC davanti a te compare lo stesso codice?</p>
          <button type="button" className="btn btn-primary" onClick={confirm}>
            Sì, è lo stesso codice
          </button>{' '}
          <button type="button" className="btn btn-danger" onClick={revoke}>
            No, chiudi il collegamento
          </button>
        </section>
      )}

      {phone && preview && (state === 'confermato' || state === 'invio') && (
        <section aria-label="Anteprima">
          <h2>4. Anteprima di ciò che arriva al PC</h2>
          <p>
            Paziente: <strong>{preview.patient.initials}</strong>
            {preview.patient.birthDate ? ` · nato/a il ${formatDate(preview.patient.birthDate)}` : ''} · visita del{' '}
            {formatDate(preview.visitDate)}
          </p>
          {preview.sections.map((s) => (
            <fieldset key={s.section}>
              <legend>
                <label>
                  <input
                    type="checkbox"
                    checked={!excluded.includes(s.section)}
                    onChange={(e) => setExcluded((x) => (e.target.checked ? x.filter((y) => y !== s.section) : [...x, s.section]))}
                  />{' '}
                  {s.title}
                </label>
              </legend>
              <ul>
                {s.lines.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </fieldset>
          ))}
          <button type="button" className="btn btn-primary" disabled={busy || !sections.length} onClick={send}>
            Invia al PC «{paired?.label}»
          </button>
        </section>
      )}

      {phone && STATE_TEXT[state] && (
        <p role="status" className="callout" data-testid="stato-invio">
          {STATE_TEXT[state]}
        </p>
      )}

      {live && (
        <p>
          <button type="button" className="btn btn-danger" onClick={revoke}>
            Revoca il collegamento
          </button>
        </p>
      )}
      {phone && !live && (
        <p>
          <button type="button" className="btn" onClick={restart}>
            Ricomincia
          </button>
        </p>
      )}
    </main>
  )
}
