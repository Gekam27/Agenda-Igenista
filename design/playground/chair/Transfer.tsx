import { expires, code, wallTime, nextCode, lease } from './lease'
import { useEffectEvent, useEffect, useRef, useState } from 'react'
import type { Context } from './context'
import { Portrait } from './Portrait'
import { Icon } from '../oggi/Icon'
import './transfer.css'

type Step = 'qr' | 'match' | 'select' | 'hidden' | 'sent' | 'copy' | 'locked' | 'end'
const failures = {
  'QR non valido': 'Inquadra un codice generato dalla pagina di ricezione.',
  'Sessione scaduta': 'Genera un nuovo codice e verifica la postazione.',
  'Accesso richiesto': 'Serve accesso cloud con secondo fattore sul telefono. Nessun accesso sul PC.',
  'Cloud non configurato': 'Il trasferimento richiede un account cloud configurato.',
  'Bozza non valida': 'Riapri la nota sul telefono e verifica le sezioni.',
  'QR scaduto': 'Genera un nuovo codice sul computer e ripeti la scansione.',
  'Connessione interrotta': 'Ricezione non verificabile. Controlla il PC prima di riprovare.',
  'Trasferimento fallito': 'Nessun nuovo invio automatico. Controlla il PC prima di riprovare.',
  'Postazione errata': 'Controlla il nome e il codice sulla postazione corretta.',
  'Sessione interrotta': 'Per continuare, associa di nuovo la postazione.',
  'Copia non disponibile': 'Controlla le autorizzazioni della postazione. Puoi terminare senza copiare.',
}
type Failure = keyof typeof failures
const station = 'Riunito 02'
function Qr({ seed }: { seed: number }) {
  return (
    <svg
      shapeRendering="crispEdges"
      viewBox="-2 -2 25 25"
      className="xf-qr"
      role="img"
      aria-label="Facsimile QR senza contenuto"
    >
      {Array.from({ length: 441 }, (_, i) => {
        const x = i % 21,
          y = Math.floor(i / 21)
        const finder = (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12)
        return !finder && Math.sin(i * i * 13.7 + seed * 3.13) > 0 ? (
          <rect key={i} x={x} y={y} width={1} height={1} />
        ) : null
      })}
      {[0, 14, 294].map((i) => (
        <g key={i} transform={'translate(' + (i % 21) + ' ' + Math.floor(i / 21) + ')'}>
          <rect width={7} height={7} />
          <rect x={1} y={1} width={5} height={5} fill="white" />
          <rect x={2} y={2} width={3} height={3} />
        </g>
      ))}
    </svg>
  )
}

