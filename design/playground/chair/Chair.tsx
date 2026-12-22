import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { palette } from '../specimens'
import { Icon } from '../oggi/Icon'
import { contexts, type Context } from './context'
import { entry, examples, atTime, groups, sample, busy, problems, type Entry, type Group } from './journal'
import { activeShift, revokeShift } from './lease'
import { Portrait } from './Portrait'
import { Review, type ReviewDraft } from './Review'
import { Sample } from '../patients/Files'
import { practices, treatments } from '../patients/data'
import './chair.css'
import './ergonomics.css'
const drafts = new Map<
  string,
  { context: Context; rows: Entry[]; elapsed: number; step: number; draft?: ReviewDraft }
>()
const keyOf = (p: Context) =>
  JSON.stringify([p.id, p.visitId, p.appointment, p.birth, p.date, p.time, p.studio])
let method: 'manual' | 'ai' | '' = ''
let nextWalkIn = 0
const params = new URLSearchParams(location.search)
let phrases = [
  'Pausa richiesta dal paziente.',
  'Foto di controllo acquisite.',
  'Preferisce appuntamenti al mattino.',
]
function Sheet({ children, title, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="sc-sheet"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="sc-line">
        <h2>{title}</h2>
        <button aria-label="Chiudi" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  )
}
function mic(active: boolean) {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {active ? (
        <rect x="5" y="5" width="14" height="14" fill="currentColor" rx="2" />
      ) : (
        <>
          <rect x="9" y="2" width="6" height="13" rx="3" />
          <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-3 0h6" />
        </>
      )}
    </svg>
  )
}
export function Chair({
  p,
  quit,
  change,
  seed,
}: {
  seed: boolean
  p: Context
  quit: () => void
  change: (p: Context) => void
}) {
  const key = keyOf(p)
  const saved = drafts.get(key)
  const [draft, setDraft] = useState<ReviewDraft | undefined>(saved?.draft)
  const [hold, enableHold] = useState(false)
  const [hint, hintHold] = useState('')
  const press = useRef<{ id: number; timer: number; started: boolean } | undefined>(undefined)
  const [dark, toggle] = useState(p.theme ? p.theme === 'dark' : params.get('theme') === 'dark')
  const [rows, set] = useState<Entry[]>(
    () =>
      saved?.rows ??
      (seed && (params.has('intensa') || params.has('esempio')) && p.id === 'p0' && p.appointment === 'next'
        ? (params.has('intensa') ? busy : sample)(p.time).reverse()
        : []),
  )
  const [step, advance] = useState(saved?.step ?? (rows.length ? 5 : 0))
  const [elapsed, tick] = useState(saved?.elapsed ?? (rows.length === 25 ? 2700 : rows.length ? 600 : 0))
  const [timer, time] = useState(false)
  const [remember, rememberMethod] = useState(false)
  const [preferred, prefer] = useState(method)
  const [menu, open] = useState(
    p.id === 'unknown'
      ? 'Cambia paziente'
      : saved
        ? 'Riprendi bozza'
        : p.studio === 'Studio da verificare'
          ? 'Senza appuntamento'
          : '',
  )
  const [voice, record] = useState<'off' | 'on' | 'pause'>('off')
  const [words, count] = useState(1)
  const [scenario, scenarioSet] = useState('Sequenza')
  const [edit, pick] = useState<Entry>()
  const [mode, review] = useState<'manual' | 'ai'>()
  const [dirty, mark] = useState(false)
  const [paused, pause] = useState(false)
  const [writing, write] = useState('')
  const [tag, assign] = useState<Group>('Osservazioni')
  const [fdi, tooth] = useState('36')
  const [lost, restore] = useState<Entry>()
  const [offline, disconnect] = useState(false)
  const [finished, done] = useState(false)
  const feed = useRef<HTMLDivElement>(null)
  const index = scenario === 'FDI incerto' ? 5 : scenario === 'Valore diverso' ? 6 : step % 5
  const [sentence, kind, flag] = examples[index]
  const active = voice !== 'off'
  const partial = sentence.split(' ').slice(0, words).join(' ')
  const clock = atTime(p.time, elapsed)
  const context = (
    <>
      <h3>Ultima visita</h3>
      <p>{p.previous || 'Nessuna visita registrata'}</p>
      <dl>
        <div>
          <dt>Placca</dt>
          <dd>{p.plaque == null ? '—' : p.plaque + '%'}</dd>
        </div>
        <div>
          <dt>Sanguinamento</dt>
          <dd>{p.bleeding == null ? '—' : p.bleeding + '%'}</dd>
        </div>
      </dl>
      <small>Ultimi valori disponibili</small>
      <h3>Per oggi</h3>
      <p>{p.memo || 'Nessuna indicazione precedente'}</p>
    </>
  )
  const tokens = Object.fromEntries(
    Object.entries(palette).map(([k, v]) => ['--' + k, v[dark ? 1 : 0]]),
  ) as CSSProperties
  function commit(next: Entry[]) {
    set(next)
    mark(true)
    restore(undefined)
    open('')
    write('')
    pick(undefined)
    if (menu !== 'Ultimo appunto') requestAnimationFrame(() => feed.current?.scrollTo(0, 0))
  }
  function add(text: string, group: Group, source = 'Testo', issue?: string) {
    if (text.trim()) commit([entry(text.trim(), group, source, clock, issue), ...rows])
  }
  function compose(r?: Entry, g: Group = 'Osservazioni', text = '') {
    pick(r)
    write(r?.text ?? text)
    assign(r?.group ?? g)
    open(r ? 'Correggi appunto' : 'Scrivi appunto')
  }
  function cancelPress() {
    if (!press.current) return
    window.clearTimeout(press.current.timer)
    hintHold('')
    if (press.current.started) record('pause')
    press.current = undefined
  }
  useEffect(
    () => () => {
      if (press.current) window.clearTimeout(press.current.timer)
    },
    [],
  )
  function speak() {
    hintHold('')
    if (!active) {
      if (scenario === 'Microfono assente') {
        open('Microfono non disponibile')
        return
      }
      count(1)
      record('on')
      return
    }
    record('off')
    if (scenario === 'Rumore') {
      open('Voce non riconosciuta')
      return
    }
    add(partial, kind, 'Voce', partial === sentence ? flag : 'Frase interrotta. Verifica la trascrizione.')
    if (scenario === 'Sequenza') advance(step + 1)
  }
  function exit() {
    if (active) {
      record('pause')
    }
    cancelPress()
    open('Uscire dalla seduta?')
  }
  function close() {
    open('')
    pick(undefined)
    write('')
  }
  function keep() {
    if (rows.length) drafts.set(key, { context: p, rows, elapsed, step, draft })
    else drafts.delete(key)
    mark(false)
  }
  useEffect(() => {
    if (!dirty || finished) return
    const id = setTimeout(() => {
      if (rows.length) drafts.set(key, { context: p, rows, elapsed, step, draft })
      else drafts.delete(key)
      mark(false)
    }, 220)
    return () => clearTimeout(id)
  }, [dirty, key, rows, elapsed, step, finished, draft, p])
  useEffect(() => {
    if (paused || mode || finished || menu === 'Riprendi bozza') return
    const id = setInterval(() => tick((v) => v + 1), 1000)
    return () => clearInterval(id)
  }, [paused, mode, finished, menu])
  useEffect(() => {
    if (voice !== 'on') return
    const id = setInterval(() => count((v) => v + 1), 280)
    const limit = setTimeout(() => record('pause'), 15000)
    return () => {
      clearInterval(id)
      clearTimeout(limit)
    }
  }, [voice])
  useEffect(() => {
    function hide() {
      if (document.hidden) {
        cancelPress()
        if (active) record('pause')
      }
    }
    function guard(e: BeforeUnloadEvent) {
      if (!finished && (rows.length || active || writing)) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    function keys(e: KeyboardEvent) {
      e.stopPropagation()
      if (e.key === 'Escape' && !menu && !paused && !finished && mode && !el.querySelector('.xf,.sc-show')) {
        e.preventDefault()
        open('Tornare al diario?')
        return
      }
      if (
        menu ||
        mode ||
        paused ||
        finished ||
        e.repeat ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return
      if (e.key === 'Escape') {
        e.preventDefault()
        exit()
      }
      if (press.current) return
      if (!active && e.altKey && e.code === 'KeyU' && rows.length) {
        e.preventDefault()
        quick()
      }
      if (e.altKey && e.code === 'KeyD') {
        e.preventDefault()
        speak()
      }
      if (!active && e.altKey && e.code === 'KeyN') {
        e.preventDefault()
        compose()
      }
      if (!active && e.altKey && e.code === 'KeyR') {
        e.preventDefault()
        open('Rilevazioni')
      }
    }
    window.addEventListener('blur', cancelPress)
    if (menu || paused || mode || finished) cancelPress()
    window.addEventListener('beforeunload', guard)
    document.addEventListener('visibilitychange', hide)
    const el = document.getElementById('seatDialog')!
    if (!menu && document.activeElement === document.body) el.focus({ preventScroll: true })
    el.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('blur', cancelPress)
      window.removeEventListener('beforeunload', guard)
      document.removeEventListener('visibilitychange', hide)
      el.removeEventListener('keydown', keys)
    }
  })
  const endShift = activeShift() && (
    <button
      className="sc-delete"
      onClick={() => {
        revokeShift()
        open('Turno chiuso')
      }}
    >
      Revoca Riunito 02
    </button>
  )
  function quick() {
    pick(rows[0])
    write(rows[0].text)
    open('Ultimo appunto')
  }
  const options = (
    <>
      {endShift}
      <label>
        Revisione in questa pagina
        <select
          value={preferred}
          onChange={(e) => {
            method = e.target.value as typeof method
            prefer(method)
            rememberMethod(false)
          }}
        >
          <option value="">Chiedi ogni volta</option>
          <option value="manual">Manuale</option>
          <option value="ai">Riordino simulato</option>
        </select>
      </label>
      <label>
        Dettatura dimostrativa
        <select value={scenario} onChange={(e) => scenarioSet(e.target.value)}>
          {['Sequenza', 'FDI incerto', 'Valore diverso', 'Rumore', 'Microfono assente'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <button
        aria-pressed={hold}
        onClick={() => {
          enableHold(!hold)
          hintHold('')
        }}
      >
        {hold ? '✓ ' : ''}Tieni premuto per dettare
      </button>
      {hold && <small>Premi per 350 ms e rilascia per inserire. Trascina fuori per sospendere.</small>}
      {rows.length > 0 && (
        <button
          onClick={() => {
            keep()
            change({ ...p, theme: dark ? 'dark' : 'light' })
          }}
        >
          Simula chiusura accidentale
        </button>
      )}
      <button onClick={() => time(!timer)}>{timer ? 'Nascondi' : 'Mostra'} durata</button>
      <button onClick={() => toggle(!dark)}>{dark ? 'Tema chiaro' : 'Tema scuro'}</button>
      <button onClick={() => disconnect(!offline)}>
        {offline ? 'Ripristina rete' : 'Simula assenza di rete'}
      </button>
      <button onClick={() => open('Cambia paziente')}>Cambia paziente</button>
      <button onClick={() => open('Senza appuntamento')}>Senza appuntamento</button>
      <small>⌥ / Alt + D dettatura · N scrittura · R rilevazioni · U ultimo appunto</small>
      <p>Simulazione con dati inventati. Nessun audio, invio o salvataggio persistente.</p>
    </>
  )
  const tools = (
    <div className="sc-tools">
      {['Rilevazioni', 'Prestazione', 'Allegati', 'Promemoria'].map((t, i) => (
        <button
          key={t}
          disabled={active}
          onClick={() => (i === 3 ? compose(undefined, 'Solo personale') : open(t))}
        >
          <Icon name={(['chart', 'prep', 'plus', 'bookmark'] as const)[i]} />
          {t}
          <Icon name="right" size={16} />
        </button>
      ))}
    </div>
  )
  const notice = (
    <div className={'sc-notice ' + (p.allergy ? 'sc-danger' : '')}>
      <Icon name="alert" size={18} />
      <span>
        <b>{p.allergy ? 'Allergia · ' + p.allergy : 'Allergie non registrate'}</b>{' '}
        {p.warning || 'Anamnesi da verificare'}
      </span>
    </div>
  )
  const self = (
    <div className="sc-person">
      <Portrait patient={p} />
      <div>
        <h1>{p.name}</h1>
        <p>
          {p.birth || 'Nascita mancante'}　·　{p.studio}
        </p>
      </div>
      <button disabled={active} onClick={() => open('Prima della seduta')}>
        Storico <Icon name="down" size={16} />
      </button>
    </div>
  )
  const back = () => {
    if (mode) {
      open('Tornare al diario?')
    } else exit()
  }
  return (
    <main className="seat" style={tokens} data-theme={dark ? 'dark' : 'light'}>
      <div className="sc-wrap">
        {paused || finished ? (
          <div className="sc-rest">
            <h2>{finished ? 'Seduta chiusa' : 'Seduta in pausa'}</h2>
            <p>
              {p.name} · {p.birth || 'Nascita mancante'} · {p.studio}
            </p>
            {finished ? (
              <>
                {endShift}
                <p>Simulazione conclusa. Nessuna modifica alla cartella.</p>
                <button className="sc-main" onClick={() => open('Cambia paziente')}>
                  Cambia paziente
                </button>
                <button onClick={quit}>Esci</button>
              </>
            ) : (
              <>
                <p>
                  Microfono inattivo · {rows.length} {rows.length === 1 ? 'appunto' : 'appunti'} in memoria
                </p>
                <button className="sc-main" onClick={() => pause(false)}>
                  Riprendi seduta
                </button>
                <button onClick={exit}>Esci</button>
              </>
            )}
          </div>
        ) : (
          <>
            <header className="sc-top">
              <div className="sc-bar">
                <button aria-label="Esci dalla seduta" onClick={back}>
                  <Icon name="left" />
                  <span>In poltrona</span>
                </button>
                <small aria-live="polite">
                  {offline ? 'Offline · ' : ''}
                  {timer
                    ? String(Math.floor(elapsed / 60)).padStart(2, '0') +
                      ':' +
                      String(elapsed % 60).padStart(2, '0') +
                      ' · '
                    : ''}
                  {dirty ? 'Salvo…' : rows.length ? 'Bozza in memoria' : 'Simulazione'}
                </small>
                {!mode && (
                  <>
                    <button
                      onClick={() => {
                        keep()
                        record('off')
                        pause(true)
                      }}
                      disabled={active}
                    >
                      Pausa
                    </button>
                    <button aria-label="Opzioni" disabled={active} onClick={() => open('Opzioni')}>
                      <Icon name="more" />
                    </button>
                  </>
                )}
              </div>
              {self}
              {notice}
            </header>
            {mode ? (
              <Review
                patient={p}
                draft={draft}
                onDraft={setDraft}
                offline={offline}
                reconnect={() => disconnect(false)}
                rows={[...rows].reverse()}
                manual={mode === 'manual'}
                date={p.date || ''}
                back={back}
                finish={() => open('Chiudere la seduta?')}
              />
            ) : (
              <div className="sc-grid">
                <aside className="sc-past">
                  <small>
                    {p.date} · {p.time || 'Senza appuntamento'}
                  </small>
                  <h2>{p.treatment}</h2>
                  {context}
                </aside>
                <section className="sc-diary">
                  <div className="sc-line sc-loghead">
                    <h2>
                      Appunti <small>{rows.length || ''}</small>
                    </h2>
                    {rows.length > 0 && (
                      <button className="sc-latest" disabled={active} onClick={quick}>
                        Ultimo
                      </button>
                    )}
                    {lost ? (
                      <button disabled={active} onClick={() => commit([lost, ...rows])}>
                        Ripristina
                      </button>
                    ) : (
                      rows.length > 0 && (
                        <button
                          disabled={active}
                          onClick={() => {
                            commit(rows.slice(1))
                            restore(rows[0])
                          }}
                          aria-label="Annulla ultimo"
                        >
                          <svg
                            aria-hidden="true"
                            width="21"
                            height="21"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.7"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M8 4L3 9l5 5M3 9h11a5 5 0 0 1 0 10h-2" />
                          </svg>
                          <span className="sc-undo-text">Annulla · {rows[0].time}</span>
                        </button>
                      )
                    )}
                    <button
                      className="sc-read"
                      disabled={active || !rows.length}
                      onClick={() => (preferred ? review(preferred) : open('Revisione'))}
                    >
                      Rivedi <Icon name="arrow" size={17} />
                    </button>
                  </div>
                  <div className="sc-feed" ref={feed}>
                    <p className="sc-compact">
                      {p.time || 'Senza appuntamento'} · {p.treatment}
                    </p>
                    {!rows.length && (
                      <div className="sc-empty">
                        <div className="sc-desktop-intro">
                          <h3>Primo appunto</h3>
                          <p>Detta una breve osservazione o scrivila.</p>
                          <small>Puoi correggere ogni appunto prima della revisione.</small>
                        </div>
                        <div className="sc-mobile-intro">
                          <h3>{p.memo ? 'Dalla visita precedente' : 'Primo appunto'}</h3>
                          <p>{p.memo || 'Registra una breve osservazione o scrivila qui.'}</p>
                          <small>{p.previous || 'Nessuna visita precedente'}</small>
                        </div>
                        {!active && p.id === 'p0' && (
                          <button
                            onClick={() => {
                              commit([...sample(p.time)].reverse())
                              advance(5)
                              tick(600)
                            }}
                          >
                            Carica 5 appunti di esempio
                          </button>
                        )}
                      </div>
                    )}
                    {rows.map((r) => (
                      <button className="sc-entry" disabled={active} key={r.id} onClick={() => compose(r)}>
                        <small>{r.time}</small>
                        <span>
                          <small>
                            {r.source} · {r.group}
                          </small>
                          {/\b(non|nessun[ao]?|nega|mai|senza|assent[ei])\b/i.test(r.text) ? (
                            <strong className="sc-denial">{r.text}</strong>
                          ) : (
                            r.text
                          )}
                          {problems(rows, r) && <em>Da verificare · {problems(rows, r)}</em>}
                        </span>
                        <Icon name="edit" size={16} />
                      </button>
                    ))}
                  </div>
                  <div className="sc-dock">
                    {active ? (
                      <div className="sc-live" role="status">
                        <div className="sc-line">
                          <b>{voice === 'on' ? '● Dettatura simulata' : 'Dettatura in pausa'}</b>
                          <button onClick={() => record(voice === 'on' ? 'pause' : 'on')}>
                            {voice === 'on' ? 'Pausa voce' : 'Riprendi voce'}
                          </button>
                        </div>
                        <p>{scenario === 'Rumore' ? 'Rumore · nessuna parola riconosciuta' : partial}</p>
                      </div>
                    ) : (
                      <div className="sc-links">
                        <button onClick={() => open('Frasi rapide')}>Frasi rapide</button>
                        <button onClick={() => open('Rilevazioni')}>Indici e sondaggio</button>
                        <button aria-label="Altri strumenti" onClick={() => open('Strumenti')}>
                          <Icon name="plus" />
                        </button>
                      </div>
                    )}
                    <div className="sc-actions">
                      <button
                        className={'sc-main ' + (active ? 'sc-stop' : '') + (hold ? ' sc-hold' : '')}
                        onContextMenu={(e) => {
                          if (hold) e.preventDefault()
                        }}
                        onPointerDown={(e) => {
                          if (!hold || press.current || !e.isPrimary || e.button !== 0) return
                          if (active) {
                            press.current = { id: e.pointerId, started: true, timer: 0 }
                            e.currentTarget.setPointerCapture(e.pointerId)
                            return
                          }
                          const id = e.pointerId
                          e.currentTarget.setPointerCapture(id)
                          hintHold('Mantieni premuto…')
                          press.current = {
                            id,
                            started: false,
                            timer: window.setTimeout(() => {
                              if (!press.current) return
                              press.current.started = true
                              speak()
                            }, 350),
                          }
                        }}
                        onPointerCancel={cancelPress}
                        onLostPointerCapture={cancelPress}
                        onPointerUp={(e) => {
                          if (!press.current || press.current.id !== e.pointerId) return
                          const prev = press.current
                          press.current = undefined
                          window.clearTimeout(prev.timer)
                          const rect = e.currentTarget.getBoundingClientRect()
                          if (!prev.started) hintHold('Tieni premuto un po’ più a lungo')
                          else if (active) {
                            if (
                              e.clientX < rect.left ||
                              e.clientX > rect.right ||
                              e.clientY < rect.top ||
                              e.clientY > rect.bottom
                            )
                              record('pause')
                            else speak()
                          }
                        }}
                        onClick={(e) => {
                          if (!hold || !e.detail) speak()
                        }}
                      >
                        {mic(active)}
                        {active ? 'Ferma' : hold ? 'Tieni premuto' : 'Detta'}
                      </button>
                      <button onClick={() => (active ? record('off') : compose())}>
                        {active ? (
                          'Scarta'
                        ) : (
                          <>
                            <Icon name="edit" />
                            Scrivi
                          </>
                        )}
                      </button>
                    </div>
                    <small aria-live="polite">{hint || 'Voce simulata · nessun microfono attivo'}</small>
                  </div>
                </section>
                <aside className="sc-side">
                  <h3>Durante la seduta</h3>
                  {tools}
                  <h3>Frasi rapide</h3>
                  {phrases.slice(0, 3).map((s) => (
                    <button key={s} disabled={active} onClick={() => add(s, 'Osservazioni', 'Frase')}>
                      + {s}
                    </button>
                  ))}
                  <button disabled={active} onClick={() => open('Frasi rapide')}>
                    Personalizza
                  </button>
                </aside>
              </div>
            )}
          </>
        )}
        {menu && (
          <Sheet
            title={menu}
            close={() => {
              if (menu === 'Riprendi bozza') {
                pause(true)
                close()
                return
              }
              if (p.id === 'unknown' || p.studio === 'Studio da verificare') {
                quit()
                return
              }
              close()
            }}
          >
            {menu === 'Opzioni' && options}
            {menu === 'Turno chiuso' && <p>Associazione simulata rimossa.</p>}
            {menu === 'Prima della seduta' && (
              <>
                <p>
                  {p.date} · {p.time || 'Senza appuntamento'} · {p.treatment}
                </p>
                {notice}
                {context}
              </>
            )}
            {menu === 'Strumenti' && tools}
            {menu === 'Cambia paziente' && (
              <>
                <p>Verifica la data di nascita. Le bozze restano separate in questa pagina.</p>
                {[...drafts.entries()]
                  .filter(([id, d]) => id !== key && d.context.visitId)
                  .map(([id, d]) => (
                    <button
                      key={id}
                      className="sc-return"
                      onClick={() => {
                        if (!finished) keep()
                        change({ ...d.context, theme: dark ? 'dark' : 'light' })
                      }}
                    >
                      Riprendi · {d.context.name} · {d.context.birth || 'Nascita mancante'} ·{' '}
                      {d.context.studio} · {d.context.treatment} ·{' '}
                      {d.context.visitId?.replace('libera-', 'Senza appuntamento n. ')}
                    </button>
                  ))}
                {contexts.map((c) => (
                  <button
                    className="sc-option"
                    key={c.id}
                    onClick={() => {
                      if (!finished) keep()
                      if (!finished && key === keyOf(c)) {
                        close()
                      } else change({ ...c, theme: dark ? 'dark' : 'light' })
                    }}
                  >
                    {c.name} · {c.birth || 'Nascita mancante'} · {c.studio}
                    {drafts.has(keyOf(c)) ? ' · Bozza' : ''}
                  </button>
                ))}
              </>
            )}
            {menu === 'Senza appuntamento' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const d = new FormData(e.currentTarget)
                  keep()
                  change({
                    ...p,
                    studio: String(d.get('studio')),
                    time: '',
                    appointment: undefined,
                    visitId: 'libera-' + ++nextWalkIn,
                    treatment: String(d.get('treatment')),
                    theme: dark ? 'dark' : 'light',
                  })
                  close()
                }}
              >
                <p>
                  {p.name} · {p.birth}
                </p>
                <label>
                  Studio
                  <select name="studio" required defaultValue={practices.includes(p.studio) ? p.studio : ''}>
                    <option disabled value="">
                      Seleziona studio
                    </option>
                    {practices.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Prestazione
                  <select name="treatment">
                    {treatments.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <button className="sc-main">Inizia senza prenotazione</button>
              </form>
            )}
            {menu === 'Ultimo appunto' && edit && (
              <form
                className="sc-fast"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!writing.trim()) return
                  commit(
                    rows.map((r) =>
                      r.id === edit.id ? { ...r, original: r.original || r.text, text: writing.trim() } : r,
                    ),
                  )
                }}
              >
                <small>
                  {p.name} · {p.birth || 'Nascita mancante'} · {edit.time}
                </small>
                <textarea
                  autoFocus
                  aria-label="Testo ultimo appunto"
                  value={writing}
                  rows={3}
                  onChange={(e) => write(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault()
                      e.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
                {edit.original && (
                  <details>
                    <summary>Originale</summary>
                    <p>{edit.original}</p>
                  </details>
                )}
                <div className="sc-line">
                  <button type="button" onClick={close}>
                    Annulla modifica
                  </button>
                  <button className="sc-main" disabled={!writing.trim()}>
                    Salva
                  </button>
                </div>
              </form>
            )}
            {menu === 'Eliminare la bozza?' && (
              <>
                <p>
                  {p.name} · {p.birth || 'Nascita mancante'} · {p.studio}. Perderai tutti gli appunti di
                  questa seduta.
                </p>
                <button onClick={() => open('Riprendi bozza')}>Torna alla bozza</button>
                <button
                  className="sc-delete"
                  onClick={() => {
                    drafts.delete(key)
                    change({ ...p, theme: dark ? 'dark' : 'light' })
                  }}
                >
                  Conferma scarto
                </button>
              </>
            )}
            {menu === 'Riprendi bozza' && (
              <>
                <p>
                  {p.name} · {p.birth || 'Nascita mancante'} · {p.studio}
                </p>
                <p>
                  Seduta non conclusa · {p.date} · {p.time || 'Senza appuntamento'}
                  <br />
                  {p.treatment}
                </p>
                <small>Recupero simulato su questa pagina. Nessuna sincronizzazione.</small>
                <button className="sc-delete" onClick={() => open('Eliminare la bozza?')}>
                  Scarta bozza
                </button>
                <button className="sc-main" onClick={close}>
                  Riprendi {rows.length} {rows.length === 1 ? 'appunto' : 'appunti'}
                </button>
              </>
            )}
            {menu === 'Uscire dalla seduta?' && (
              <>
                <p>
                  La bozza è temporanea. Ricaricando la pagina si perde.{' '}
                  {active ? 'La frase in corso non è ancora inserita.' : ''}
                </p>
                <button className="sc-main" onClick={close}>
                  Continua seduta
                </button>
                {!active && rows.length > 0 && (
                  <button
                    onClick={() => {
                      keep()
                      pause(true)
                      close()
                    }}
                  >
                    Conserva in pausa
                  </button>
                )}
                <button
                  className="sc-delete"
                  onClick={() => {
                    drafts.delete(key)
                    quit()
                  }}
                >
                  Scarta ed esci
                </button>
              </>
            )}
            {menu === 'Tornare al diario?' && (
              <>
                <p>
                  Le correzioni alla bozza restano in memoria. Ricontrolla i risultati e le approvazioni al
                  rientro.
                </p>
                <button
                  onClick={() => {
                    review(undefined)
                    close()
                  }}
                >
                  Torna al diario
                </button>
              </>
            )}
            {menu === 'Chiudere la seduta?' && (
              <>
                <p>
                  Appunti e risultati verranno rimossi da questa simulazione. Nessuna scrittura in cartella.
                </p>
                <button
                  onClick={() => {
                    drafts.delete(key)
                    set([])
                    review(undefined)
                    done(true)
                    close()
                  }}
                >
                  Conferma chiusura
                </button>
              </>
            )}
            {menu === 'Revisione' && (
              <>
                <p>
                  {rows.length} {rows.length === 1 ? 'appunto' : 'appunti'} · gli originali restano
                  consultabili. Nessun invio esterno.
                </p>
                <button
                  className="sc-main"
                  onClick={() => {
                    if (remember) {
                      method = 'ai'
                      prefer(method)
                    }
                    review('ai')
                    close()
                  }}
                >
                  Riordina con AI simulata
                </button>
                <button
                  onClick={() => {
                    if (remember) {
                      method = 'manual'
                      prefer(method)
                    }
                    review('manual')
                    close()
                  }}
                >
                  Procedi manualmente
                </button>
                <label className="sc-remember">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => rememberMethod(e.target.checked)}
                  />
                  Ricorda il metodo in questa pagina
                </label>
                <small>Puoi cambiarlo in Opzioni.</small>
              </>
            )}
            {['Microfono non disponibile', 'Voce non riconosciuta'].includes(menu) && (
              <>
                <p>Nessun appunto inserito.</p>
                <button onClick={() => compose()}>Scrivi a mano</button>
                <button
                  onClick={() => {
                    scenarioSet('Sequenza')
                    close()
                  }}
                >
                  Ripristina simulazione
                </button>
              </>
            )}
            {['Correggi appunto', 'Scrivi appunto'].includes(menu) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!writing.trim()) return
                  if (edit)
                    commit(
                      rows.map((r) =>
                        r.id === edit.id
                          ? { ...r, original: r.original || r.text, text: writing.trim(), group: tag }
                          : r,
                      ),
                    )
                  else add(writing, tag)
                }}
              >
                <label>
                  Categoria
                  <select value={tag} onChange={(e) => assign(e.target.value as Group)}>
                    {groups.map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Appunto
                  <textarea
                    autoFocus
                    required
                    rows={4}
                    value={writing}
                    placeholder="Solo dati di fantasia"
                    onChange={(e) => write(e.target.value)}
                  />
                </label>
                <button className="sc-main" disabled={!writing.trim()}>
                  Salva appunto
                </button>
                {edit && (
                  <button
                    type="button"
                    className="sc-delete"
                    onClick={() => {
                      commit(rows.filter((x) => x.id !== edit.id))
                      restore(edit)
                    }}
                  >
                    Rimuovi
                  </button>
                )}
              </form>
            )}
            {menu === 'Frasi rapide' && (
              <>
                {phrases.map((s) => (
                  <button key={s} onClick={() => add(s, 'Osservazioni', 'Frase')}>
                    + {s}
                  </button>
                ))}
                <button onClick={() => open('Personalizza frasi')}>Personalizza frasi</button>
              </>
            )}
            {menu === 'Personalizza frasi' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  phrases = [
                    ...new Set(
                      String(new FormData(e.currentTarget).get('phrases'))
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    ),
                  ]
                  open('Frasi rapide')
                }}
              >
                <label>
                  Una frase per riga · senza dati personali
                  <textarea name="phrases" rows={6} defaultValue={phrases.join('\n')} />
                </label>
                <button>Salva frasi</button>
              </form>
            )}
            {menu === 'Prestazione' && (
              <>
                {[...new Set([p.treatment, ...treatments])]
                  .filter((s) => !s.includes('indicare'))
                  .map((s) => (
                    <button key={s} onClick={() => add(s, 'Prestazioni effettuate', 'Conferma')}>
                      Eseguita · {s}
                    </button>
                  ))}
              </>
            )}
            {menu === 'Rilevazioni' && (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const data = new FormData(e.currentTarget)
                    const values = ['Placca', 'Sanguinamento']
                      .filter((k) => data.get(k) !== '')
                      .map((k) => entry(k + ' ' + data.get(k) + '%', 'Indici e misure', 'Misura', clock))
                    if (values.length) commit([...values, ...rows])
                  }}
                >
                  <div className="sc-line">
                    {['Placca', 'Sanguinamento'].map((k) => (
                      <label key={k}>
                        {k} (%)
                        <input type="number" min="0" max="100" name={k} inputMode="numeric" />
                      </label>
                    ))}
                  </div>
                  <button className="sc-main">Inserisci indici</button>
                </form>
                <button onClick={() => open('Sondaggio')}>
                  Sondaggio parodontale <Icon name="right" />
                </button>
              </>
            )}
            {menu === 'Sondaggio' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const data = new FormData(e.currentTarget)
                  add(
                    'FDI ' + fdi + ' · ' + data.get('site') + ' · ' + data.get('depth') + ' mm',
                    'Indici e misure',
                    'Sondaggio',
                  )
                }}
              >
                <label>
                  Dente FDI
                  <input
                    required
                    pattern="[1-4][1-8]"
                    inputMode="numeric"
                    value={fdi}
                    onChange={(e) => tooth(e.target.value)}
                  />
                </label>
                <label>
                  Sito
                  <select name="site">
                    {['Vestibolare', 'Orale'].flatMap((s) =>
                      ['distale', 'centrale', 'mesiale'].map((t) => (
                        <option key={s + t}>
                          {s} {t}
                        </option>
                      )),
                    )}
                  </select>
                </label>
                <label>
                  Profondità (mm)
                  <input type="number" name="depth" min="0" required />
                </label>
                <button className="sc-main">Aggiungi misura</button>
              </form>
            )}
            {menu === 'Allegati' && (
              <>
                <p>Solo campioni illustrativi. Nessuna fotocamera o apertura di file.</p>
                {['Foto intraorale', 'Documento'].map((s) => (
                  <button key={s} onClick={() => add(s + ' · campione', 'Allegati', 'Simulazione')}>
                    <Sample
                      file={{
                        id: s,
                        caption: s,
                        kind: s === 'Documento' ? 'Documento' : 'Intraorale',
                        date: '2026-12-16',
                      }}
                    />
                    Allega {s}
                  </button>
                ))}
              </>
            )}
          </Sheet>
        )}
      </div>
    </main>
  )
}
