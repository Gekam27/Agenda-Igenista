import { expires, code, wallTime, nextCode, lease } from './lease'
import { useEffectEvent, useEffect, useRef, useState } from 'react'
import { Icon } from '../oggi/Icon'
import './transfer.css'

type Step = 'qr' | 'match' | 'select' | 'sent' | 'copy' | 'locked' | 'end'
const failures = {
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
    <svg viewBox="-2 -2 25 25" className="xf-qr" role="img" aria-label="Facsimile QR senza contenuto">
      {Array.from({ length: 441 }, (_, i) => {
        const x = i % 21,
          y = Math.floor(i / 21)
        const finder = (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12)
        return !finder && Math.sin(i * seed) > 0 ? <rect key={i} x={x} y={y} width={1} height={1} /> : null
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

export function Transfer({ note, close, next }: { note: string; close: () => void; next: () => void }) {
  return <Session key={note} note={note} close={close} next={next} />
}

function Session({ note, close, next }: { note: string; close: () => void; next: () => void }) {
  const lines = note.split(/\r?\n/).filter((x) => x.trim())
  const [shift, mode] = useState(() => expires > Date.now())
  const [step, go] = useState<Step>(shift ? 'locked' : 'qr')
  const [now, tick] = useState(() => Date.now())
  const [limit, until] = useState(now + 60000)
  const [error, warn] = useState<Failure>()
  const [omit, skip] = useState<number[]>([])
  const [number, identify] = useState(code)
  const [end, message] = useState('')
  const viewport = useRef<HTMLDivElement>(null)
  const text = lines.filter((_, i) => !omit.includes(i)).join('\n')
  const delivered = step === 'sent' || step === 'copy'
  const remaining = Math.max(0, Math.ceil((limit - now) / 1000))
  function move(next: Step) {
    const t = wallTime()
    go(next)
    tick(t)
    until(t + 60000)
    warn(undefined)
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
  const advance = useEffectEvent(() => {
    const t = Date.now()
    tick(t)
    if (step === 'end') return
    if (shift && expires && t >= expires) done('Turno scaduto')
    else if (!error && (step === 'match' || step === 'qr') && t >= limit) fail('QR scaduto')
    else if (delivered && t >= limit) lock()
  })
  useEffect(() => {
    const timer = window.setInterval(() => advance(), 500)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    viewport.current?.scrollTo(0, 0)
    viewport.current?.focus({ preventScroll: true })
  }, [step, error])
  const qr = step === 'qr' || step === 'match'
  const bad = error && error !== 'Copia non disponibile'
  const ended = step === 'end'
  const label = bad
    ? error
    : {
        qr: 'Associa il computer',
        match: 'Verifica il codice',
        select: 'Controlla la nota',
        sent: 'Nota sul computer',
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
        const t = wallTime()
        if (shift && expires && t >= expires) return done('Turno scaduto')
        if (!error && qr && t >= limit) return fail('QR scaduto')
        if (delivered && t >= limit) return lock()
        fn()
      }}
    >
      {title}
      <Icon name="arrow" size={18} />
    </button>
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
          lease()
          close()
        }
      }}
    >
      <div className="xf-inner">
        <header>
          <button
            type="button"
            onClick={() => {
              lease()
              close()
            }}
          >
            <Icon name="left" size={17} />
            Torna alla nota
          </button>
          <small>Simulazione · Nessun invio</small>
        </header>
        <h1 aria-live="polite">{label}</h1>
        <div className="xf-panels">
          <section>
            <h2>Telefono</h2>
            {bad ? (
              <>
                <p role="alert">{failures[error]}</p>
                {action('Nuovo codice', reset)}
              </>
            ) : ended ? (
              <>
                <p>Il PC non mostra più la nota.</p>
                {action('Nuova sessione', reset)}
              </>
            ) : (
              <>
                {step === 'qr' && (
                  <>
                    <div className="xf-modes">
                      {['Rapido', 'Turno'].map((m, i) => (
                        <button type="button" key={m} aria-pressed={shift === !!i} onClick={() => mode(!!i)}>
                          {m}
                        </button>
                      ))}
                    </div>
                    <p>
                      {shift
                        ? 'Associa il PC per 8 ore. Conferma ogni invio dal telefono.'
                        : 'Una sola nota. La sessione termina 60 secondi dopo l’invio.'}
                    </p>
                    <p>Apri la pagina di ricezione sul PC dello studio e inquadra il codice.</p>
                    {action('Simula scansione', () => go('match'))}
                  </>
                )}
                {step === 'match' && (
                  <>
                    <p>Verifica che nome e codice corrispondano al computer davanti a te.</p>
                    <strong>
                      {station} · {number}
                    </strong>
                    {action('Conferma postazione', () => {
                      lease(shift)
                      move('select')
                    })}
                    <button type="button" onClick={() => fail('Postazione errata')}>
                      Non corrisponde
                    </button>
                  </>
                )}
                {step === 'select' && (
                  <>
                    <p>
                      Solo le righe selezionate saranno visibili su{' '}
                      <b>
                        {station} · {number}
                      </b>
                      .
                    </p>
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
                    {omit.length > 0 && (
                      <small>Controlla che la selezione conservi negazioni, unità e contesto.</small>
                    )}
                    {action('Invia nota', () => move('sent'), !text.trim())}
                  </>
                )}
                {delivered && (
                  <>
                    <strong>
                      {station} · {number}
                    </strong>
                    <p>
                      {shift ? 'Blocco automatico' : 'Chiusura automatica'} tra {remaining} s.
                    </p>
                    <p>Verifica la cartella aperta nel gestionale prima di incollare.</p>
                    <button type="button" onClick={() => done('Accesso revocato')}>
                      Revoca accesso
                    </button>
                    {shift && (
                      <button
                        type="button"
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
                      {station} · {number}
                    </strong>
                    <p>Verifica la postazione prima di preparare una nuova nota.</p>
                    {action('Sblocca dal telefono', () => move('select'))}
                  </>
                )}
                {shift && !qr && (
                  <>
                    <small>
                      Scadenza turno ·{' '}
                      {new Date(expires).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}
                    </small>
                    <button type="button" onClick={() => done('Turno concluso')}>
                      Fine turno
                    </button>
                  </>
                )}
              </>
            )}
          </section>
          <section className="xf-pc">
            <h2>Computer dello studio</h2>
            {bad || ended ? (
              <p>Sessione chiusa</p>
            ) : (
              <>
                {qr && (
                  <>
                    <Qr seed={number} />
                    <strong>
                      {station} · {number}
                    </strong>
                    <p>Codice dimostrativo · {remaining} s</p>
                  </>
                )}
                {step === 'select' && (
                  <>
                    <strong>
                      {station} · {number}
                    </strong>
                    <p>In attesa della nota</p>
                  </>
                )}
                {step === 'locked' && (
                  <>
                    <strong>
                      {station} · {number}
                    </strong>
                    <p>Schermo bloccato</p>
                  </>
                )}
                {delivered && (
                  <>
                    <div className="xf-note">{text}</div>
                    {error ? (
                      <p role="alert">{failures[error]}</p>
                    ) : step === 'copy' ? (
                      <p role="status">Copia simulata. Nessun accesso agli appunti.</p>
                    ) : (
                      action('Simula copia', () => go('copy'))
                    )}
                    <button type="button" onClick={lock}>
                      {shift ? 'Blocca ora' : 'Termina'}
                    </button>
                  </>
                )}
              </>
            )}
          </section>
        </div>
        <footer>
          <p>
            La cronologia degli appunti del sistema può conservare il testo copiato anche dopo la chiusura. Il
            browser non può garantirne la cancellazione.
          </p>
          {!ended && (
            <select aria-label="Simula errore" value="" onChange={(e) => fail(e.target.value as Failure)}>
              <option disabled value="">
                Simula errore
              </option>
              {Object.keys(failures).map((f) => (
                <option
                  key={f}
                  disabled={(f === 'Copia non disponibile' && !delivered) || (f === 'QR scaduto' && !qr)}
                >
                  {f}
                </option>
              ))}
            </select>
          )}
        </footer>
      </div>
    </div>
  )
}
