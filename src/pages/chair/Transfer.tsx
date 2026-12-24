/**
 * "Trasferisci al PC" dalla documentazione della nota approvata (In poltrona, Fase 4, modalità A).
 *
 * Disegno: lato telefono del laboratorio di Codex (`design/playground/chair/Transfer.tsx`, `codex/oggi-concepts`),
 * senza la simulazione del PC né la modalità Turno. Logica: `PhoneTransfer` (src/transfer/phone.ts), che costruisce
 * il contenuto SOLO dalla nota approvata (`Visit.approvedNote`): gli appunti personali non possono partire. Lo stato
 * dell'approvazione arriva da fuori (`status`), così una nota "da riapprovare" non parte (QA4 D4).
 */
import { useEffect, useRef, useState } from 'react'
import { store } from '../../data'
import type { ClinicalSection, Visit } from '../../data/types'
import { formatDate } from '../../domain/dates'
import { fullName } from '../../domain/patients'
import { PhoneTransfer, type LoadedVisit } from '../../transfer/phone'
import type { TransferRemote } from '../../transfer/remote'
import { phoneTransferRemote } from '../../transfer/supabaseRemote'
import { asTransferError, TransferError, type PhoneState, type TransferErrorCode, type TransferPayload } from '../../transfer/types'
import { Icon } from '../../ui/Icon'
import { QrScanner } from '../../ui/QrScanner'
import './transfer.css'

/** Messaggi del laboratorio per gli errori, con i codici stabili del trasferimento. */
const FAILURES: Partial<Record<TransferErrorCode, [string, string]>> = {
  'qr-non-valido': ['QR non valido', 'Inquadra un codice generato dalla pagina di ricezione.'],
  'qr-scaduto': ['QR scaduto', 'Genera un nuovo codice sul computer e ripeti la scansione.'],
  'sessione-scaduta': ['Sessione scaduta', 'Genera un nuovo codice e verifica la postazione.'],
  'sessione-revocata': ['Sessione interrotta', 'Per continuare, associa di nuovo la postazione.'],
  'rete-assente': ['Connessione interrotta', 'Ricezione non verificabile. Controlla il PC prima di riprovare.'],
  'non-autenticato': ['Accesso richiesto', 'Serve accesso cloud con secondo fattore sul telefono. Nessun accesso sul PC.'],
  'cloud-non-configurato': ['Cloud non configurato', 'Il trasferimento richiede un account cloud configurato.'],
  'nota-non-approvata': ['Bozza non valida', 'Riapri la nota sul telefono e verifica le sezioni.'],
  'nota-cambiata': ['Nota da riapprovare', 'La nota è cambiata dopo l’approvazione. Approvala di nuovo prima di inviarla.'],
  'codice-non-confermato': ['Postazione errata', 'Controlla il nome e il codice sulla postazione corretta.'],
  'gia-inviata': ['Nota già inviata', 'Nessun nuovo invio automatico. Controlla il PC prima di riprovare.'],
  'troppe-postazioni': ['Troppe postazioni', 'Chiudi un collegamento aperto o riprova più tardi.'],
  'troppo-grande': ['Nota troppo lunga', 'Togli una sezione e riprova.'],
  'servizio-non-attivo': ['Trasferimento non ancora attivo', 'Il server di questo account non ha ancora il trasferimento al PC. Nessun dato è stato inviato.'],
}
const failure = (e: TransferError): [string, string] => FAILURES[e.code] ?? ['Trasferimento fallito', 'Nessun nuovo invio automatico. Controlla il PC prima di riprovare.']

type Step = 'qr' | 'match' | 'select' | 'delivered' | 'end'

