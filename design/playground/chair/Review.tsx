import { useState, useLayoutEffect } from 'react'
import { groups, examples, problems, type Entry, type Group } from './journal'
import { Icon } from '../oggi/Icon'
import { Transfer } from './Transfer'
import type { Context } from './context'
import './review.css'
const destinations = ['Studio', 'Personale', 'Paziente', 'Richiamo', 'Stampa'] as const
type Destination = (typeof destinations)[number]
const titles = {
  Studio: 'Nota clinica per lo studio',
  Personale: 'Promemoria personale',
  Paziente: 'Riepilogo per il paziente',
  Richiamo: 'Proposta di richiamo',
  Stampa: 'Riepilogo stampabile',
}
function clean(row: Entry) {
  if (row.text === examples[3][0]) return 'Indice di placca: 18%.'
  return row.text
}
const labels = {
  Studio: 'Controlla la cartella aperta sul PC.',
  Personale: 'Conserva solo ciò che sei autorizzato a tenere. Simulazione in memoria.',
  Paziente: 'Scegli le sole informazioni da mostrare. Riscrivile con parole semplici.',
  Richiamo: 'Solo indicazioni esplicite. Nessuna prenotazione automatica.',
  Stampa: 'Anteprima su carta. Controlla la stampante e ritira il foglio.',
}
type Item = Entry & {
  n: number
  initial: string
  initialGroup: Group
  include: boolean
  checked: boolean
  confirmed: boolean
  asText?: boolean
  issue: string
  attributed: boolean
  changed: boolean
}
type Result = { selected: string[]; text: string; approved: boolean; signature: string }
export type ReviewDraft = {
  parts: Item[]
  versions: Record<string, string>
  manual: boolean
  identity: string
}
function needCheck(i: Item) {
  return i.include && (!i.text.trim() || (!!i.issue && !i.checked))
}
function structured(i: Item) {
  return (
    (i.group === 'Indici e misure' && /placca|sanguinamento/i.test(i.text)) ||
    i.group === 'Richiamo' ||
    i.group === 'Prossima seduta'
  )
}
function sentence(text: string) {
  const t = text.trim()
  return t + (/[.!?…]$/.test(t) ? '' : '.')
}
function composeText(items: Item[], prose: boolean) {
  const section = (group: Group) =>
    items
      .filter((x) => x.group === group)
      .map((x) => sentence(x.text))
      .join(' ')
  if (!prose)
    return groups
      .map((g) => (section(g) ? g + ' — ' + section(g) : ''))
      .filter(Boolean)
      .join('\n')
  // Literal snippets only. Free text is kept verbatim with its provenance.
  const words = (g: Group) =>
    items
      .filter((x) => x.group === g)
      .map((x) => {
        const t = sentence(x.text)
        if (g === 'Riferito dal paziente') {
          if (t === examples[2][0]) return 'Riferisce di non utilizzare lo scovolino.'
          if (t === 'Usa lo spazzolino elettrico.') return 'Segnala l’uso dello spazzolino elettrico.'
          if (t === 'Riferisce fastidio solo al passaggio del filo.')
            return 'Fastidio riferito solo al passaggio del filo.'
          if (/^(Riferisce |Nessun dolore spontaneo riferito|Non riferisce )/.test(t)) return t
          return 'Secondo quanto riferito dal paziente, «' + x.text + '».'
        }
        if (g === 'Indici e misure' && t === 'Indice di placca: 18%.') return 'Indice di placca 18%.'
        if (g === 'Da monitorare' && t === examples[1][0]) return 'Da monitorare il 36.'
        if (g === 'Da monitorare') return 'Da monitorare: ' + t
        if (g === 'Prossima seduta' && t === 'Rivedere la tecnica domiciliare nella prossima seduta.')
          return 'Rivedere la tecnica domiciliare nella prossima seduta.'
        if (g === 'Prossima seduta' && !/prossima visita/.test(t)) return 'Per la prossima seduta: ' + t
        if (g === 'Indicazioni fornite' && !/^(Dimostrato |Ripetuta )/.test(t))
          return 'Indicazioni fornite: ' + t
        if (g === 'Prestazioni effettuate' && !/eseguit|acquisite/.test(t))
          return 'Prestazione effettuata: ' + t
        return t
      })
      .join(' ')
  return [
    ['Riferito dal paziente'],
    ['Osservazioni', 'Indici e misure'],
    ['Prestazioni effettuate', 'Indicazioni fornite'],
    ['Da monitorare', 'Prossima seduta', 'Richiamo'],
  ]
    .map((paragraph) =>
      paragraph
        .map((g) => words(g as Group))
        .filter(Boolean)
        .join(' '),
    )
    .filter(Boolean)
    .join('\n\n')
}
export function Review({
  rows,
  manual,
  back,
  finish,
  date,
  offline,
  reconnect,
  patient,
  draft,
  onDraft,
}: {
  offline: boolean
  reconnect: () => void
  rows: Entry[]
  manual: boolean
  back: () => void
  finish: () => void
  date: string
  patient: Context
  draft?: ReviewDraft
  onDraft?: (draft: ReviewDraft) => void
}) {
  const identity = JSON.stringify([
    patient.id,
    patient.birth,
    patient.appointment,
    patient.visitId,
    patient.date,
    patient.studio,
    patient.time,
  ])
  const resume = identity === draft?.identity ? draft : undefined
  const [parts, set] = useState<Item[]>(() =>
    rows.map((r, i) => {
      const old = resume?.parts.find((x) => x.id === r.id)
      const proposed = manual ? r.text : clean(r)
      const preserve = old && ((resume?.manual === manual && old.initial === r.text) || old.changed)
      const changedSource = old && (old.initial !== r.text || old.initialGroup !== r.group)
      const issue = [
        problems(rows, r),
        changedSource ? 'Originale modificato nel diario. Confronta la bozza.' : '',
      ]
        .filter(Boolean)
        .join(' · ')
      return {
        ...r,
        initial: r.text,
        initialGroup: r.group,
        text: preserve ? old.text : proposed,
        group: preserve && (!changedSource || old.changed) ? old.group : r.group,
        n: i + 1,
        attributed: !r.flag?.includes('Fonte da confermare') || !!(old?.attributed && !changedSource),
        include: changedSource ? true : (old?.include ?? true),
        issue,
        checked: false,
        confirmed: false,
        changed: !!old?.changed,
      }
    }),
  )
  const [versions, remember] = useState<Record<string, string>>(resume?.versions ?? {})
  useLayoutEffect(() => {
    onDraft?.({ parts, versions, identity, manual })
  }, [parts, versions, manual, identity, onDraft])
  const [out, choose] = useState<Destination>()
  const [disc, style] = useState(false)
  const [results, save] = useState<Partial<Record<Destination, Result>>>({})
  const [sending, send] = useState(false)
  const [copy, copied] = useState(false)
  const [show, present] = useState(false)
  const [selectedId, focus] = useState('')
  const [editing, edit] = useState('')
  const [past, undo] = useState<Item[][]>([])
  const [future, redo] = useState<Item[][]>([])
  const sorted = manual ? parts : [...parts].sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group))
  const issues = parts.filter(needCheck)
  const data = parts.filter((x) => x.include && structured(x) && !x.confirmed && !needCheck(x))
  const pending = [...issues, ...data]
  const current = parts.find((x) => x.id === selectedId) ?? pending[0]
  const original = current && rows[current.n - 1]
  const measure = current?.issue.match(/discordanza · (placca|sanguinamento|richiamo)/i)?.[1]
  const related = measure
    ? parts.filter(
        (other) => other.id !== current?.id && other.initial.toLowerCase().includes(measure.toLowerCase()),
      )
    : current?.issue === 'Possibile ripetizione'
      ? parts.filter((x) => x.id !== current.id && x.initial === current.initial && x.group === current.group)
      : []
  const pair =
    related.length === 1 &&
    current &&
    needCheck(current) &&
    needCheck(related[0]) &&
    current.issue === related[0].issue &&
    !current.changed &&
    !related[0].changed &&
    !current.flag &&
    !related[0].flag
      ? related[0]
      : undefined
  const captured =
    current &&
    structured(current) &&
    current.group !== 'Prossima seduta' &&
    parts.find(
      (x) =>
        x.include &&
        x.confirmed &&
        !x.asText &&
        x.id !== current.id &&
        x.group === current.group &&
        (current.group === 'Richiamo' || /placca/i.test(current.text) === /placca/i.test(x.text)),
    )
  const idx = current ? pending.indexOf(current) : -1
  function navigate(id: string) {
    focus(id)
    edit('')
    requestAnimationFrame(() => document.getElementById('rv-' + id)?.scrollIntoView({ block: 'nearest' }))
  }
  function update(x: Item, patch: Partial<Item>, next = false, omit?: string) {
    undo([...past.slice(-48), parts])
    redo([])
    const after = parts.map((r) =>
      r.id === omit
        ? { ...r, include: false, confirmed: false, checked: false }
        : r.id === x.id
          ? { ...r, ...patch }
          : r,
    )
    set(after)
    save({})
    copied(false)
    if (next) {
      const left = after.find(needCheck) ?? after.find((i) => i.include && structured(i) && !i.confirmed)
      navigate(left?.id ?? '')
    }
  }
  const [editor, write] = useState('')
  const [category, group] = useState<Group>('Osservazioni')
  function begin(x: Item) {
    focus(x.id)
    edit(x.id)
    write(x.text)
    group(x.group)
  }
  const ready = !pending.length && !editing && parts.some((x) => x.include)
  if (!out)
    return (
      <div className="rv">
        <header>
          <button onClick={back}>
            <Icon name="left" />
            Diario
          </button>
          <h2>{manual ? 'Revisione manuale' : 'Rivedi la bozza'}</h2>
          <div>
            <button
              aria-label="Annulla modifica"
              disabled={!past.length || !!editing}
              onClick={() => {
                redo([...future, parts])
                set(past.at(-1)!)
                undo(past.slice(0, -1))
                focus('')
                save({})
              }}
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
                <path d="M9 4 3 10l6 6M3 10h11a6 6 0 0 1 6 6v3" />
              </svg>
            </button>
            <button
              aria-label="Ripeti modifica"
              disabled={!future.length || !!editing}
              onClick={() => {
                undo([...past, parts])
                set(future.at(-1)!)
                redo(future.slice(0, -1))
                focus('')
                save({})
              }}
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
                <path d="m15 4 6 6-6 6m6-6H10a6 6 0 0 0-6 6v3" />
              </svg>
            </button>
          </div>
        </header>
        <div className="rv-page">
          <article aria-label="Bozza completa">
            <small>
              {parts.length} appunti · {manual ? 'Ordine di raccolta' : 'Riordino simulato'} · Tocca il testo
              per la fonte
            </small>
            {sorted.map((x, i) => (
              <div key={x.id}>
                {sorted[i - 1]?.group !== x.group && <h3>{x.group}</h3>}
                <div
                  className={'rv-row' + (current === x ? ' active' : '') + (!x.include ? ' omitted' : '')}
                  id={'rv-' + x.id}
                >
                  <button
                    className="rv-text"
                    disabled={!!editing}
                    aria-label={'Originale ' + x.n}
                    onClick={() => focus(x.id)}
                  >
                    <span>#{x.n}</span>
                    <span>
                      {/\b(non|nessun[ao]?|nega|senza|mai)\b/i.test(x.text) ? (
                        <strong>{x.text}</strong>
                      ) : (
                        x.text
                      )}
                      {x.text !== x.initial && <small>Originale · {x.initial}</small>}
                      {/online/i.test(x.source) && <small>{x.source}</small>}
                      {needCheck(x) ? (
                        <em>{x.issue || 'Testo mancante'}</em>
                      ) : data.includes(x) ? (
                        <em>Dato da confermare</em>
                      ) : x.include && x.confirmed ? (
                        <small>{x.asText ? 'Solo testo' : 'Dato confermato'}</small>
                      ) : !x.include ? (
                        <small>Escluso</small>
                      ) : x.changed ? (
                        <small>Modifica manuale</small>
                      ) : null}
                    </span>
                  </button>
                  <button disabled={!!editing} aria-label={'Modifica ' + x.n} onClick={() => begin(x)}>
                    <Icon name="edit" size={16} />
                  </button>
                </div>
              </div>
            ))}
          </article>
          <aside className="rv-check" aria-label="Verifiche">
            <div className="rv-nav">
              <h3 aria-live="polite">
                {issues.length
                  ? issues.length + ' da chiarire'
                  : data.length
                    ? data.length === 1
                      ? '1 dato da confermare'
                      : data.length + ' dati da confermare'
                    : 'Verifiche completate'}
              </h3>
              {pending.length > 0 && (
                <>
                  {['left', 'right'].map((name, i) => (
                    <button
                      key={name}
                      disabled={!!editing}
                      aria-label={i ? 'Verifica successiva' : 'Verifica precedente'}
                      onClick={() =>
                        navigate(pending[(idx + (i ? 1 : -1) + pending.length) % pending.length].id)
                      }
                    >
                      <Icon name={i ? 'right' : 'left'} />
                    </button>
                  ))}
                </>
              )}
            </div>
            {current && original ? (
              <div key={current.id} className="rv-detail">
                <small>
                  #{current.n} · {original.time} · {original.source} · Originale
                </small>
                <p>{original.original || original.text}</p>
                {original.original && <small>Nel diario · {original.text}</small>}
                {editing ? (
                  <>
                    <textarea
                      autoFocus
                      aria-label="Correzione"
                      rows={3}
                      value={editor}
                      onChange={(e) => write(e.target.value)}
                    />
                    <select
                      aria-label="Categoria"
                      value={category}
                      onChange={(e) => group(e.target.value as Group)}
                    >
                      {groups.map((g) => (
                        <option key={g}>{g}</option>
                      ))}
                    </select>
                    <div>
                      <button onClick={() => edit('')}>Annulla</button>
                      <button
                        disabled={!editor.trim()}
                        onClick={() => {
                          update(current, {
                            text: editor.trim(),
                            group: category,
                            changed: true,
                            checked: false,
                            confirmed: false,
                          })
                          edit('')
                        }}
                      >
                        Salva modifica
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {current.text !== original.text && <p>Bozza · {current.text}</p>}
                    {needCheck(current) && (
                      <em>
                        {current.issue}
                        {related.map((r) => (
                          <span key={r.id} style={{ display: 'block' }}>
                            #{r.n} · {r.time} · {r.initial}
                            {!r.include ? ' (escluso)' : ''}
                          </span>
                        ))}
                      </em>
                    )}
                    {current.include && structured(current) && !needCheck(current) && !current.confirmed && (
                      <em>
                        {captured
                          ? 'Campo confermato con #' +
                            captured.n +
                            ' · conserva solo il testo o escludi la voce.'
                          : current.group + ' · Conferma separata'}
                      </em>
                    )}
                    <div className="rv-fix">
                      {needCheck(current) ? (
                        !current.attributed ? (
                          (['Osservazioni', 'Riferito dal paziente'] as Group[]).map((g) => (
                            <button
                              key={g}
                              onClick={() =>
                                update(
                                  current,
                                  { group: g, attributed: true, checked: true, changed: true },
                                  true,
                                )
                              }
                            >
                              {g === 'Osservazioni' ? 'Operatore' : g}
                            </button>
                          ))
                        ) : pair ? (
                          [current, pair].map((keep, i) => (
                            <button
                              key={keep.id}
                              onClick={() => update(keep, { checked: true }, true, i ? current.id : pair.id)}
                            >
                              Tieni solo #{keep.n}
                            </button>
                          ))
                        ) : (
                          <button onClick={() => update(current, { checked: true }, true)}>Verificato</button>
                        )
                      ) : data.includes(current) ? (
                        <>
                          <button
                            disabled={!!captured}
                            onClick={() => update(current, { confirmed: true, asText: false }, true)}
                          >
                            Confermo il dato
                          </button>
                          <button onClick={() => update(current, { confirmed: true, asText: true }, true)}>
                            Solo testo
                          </button>
                        </>
                      ) : null}
                    </div>
                    <div>
                      <button onClick={() => begin(current)}>Modifica</button>
                      {pair && (
                        <button onClick={() => update(current, { checked: true }, true)}>
                          Conferma #{current.n}
                        </button>
                      )}
                      <button
                        onClick={() =>
                          update(
                            current,
                            { include: !current.include, confirmed: false, checked: false },
                            true,
                          )
                        }
                      >
                        {current.include ? 'Escludi' : 'Ripristina'}
                      </button>
                      {idx < 0 && (
                        <button onClick={() => navigate(pending[0]?.id ?? '')}>
                          {pending.length ? 'Alla verifica' : 'Chiudi fonte'}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <p>Rileggi il testo completo prima di approvarlo.</p>
            )}
            <button className="sc-main" disabled={!ready} onClick={() => choose('Studio')}>
              Approvo la bozza <Icon name="arrow" />
            </button>
          </aside>
        </div>
      </div>
    )
  const prose = out === 'Studio' && disc
  const allowed = sorted.filter(
    (x) =>
      x.include &&
      (out === 'Personale'
        ? x.group !== 'Allegati'
        : out === 'Richiamo'
          ? x.group === 'Richiamo' && /richiamo/i.test(rows[x.n - 1].text)
          : out === 'Paziente'
            ? (['Indicazioni fornite', 'Prestazioni effettuate', 'Richiamo'] as Group[]).includes(x.group) &&
              rows[x.n - 1].group === x.group
            : ![x.group, rows[x.n - 1].group].some((g) => g === 'Solo personale' || g === 'Allegati')),
  )
  const build = (selected: string[]): Result => {
    const values = allowed.filter((x) => selected.includes(x.id))
    const generated =
      out === 'Studio' || out === 'Stampa'
        ? composeText(values, prose)
        : values
            .map((x) =>
              out === 'Paziente'
                ? x.text
                : out === 'Richiamo' &&
                    rows[x.n - 1].text === examples[4][0] &&
                    x.text === examples[4][0] &&
                    date === '16/12/2026'
                  ? 'Aprile 2027 · ' + x.text
                  : x.group + ' — ' + x.text,
            )
            .join('\n')
    const signature = JSON.stringify([out, prose, values.map((x) => [x.id, x.group, x.text])])
    return { selected, text: versions[signature] ?? generated, signature, approved: false }
  }
  const result =
    results[out] ?? build(out === 'Paziente' || out === 'Personale' ? [] : allowed.map((x) => x.id))
  const patch = (r: Result) => {
    save({ ...results, [out]: r })
    copied(false)
  }
  if (sending)
    return (
      <Transfer
        patient={patient}
        note={result.text}
        close={() => send(false)}
        next={() => {
          send(false)
          finish()
        }}
      />
    )
  if (show)
    return (
      <section className={'sc-show ' + (out === 'Stampa' ? 'sc-paper' : '')}>
        <button onClick={() => present(false)}>Chiudi anteprima</button>
        <h2>{titles[out]}</h2>
        {out === 'Stampa' && <small>Data seduta · {date} · Copia dimostrativa</small>}
        <p>{result.text}</p>
      </section>
    )
  return (
    <div className="sc-review" key="results">
      <div className="sc-heading">
        <button
          onClick={() => {
            choose(undefined)
            copied(false)
          }}
        >
          <Icon name="left" />
          Bozza
        </button>
        <h2>Documentazione</h2>
        <button onClick={finish}>Fine</button>
      </div>
      <div className="sc-tabs">
        {destinations.map((t) => (
          <button
            key={t}
            aria-pressed={out === t}
            onClick={() => {
              choose(t)
              copied(false)
            }}
          >
            {t}
            {results[t]?.approved && <Icon name="check" size={14} />}
          </button>
        ))}
      </div>
      <div className="sc-results">
        <section>
          <h3>Voci approvate</h3>
          <small>Le modifiche restano legate alla selezione e al formato. Ripristinali per ritrovarle.</small>
          {allowed.map((x) => (
            <label key={x.id}>
              <input
                type="checkbox"
                checked={result.selected.includes(x.id)}
                onChange={(e) =>
                  patch(
                    build(
                      e.target.checked
                        ? [...result.selected, x.id]
                        : result.selected.filter((id) => id !== x.id),
                    ),
                  )
                }
              />
              <span>
                <small>
                  #{x.n} · {x.group}
                </small>
                {x.text}
              </span>
            </label>
          ))}
          {!allowed.length && <p>Nessuna voce adatta a questa destinazione.</p>}
        </section>
        <section>
          <h2>{titles[out]}</h2>
          <p>{labels[out]}</p>
          {out === 'Studio' && (
            <>
              <div className="rv-formats">
                {['Strutturato', 'Discorsivo'].map((t, i) => (
                  <button
                    key={t}
                    aria-pressed={disc === !!i}
                    onClick={() => {
                      if (disc !== !!i) {
                        style(!!i)
                        save({ ...results, Studio: undefined })
                        copied(false)
                      }
                    }}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {disc && <small>Proposta dimostrativa · ricontrolla numeri e negazioni.</small>}
            </>
          )}
          <textarea
            rows={9}
            aria-label="Testo finale"
            disabled={!result.selected.length}
            value={result.text}
            placeholder="Seleziona le voci da includere"
            onChange={(e) => {
              remember({ ...versions, [result.signature]: e.target.value })
              patch({ ...result, text: e.target.value, approved: false })
            }}
          />
          {!result.approved ? (
            <button
              className="sc-main"
              disabled={!result.text.trim() || !result.selected.length}
              onClick={() => {
                patch({ ...result, approved: true })
                requestAnimationFrame(() =>
                  document.querySelector('.sc-results .sc-line')?.scrollIntoView({ block: 'nearest' }),
                )
              }}
            >
              Approvo il testo
            </button>
          ) : (
            <>
              <p className="sc-ok">Approvato · solo in questa simulazione</p>
              {out === 'Studio' ? (
                <div className="sc-line">
                  <button className="sc-main" disabled={offline} onClick={() => send(true)}>
                    Trasferisci al PC
                  </button>
                  {offline && <button onClick={reconnect}>Offline · Ripristina rete</button>}
                  <button onClick={() => copied(true)}>Simula copia</button>
                </div>
              ) : (
                <button className="sc-main" onClick={() => present(true)}>
                  Apri anteprima
                </button>
              )}
              {copy && (
                <p role="status">
                  Copia simulata. Gli appunti del dispositivo possono conservare la cronologia.
                </p>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
