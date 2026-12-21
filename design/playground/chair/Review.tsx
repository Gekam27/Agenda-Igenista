import { useState } from 'react'
import { groups, examples, problems, type Entry, type Group } from './journal'
import { Icon } from '../oggi/Icon'
import { Transfer } from './Transfer'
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
  if (row.text === examples[0][0]) return 'Sensibilità al freddo, settore inferiore.'
  if (row.text === examples[3][0]) return 'Indice di placca: 18%.'
  return row.text
}
const labels = {
  Studio: 'Solo voci cliniche selezionate. Controlla la cartella aperta sul PC.',
  Personale: 'Conserva solo ciò che sei autorizzato a tenere. Simulazione in memoria.',
  Paziente: 'Scegli le sole informazioni da mostrare. Riscrivile con parole semplici.',
  Richiamo: 'Solo indicazioni esplicite. Nessuna prenotazione automatica.',
  Stampa: 'Anteprima su carta. Controlla la stampante e ritira il foglio.',
}
type Result = { selected: string[]; text: string; approved: boolean }
export function Review({
  rows,
  manual,
  back,
  finish,
  date,
  offline,
  reconnect,
}: {
  offline: boolean
  reconnect: () => void
  rows: Entry[]
  manual: boolean
  back: () => void
  finish: () => void
  date: string
}) {
  const [parts, set] = useState(() =>
    rows.map((r, i) => ({
      ...r,
      text: manual ? r.text : clean(r),
      n: i + 1,
      attributed: !r.flag?.includes('Fonte da confermare'),
      include: true,
      issue: problems(rows, r),
      checked: false,
    })),
  )
  const [out, choose] = useState<Destination>()
  const [results, save] = useState<Partial<Record<Destination, Result>>>({})
  const [sending, send] = useState(false)
  const [copy, copied] = useState(false)
  const [show, present] = useState(false)
  const sorted = manual
    ? parts
    : [...parts].sort((a, b) => groups.indexOf(rows[a.n - 1].group) - groups.indexOf(rows[b.n - 1].group))
  const unresolved = parts.filter(
    (x) => x.include && (!x.attributed || (x.issue && !x.checked) || !x.text.trim()),
  )
  function update(id: string, patch: Partial<(typeof parts)[number]>) {
    set((old) => old.map((x) => (x.id === id ? { ...x, checked: false, ...patch } : x)))
    save({})
    copied(false)
  }
  if (!out)
    return (
      <div className="sc-review">
        <div className="sc-heading">
          <button onClick={back}>
            <Icon name="left" />
            Diario
          </button>
          <h2>{manual ? 'Revisione manuale' : 'Rivedi la bozza'}</h2>
        </div>
        <p>
          {manual ? 'Testi in ordine di raccolta.' : 'Riordino AI simulato · raggruppamento per argomento.'}{' '}
          Verifica parole, attribuzioni e misure.
        </p>
        <div className="sc-columns">
          <span>Originali · sola lettura</span>
          <span>Bozza modificabile</span>
        </div>
        {sorted.map((x) => {
          const original = rows[x.n - 1]
          return (
            <section className="sc-pair" key={x.id}>
              <div>
                <small>
                  #{x.n}　{original.time} · {original.source}
                </small>
                <p>{original.original || original.text}</p>
                {original.original && <p>Correzione · {original.text}</p>}
              </div>
              <div>
                <div className="sc-line">
                  <select
                    aria-label={'Sezione ' + x.n}
                    value={x.attributed ? x.group : ''}
                    onChange={(e) => update(x.id, { group: e.target.value as Group, attributed: true })}
                  >
                    {!x.attributed && (
                      <option value="" disabled>
                        Indica la fonte
                      </option>
                    )}
                    {groups
                      .filter(
                        (g) =>
                          !x.flag?.includes('Fonte da confermare') ||
                          g === 'Osservazioni' ||
                          g === 'Riferito dal paziente',
                      )
                      .map((g) => (
                        <option key={g} value={g}>
                          {x.flag?.includes('Fonte da confermare') && g === 'Osservazioni'
                            ? 'Osservazione operatore'
                            : g}
                        </option>
                      ))}
                  </select>
                  <label>
                    <input
                      type="checkbox"
                      checked={x.include}
                      onChange={() => update(x.id, { include: !x.include })}
                    />
                    Includi
                  </label>
                </div>
                {x.include && (
                  <>
                    <textarea
                      aria-label={'Bozza ' + x.n}
                      rows={2}
                      value={x.text}
                      onChange={(e) => update(x.id, { text: e.target.value })}
                    />
                    {x.issue && (
                      <label className="sc-warn">
                        <input
                          type="checkbox"
                          disabled={!x.attributed}
                          checked={x.checked}
                          onChange={() => update(x.id, { checked: !x.checked })}
                        />
                        {x.issue} · Ho verificato
                      </label>
                    )}
                  </>
                )}
              </div>
            </section>
          )
        })}
        <div className="sc-bottom">
          <small>
            {unresolved.length
              ? unresolved.length + (unresolved.length === 1 ? ' voce da verificare' : ' voci da verificare')
              : 'Controlla anche le voci senza segnalazioni.'}
          </small>
          <button
            className="sc-main"
            disabled={!!unresolved.length || !parts.some((x) => x.include)}
            onClick={() => choose('Studio')}
          >
            Approvo la bozza <Icon name="arrow" />
          </button>
        </div>
      </div>
    )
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
    const text = values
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
    return { selected, text, approved: false }
  }
  const result =
    results[out] || build(out === 'Paziente' || out === 'Personale' ? [] : allowed.map((x) => x.id))
  const patch = (r: Result) => {
    save({ ...results, [out]: r })
    copied(false)
  }
  if (sending)
    return (
      <Transfer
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
          <small>Cambiando selezione ricomponi il testo e perdi le modifiche a questa versione.</small>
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
          <textarea
            rows={9}
            aria-label="Testo finale"
            disabled={!result.selected.length}
            value={result.text}
            placeholder="Seleziona le voci da includere"
            onChange={(e) => patch({ ...result, text: e.target.value, approved: false })}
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