const stamp = (t: number) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`

export function Transfer({ visit, status, close, remote: injected }: {
  visit: Visit
  /** Stato dell'approvazione della visita (ChairComposer.approvalStatus). */
  status: () => Promise<NonNullable<LoadedVisit['status']>>
  close: () => void
  remote?: TransferRemote
}) {
  const [remote, setRemote] = useState<TransferRemote | null>(injected ?? null)
  const [setupError, setSetupError] = useState<TransferError>()
  const [patient, setPatient] = useState<{ name: string; birth: string }>()
  const [step, setStep] = useState<Step>('qr')
  const [state, setState] = useState<PhoneState>('pronto')
  const [error, setError] = useState<TransferError>()
  const [scan, setScan] = useState(false)
  const [pasted, setPasted] = useState('')
  const [paired, setPaired] = useState<{ code: string; label: string; expiresAt: number }>()
  const [preview, setPreview] = useState<TransferPayload>()
  const [omit, setOmit] = useState<ClinicalSection[]>([])
  const [busy, setBusy] = useState(false)
  const [end, setEnd] = useState('')
  const [phone, setPhone] = useState<PhoneTransfer | null>(null)
  const live = useRef<PhoneTransfer | null>(null)
  // Abbinamento con risposta persa (rete-assente): si riprova con lo STESSO oggetto, che riusa chiavi e sessione
  // (la sessione può essere già stata creata sul server). Un oggetto nuovo fallirebbe sempre con lo stesso QR.
  const [retry, setRetry] = useState<{ phone: PhoneTransfer; text: string } | null>(null)
  useEffect(() => {
    live.current = phone ?? retry?.phone ?? null
  })
  const viewport = useRef<HTMLDivElement>(null)
  const statusRef = useRef(status)
  useEffect(() => {
    statusRef.current = status
  })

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

  useEffect(() => {
    let alive = true
    void store.patients.get(visit.patientId).then((p) => {
      if (alive && p) setPatient({ name: fullName(p), birth: p.birthDate ? formatDate(p.birthDate) : 'Nascita mancante' })
    })
    return () => {
      alive = false
    }
  }, [visit.patientId])

  // Uscendo si chiude il collegamento: una nota non ritirata non resta sul server.
  useEffect(
    () => () => {
      const p = live.current
      live.current = null
      if (p && !['ritirata', 'revocata', 'scaduta', 'pronto'].includes(p.state)) void p.revoke().catch(() => {})
      p?.dispose()
    },
    [],
  )

  // Stato dal server mentre si aspetta il PC: ritirata, scaduta, revocata.
  useEffect(() => {
    if (!['abbinato', 'confermato', 'inviata'].includes(state)) return
    const id = window.setInterval(() => void phone?.refresh(), 3000)
    return () => window.clearInterval(id)
  }, [state, phone])

  useEffect(() => {
    viewport.current?.scrollTo?.(0, 0)
    viewport.current?.focus({ preventScroll: true })
  }, [step, error])

  const fail = (e: unknown) => setError(asTransferError(e))

  const reset = () => {
    const p = phone
    setPhone(null)
    if (p && !['ritirata', 'revocata', 'scaduta', 'pronto'].includes(p.state)) void p.revoke().catch(() => {})
    p?.dispose()
    setPaired(undefined)
    setPreview(undefined)
    setOmit([])
    // dopo una risposta persa si ripropone lo stesso invito: "Usa l'invito" riprova con la stessa sessione
    setPasted(retry?.text ?? '')
    setScan(false)
    setError(undefined)
    setEnd('')
    setState('pronto')
    setStep('qr')
  }

  const pairWith = async (text: string) => {
    setScan(false)
    setError(undefined)
    if (!remote) return setError(setupError ?? new TransferError('cloud-non-configurato'))
    const again = retry && retry.text === text ? retry.phone : null
    if (retry && !again) retry.phone.dispose()
    setRetry(null)
    const p =
      again ??
      new PhoneTransfer({
        remote,
        now: Date.now,
        newId: () => crypto.randomUUID(),
        loadVisit: async (id) => {
          const v = await store.visits.get(id)
          const pt = v && (await store.patients.get(v.patientId))
          if (!v || !pt) throw new TransferError('nota-non-approvata', 'Visita non trovata.')
          return { visit: v, patient: pt, status: await statusRef.current() }
        },
      })
    // Solo lo stato: gli errori arrivano dalle azioni. Un errore di rete durante l'attesa del ritiro non interrompe
    // il collegamento (si riprova al giro successivo).
    if (!again) p.subscribe((s) => setState(s))
    let invite
    try {
      invite = p.parseQr(text)
    } catch (e) {
      p.dispose()
      return fail(e)
    }
    setBusy(true)
    try {
      setPhone(p)
      setPaired(await p.pair(invite))
      setStep('match')
    } catch (e) {
      setPhone(null)
      const err = asTransferError(e)
      if (err.code === 'rete-assente') setRetry({ phone: p, text })
      else p.dispose()
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const confirm = async () => {
    const p = phone
    if (!p || !paired) return
    setBusy(true)
    try {
      p.confirmStation(paired.code)
      setPreview(await p.preview(visit.id))
      setStep('select')
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const wrongStation = () => {
    reset()
    setError(new TransferError('codice-non-confermato'))
  }

  const sections = preview ? preview.sections.filter((s) => !omit.includes(s.section)).map((s) => s.section) : []

  const send = async () => {
    const p = phone
    if (!p) return
    setBusy(true)
    try {
      await p.send(visit.id, sections)
      setStep('delivered')
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const revoke = async () => {
    const p = phone
    if (!p) return
    try {
      await p.revoke()
      setEnd('Accesso revocato')
      setStep('end')
    } catch (e) {
      fail(e)
    }
  }

  // Scaduta o revocata (dal server o da qui) dopo l'abbinamento: la sessione è finita.
  const over = step !== 'qr' && (state === 'scaduta' || state === 'revocata')
  const view: Step = over ? 'end' : step
  const endLabel = state === 'scaduta' ? 'Sessione scaduta' : state === 'revocata' ? 'Accesso revocato' : end
  const bad = error ?? (step === 'qr' ? setupError : undefined)
  const label = bad
    ? failure(bad)[0]
    : { qr: 'Associa il computer', match: 'Verifica il codice', select: 'Controlla la nota', delivered: state === 'ritirata' ? 'Ritirata dal PC' : 'Nota in attesa', end: endLabel }[view]

  const action = (title: string, fn: () => void, disabled = false) => (
    <button type="button" className="xf-action" disabled={disabled || busy} onClick={fn}>
      {title}
      <Icon name="next" size={18} />
    </button>
  )
  const pair = paired && (
    <div className="xf-code">
      <small>
        {paired.label || 'Postazione senza nome'} · scade alle {stamp(paired.expiresAt)}
      </small>
      <b data-testid="xf-codice">{spaced(paired.code)}</b>
    </div>
  )

  return (
    <div
      className="xf"
      ref={viewport}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      }}
    >
      <section className="xf-phone" aria-label="Trasferisci al PC">
        <header>
          <button type="button" onClick={close}>
            <Icon name="back" size={16} />
            Torna alla nota
          </button>
          <div className="xf-identity">
            <div>
              <strong>{patient?.name ?? '…'}</strong>
              <small>{patient?.birth ?? ''}</small>
            </div>
          </div>
        </header>
        <h1 aria-live="polite">{label}</h1>
        {bad ? (
          <>
            <p role="alert">{failure(bad)[1]}</p>
            {action('Nuovo codice', reset)}
          </>
        ) : view === 'end' ? (
          <>
            <p>La sessione non è più attiva.</p>
            {action('Nuova sessione', reset)}
          </>
        ) : (
          <>
            {view === 'qr' && (
              <>
                <p>Invia una sola nota. La sessione si chiude da sola dopo pochi minuti.</p>
                <p>Apri la pagina di ricezione sul PC dello studio e inquadra il codice QR.</p>
                {scan ? (
                  <QrScanner onText={(t) => void pairWith(t)} onError={(m) => { setScan(false); setError(new TransferError('qr-non-valido', m)) }} />
                ) : (
                  action('Inquadra il QR del PC', () => setScan(true), !remote)
                )}
                <details>
                  <summary>Non riesci a inquadrare?</summary>
                  <label>
                    <small>Incolla l’invito mostrato dal PC</small>
                    <input value={pasted} onChange={(e) => setPasted(e.target.value)} autoComplete="off" spellCheck={false} />
                  </label>
                  <button type="button" disabled={!pasted.trim() || busy || !remote} onClick={() => void pairWith(pasted.trim())}>
                    Usa l’invito
                  </button>
                </details>
              </>
            )}
            {view === 'match' && (
              <>
                <p>Confronta il nome della postazione e le sei cifre con lo schermo dello studio.</p>
                {pair}
                <small>Nessun dato clinico inviato finché non confermi.</small>
                {action('Conferma postazione', () => void confirm())}
                <button type="button" onClick={wrongStation}>Non corrisponde</button>
              </>
            )}
            {view === 'select' && preview && paired && (
              <>
                <p>
                  {paired.label || 'Postazione'} · <b>{spaced(paired.code)}</b> · fino alle {stamp(paired.expiresAt)}
                </p>
                <small>
                  Solo la nota approvata, a sezioni intere. Paziente {preview.patient.initials}
                  {preview.patient.birthDate ? ` · ${formatDate(preview.patient.birthDate)}` : ''} · visita del {formatDate(preview.visitDate)}.
                </small>
                <div className="xf-lines">
                  {preview.sections.map((s) => (
                    <label key={s.section}>
                      <input
                        type="checkbox"
                        checked={!omit.includes(s.section)}
                        onChange={(e) => setOmit(e.target.checked ? omit.filter((x) => x !== s.section) : [...omit, s.section])}
                      />
                      <span>
                        <b>{s.title}</b>
                        {s.lines.map((l, i) => (
                          <span key={i}>
                            <br />
                            {l}
                          </span>
                        ))}
                      </span>
                    </label>
                  ))}
                </div>
                {omit.length > 0 && <p>Controlla negazioni, unità e contesto prima di inviare.</p>}
                <div className="xf-send">{action('Invia nota', () => void send(), !sections.length)}</div>
              </>
            )}
            {view === 'delivered' && paired && (
              <>
                <strong>
                  {paired.label || 'Postazione'} · {spaced(paired.code)}
                </strong>
                <p data-testid="xf-stato">
                  {state === 'ritirata'
                    ? 'Il PC ha ritirato la nota. Verifica la cartella aperta nel gestionale prima di incollare.'
                    : 'Sul computer scegli «Mostra nota». Il testo resta nascosto fino a quel momento.'}
                </p>
                {state !== 'ritirata' && <button type="button" onClick={() => void revoke()}>Revoca accesso</button>}
              </>
            )}
          </>
        )}
        <footer>
          <small>La cronologia degli appunti e il gestionale possono conservare copie anche dopo la chiusura.</small>
        </footer>
      </section>
    </div>
  )
}