type Props = { patient: Context; note: string; close: () => void; next: () => void }
export function Transfer(props: Props) {
  return (
    <Session key={JSON.stringify([props.patient.id, props.patient.appointment, props.note])} {...props} />
  )
}
function Session({ patient, note, close, next }: Props) {
  const lines = note.trim().split(/\n(?=[^\s\n][^\n]{0,40}(?: — |:\s|:\n))/)
  const [shift, mode] = useState(() => expires > Date.now())
  const [pc, device] = useState(false)
  const [step, go] = useState<Step>(shift ? 'locked' : 'qr')
  const [now, tick] = useState(wallTime)
  const [limit, until] = useState(now + 120000)
  const [error, warn] = useState<Failure>()
  const [omit, skip] = useState<number[]>([])
  const [number, identify] = useState(() => (shift ? code : nextCode()))
  const [end, message] = useState('')
  const [copied, mark] = useState('')
  const viewport = useRef<HTMLDivElement>(null)
  const text = omit.length ? lines.filter((_, i) => !omit.includes(i)).join('\n') : note
  const revealed = step === 'sent' || step === 'copy'
  const delivered = step === 'hidden' || revealed
  const remaining = Math.max(0, Math.ceil((limit - now) / 1000))
  const countdown = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0')
  const qr = step === 'qr' || step === 'match'
  const bad = error && error !== 'Copia non disponibile'
  const ended = step === 'end'
  const formatted = String(number).slice(0, 3) + ' ' + String(number).slice(3)
  const stamp = (t: number) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
  function move(target: Step) {
    const t = wallTime()
    go(target)
    tick(t)
    until(t + (target === 'qr' ? 120000 : target === 'select' ? 600000 : 300000))
    warn(undefined)
    mark('')
  }
  function done(reason: string) {
    lease()
    message(reason)
    move('end')
  }
  function fail(f: Failure) {
    if (f !== 'Copia non disponibile') {
      lease()
      move('qr')
    }
    warn(f)
  }
  function reset() {
    lease()
    identify(nextCode())
    skip([])
    move('qr')
  }
  function lock() {
    if (shift) {
      skip([])
      move('locked')
    } else done('Sessione terminata')
  }
  function stale() {
    const t = wallTime()
    if (ended || bad) return false
    if (shift && expires && t >= expires) {
      done('Turno scaduto')
      return true
    }
    if (t < limit) return false
    if (qr) {
      fail('QR scaduto')
      return true
    }
    if (delivered || (step === 'select' && shift)) {
      lock()
      return true
    }
    if (step === 'select') {
      fail('Sessione scaduta')
      return true
    }
    return false
  }
  const advance = useEffectEvent(() => {
    tick(wallTime())
    stale()
  })
  useEffect(() => {
    const timer = window.setInterval(() => advance(), 500)
    const check = () => advance()
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  useEffect(() => {
    viewport.current?.scrollTo(0, 0)
    viewport.current?.focus({ preventScroll: true })
  }, [step, error, pc])
  const label = bad
    ? error
    : {
        qr: 'Associa il computer',
        match: 'Verifica il codice',
        select: 'Controlla la nota',
        hidden: 'Nota in attesa',
        sent: 'Nota aperta sul PC',
        copy: 'Copia simulata',
        locked: 'Postazione bloccata',
        end,
      }[step]
  const action = (title: string, fn: () => void, disabled = false) => (
    <button
      type="button"
      className="xf-action"
      disabled={disabled}
      onClick={() => {
        if (!stale()) fn()
      }}
    >
      {title}
      <Icon name="arrow" size={18} />
    </button>
  )
  const pair = (
    <div className="xf-code">
      <small>
        {station} · scade alle {stamp(limit)}
      </small>
      <b>{formatted}</b>
    </div>
  )
  const clipboard = (
    <small>
      La cronologia degli appunti e il gestionale possono conservare copie anche dopo la chiusura.
    </small>
  )
  const copy = (which: string) => {
    if (!stale()) {
      mark(which)
      go('copy')
    }
  }
  return (
    <div
      className="xf"
      ref={viewport}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          lease()
          close()
        }
      }}
    >
      <div className="xf-switch">
        <small>Simulazione</small>
        <nav aria-label="Dispositivo simulato">
          {['Telefono', 'Computer'].map((d, i) => (
            <button key={d} aria-pressed={pc === !!i} onClick={() => device(!!i)}>
              {d}
            </button>
          ))}
        </nav>
      </div>
      {!pc ? (
        <section className="xf-phone">
          <header>
            <button
              onClick={() => {
                lease()
                close()
              }}
            >
              <Icon name="left" size={16} />
              Torna alla nota
            </button>
            <div className="xf-identity">
              <Portrait patient={patient} />
              <div>
                <strong>{patient.name}</strong>
                <small>
                  {patient.birth || 'Nascita mancante'} · {patient.studio}
                </small>
              </div>
            </div>
          </header>
          <h1 aria-live="polite">{label}</h1>
          {bad ? (
            <>
              <p role="alert">{failures[error]}</p>
              {action('Nuovo codice', reset)}
            </>
          ) : ended ? (
            <>
              <p>La sessione non è più attiva.</p>
              {action('Nuova sessione', reset)}
            </>
          ) : (
            <>
              {step === 'qr' && (
                <>
                  <div className="xf-modes">
                    {['Rapido', 'Turno'].map((m, i) => (
                      <button key={m} aria-pressed={shift === !!i} onClick={() => mode(!!i)}>
                        {m}
                      </button>
                    ))}
                  </div>
                  <p>
                    {shift
                      ? 'Associa il PC per 8 ore. Conferma ogni invio dal telefono.'
                      : 'Invia una sola nota. La sessione si chiude dopo 5 minuti.'}
                  </p>
                  <p>Apri la pagina di ricezione sul PC dello studio e inquadra il codice QR.</p>
                  {action('Simula scansione', () => go('match'))}
                </>
              )}
              {step === 'match' && (
                <>
                  <p>Confronta il nome della postazione e le sei cifre con lo schermo dello studio.</p>
                  {pair}
                  <small>Valido ancora {countdown}. Nessun dato clinico inviato.</small>
                  {action('Conferma postazione', () => {
                    lease(shift, patient.studio)
                    move('select')
                  })}
                  <button onClick={() => fail('Postazione errata')}>Non corrisponde</button>
                </>
              )}
              {step === 'select' && (
                <>
                  <p>
                    {station} · <b>{formatted}</b> · fino alle {stamp(limit)}
                  </p>
                  <small>
                    Solo le sezioni selezionate. Controlla che il testo sia privo di identificativi superflui.
                  </small>
                  <div className="xf-lines">
                    {lines.map((l, i) => (
                      <label key={i}>
                        <input
                          type="checkbox"
                          checked={!omit.includes(i)}
                          onChange={(e) =>
                            skip(e.target.checked ? omit.filter((x) => x !== i) : [...omit, i])
                          }
                        />
                        {l}
                      </label>
                    ))}
                  </div>
                  {!!omit.length && <p>Controlla negazioni, unità e contesto prima di inviare.</p>}
                  <div className="xf-send">{action('Invia nota', () => move('hidden'), !text.trim())}</div>
                </>
              )}
              {delivered && (
                <>
                  <strong>
                    {station} · {formatted}
                  </strong>
                  <p>
                    {step === 'hidden'
                      ? 'Sul computer scegli «Mostra nota». Il testo resta nascosto fino a quel momento.'
                      : 'Verifica la cartella aperta nel gestionale prima di incollare.'}
                  </p>
                  <p>
                    {shift ? 'Blocco' : 'Chiusura'} tra {countdown}.
                  </p>
                  <button onClick={() => done('Accesso revocato')}>Revoca accesso</button>
                  {shift && (
                    <button
                      onClick={() => {
                        lock()
                        next()
                      }}
                    >
                      Cambia paziente
                    </button>
                  )}
                </>
              )}
              {step === 'locked' && (
                <>
                  <strong>
                    {station} · {formatted}
                  </strong>
                  <p>Verifica la destinazione prima di preparare una nuova nota.</p>
                  {action('Sblocca dal telefono', () => move('select'))}
                </>
              )}
              {shift && !qr && (
                <>
                  <small>Fine turno · {stamp(expires)}</small>
                  <button onClick={() => done('Turno concluso')}>Fine turno</button>
                </>
              )}
            </>
          )}
          <footer>{clipboard}</footer>
        </section>
      ) : (
        <section className="xf-pc" spellCheck={false}>
          <header>
            <strong>Agenda Igienista</strong>
            <small>Ricezione · {station}</small>
          </header>
          {bad || ended ? (
            <div className="xf-center">
              <h1>Sessione chiusa</h1>
              <p>Avvia una nuova associazione dal telefono.</p>
            </div>
          ) : qr ? (
            <div className="xf-pair">
              <div>
                <small>Postazione dello studio</small>
                <h1>{step === 'qr' ? 'Collega il telefono' : 'Verifica sul telefono'}</h1>
                {step === 'qr' ? (
                  <p>Inquadra il codice QR dall’app per ricevere una nota su questo computer.</p>
                ) : (
                  <>
                    <p>Conferma solo se le cifre corrispondono su entrambi i dispositivi.</p>
                    {pair}
                  </>
                )}
                <small>
                  Usa una finestra privata su un computer condiviso. Nessun accesso all’account personale.
                </small>
              </div>
              <div className="xf-scan">
                <Qr seed={number} />
                <small>QR simulato · {countdown}</small>
              </div>
            </div>
          ) : (
            <div className={revealed ? 'xf-document' : 'xf-center'}>
              {step === 'select' && (
                <>
                  <small>
                    {station} · {formatted}
                  </small>
                  <h1>In attesa della nota</h1>
                  <p>Conferma il contenuto sul telefono.</p>
                </>
              )}
              {step === 'locked' && (
                <>
                  <h1>Schermo bloccato</h1>
                  <p>Sblocca la postazione dal telefono.</p>
                </>
              )}
              {delivered && (
                <>
                  <small>Disponibile per {countdown}</small>
                  <h1>{revealed ? 'Nota clinica' : 'Nota ricevuta'}</h1>
                  {!revealed ? (
                    <>
                      <p>Verifica di essere sulla cartella corretta e che lo schermo sia riservato.</p>
                      {action('Mostra nota', () => go('sent'))}
                    </>
                  ) : (
                    <>
                      <div className="xf-note" spellCheck={false}>
                        {text
                          .split(/(^[^\n—]{1,40} — )/gm)
                          .map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}
                      </div>
                      {error ? (
                        <p role="alert">{failures[error]}</p>
                      ) : (
                        <>
                          {action('Simula copia', () => copy('Nota'))}
                          {lines.length > 1 && (
                            <details>
                              <summary>Copia una sezione</summary>
                              {lines.map(
                                (l, i) =>
                                  !omit.includes(i) && (
                                    <button key={i} onClick={() => copy('Sezione ' + (i + 1))}>
                                      Copia questa sezione · {i + 1} · {l.slice(0, 42)}
                                    </button>
                                  ),
                              )}
                            </details>
                          )}
                          {copied && (
                            <p role="status">{copied} · copia simulata. Nessun accesso agli appunti.</p>
                          )}
                        </>
                      )}
                    </>
                  )}
                  <button onClick={lock}>{shift ? 'Blocca ora' : 'Termina'}</button>
                </>
              )}
            </div>
          )}
          <footer>{clipboard}</footer>
        </section>
      )}
      {!ended && (
        <div className="xf-options">
          <select aria-label="Simula errore" value="" onChange={(e) => fail(e.target.value as Failure)}>
            <option disabled value="">
              Simula errore
            </option>
            {Object.keys(failures).map((f) => (
              <option
                key={f}
                disabled={(f === 'Copia non disponibile' && !revealed) || (f === 'QR scaduto' && !qr)}
              >
                {f}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  )
}
