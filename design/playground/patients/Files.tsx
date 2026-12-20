import { useState } from 'react'
import { dateText, kinds, today, type Attachment, type Patient } from './data'
import './files.css'

export function Sample({ file }: { file: Attachment }) {
  const xray = file.kind === 'Radiografia'
  const lower = file.caption.includes('inferiore')
  return (
    <svg viewBox="0 0 160 102" aria-hidden="true" className={'study ' + file.kind}>
      {file.kind === 'Documento' ? (
        <g fill="currentColor">
          <rect x="48" y="10" width="64" height="82" fill="#fffffa" stroke="currentColor" />
          <rect x="56" y="21" width="23" height="4" />
          {[43, 48, 38, 47, 32, 41].map((w, i) => (
            <rect key={i} x="56" y={38 + i * 6} width={w} height="1" />
          ))}
        </g>
      ) : file.kind === 'Profilo' ? (
        <g fill="currentColor">
          <circle cx="80" cy="36" r="18" />
          <path d="M43 89 Q80 22 117 89Z" />
        </g>
      ) : xray ? (
        <g fill="none" stroke="#bfd3d7" strokeWidth="1.4">
          {[-1, 1].map((s) => (
            <g key={s} transform={'translate(80 51) scale(1 ' + s + ')'}>
              {Array.from({ length: 10 }, (_, i) => (
                <path
                  key={i}
                  transform={'translate(' + (i - 4.5) * 13 + ' ' + (3 - Math.abs(i - 4.5) * 1.5) + ')'}
                  d="M-5 5Q-6 -1 0 0Q6 -1 5 5L4 29L0 17L-4 29Z"
                />
              ))}
            </g>
          ))}
        </g>
      ) : (
        <g transform={lower ? 'translate(160 102) rotate(180)' : undefined}>
          <path
            d="M38 85Q25 -7 80 7Q135 -7 122 85"
            fill="none"
            stroke="#c9958b"
            strokeWidth="20"
            transform="translate(0 6)"
          />
          {Array.from({ length: 14 }, (_, i) => {
            const a = (i / 13) * Math.PI * 1.35 - 0.55
            return (
              <rect
                key={i}
                x="-7"
                y="-9"
                width="14"
                height="18"
                rx="5"
                transform={
                  'translate(' +
                  (80 + 45 * Math.cos(a)) +
                  ' ' +
                  (62 - 49 * Math.sin(a)) +
                  ') rotate(' +
                  (90 - (a * 180) / Math.PI) +
                  ')'
                }
                fill="#fffdf5"
                stroke="#a58075"
              />
            )
          })}
        </g>
      )}
    </svg>
  )
}
export function Files({ p, update }: { p: Patient; update: (p: Patient) => void }) {
  const [kind, filter] = useState('')
  const [file, select] = useState<Attachment>()
  const [adding, add] = useState(false)
  const [confirm, ask] = useState(false)
  const [pending, set] = useState<number[]>([])
  const [message, tell] = useState('')
  const examples = ['Arcata superiore', 'Arcata inferiore', 'Panoramica', 'Referto', 'Profilo'].map(
    (caption, i) => ({ kind: kinds[[0, 0, 1, 2, 3][i]], caption, date: today }),
  )
  const shown = p.files.filter((f) => !kind || f.kind === kind).sort((a, b) => b.date.localeCompare(a.date))
  function back() {
    select(undefined)
    add(false)
    ask(false)
    set([])
    tell('')
  }
  function save() {
    if (adding) {
      const files = pending.map((i) => ({ ...examples[i], id: crypto.randomUUID() }))
      update({ ...p, files: [...files, ...p.files] })
      filter('')
      back()
      tell(files.length + ' elementi aggiunti')
    } else if (file) {
      update({ ...p, files: p.files.map((f) => (f.id === file.id ? file : f)) })
      back()
      tell('Didascalia salvata')
    }
  }
  return (
    <div className="file-browser">
      <small>Illustrazioni di fantasia · Nessun file reale</small>
      {file || adding ? (
        <button onClick={back}>← Torna agli allegati</button>
      ) : (
        <div className="file-bar">
          <select
            aria-label="Tipo di allegato"
            value={kind}
            onChange={(e) => {
              filter(e.target.value)
              tell('')
            }}
          >
            <option value="">Tutti ({p.files.length})</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k} ({p.files.filter((f) => f.kind === k).length})
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              add(true)
              tell('')
            }}
          >
            + Aggiungi
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {file ? (
        <div className="file-detail">
          <Sample file={file} />
          <small>
            {file.kind} · {dateText(file.date)}
          </small>
          {confirm ? (
            <>
              <p>Eliminare questo allegato dalla simulazione?</p>
              <button
                className="remove-file"
                onClick={() => {
                  update({
                    ...p,
                    profile: p.profile === file.id ? undefined : p.profile,
                    files: p.files.filter((f) => f.id !== file.id),
                  })
                  back()
                  tell('Allegato eliminato')
                }}
              >
                Conferma eliminazione
              </button>
              <button onClick={() => ask(false)}>Annulla</button>
            </>
          ) : (
            <>
              <label>
                Didascalia
                <input value={file.caption} onChange={(e) => select({ ...file, caption: e.target.value })} />
              </label>
              <button className="primary" onClick={save}>
                Salva didascalia
              </button>
              {file.kind === 'Profilo' && (
                <button
                  aria-pressed={p.profile === file.id}
                  onClick={() => update({ ...p, profile: p.profile === file.id ? undefined : file.id })}
                >
                  {p.profile === file.id ? 'Rimuovi dal profilo' : 'Usa come foto profilo'}
                </button>
              )}
              <button className="remove-file" onClick={() => ask(true)}>
                Elimina allegato
              </button>
            </>
          )}
        </div>
      ) : adding ? (
        <>
          <p>Scegli uno o più esempi</p>
          <div className="file-grid">
            {examples.map((f, i) => (
              <button
                key={i}
                aria-pressed={pending.includes(i)}
                onClick={() => set(pending.includes(i) ? pending.filter((n) => n !== i) : [...pending, i])}
              >
                <Sample file={{ ...f, id: String(i) }} />
                {pending.includes(i) ? '✓ ' : ''}
                {f.caption}
              </button>
            ))}
          </div>
          <button disabled={!pending.length} className="primary" onClick={save}>
            Aggiungi selezione ({pending.length})
          </button>
        </>
      ) : shown.length ? (
        <div className="file-grid">
          {shown.map((f) => (
            <button
              key={f.id}
              onClick={() => {
                select(f)
                tell('')
              }}
            >
              <Sample file={f} />
              {f.caption || f.kind}
              <small>
                {dateText(f.date)}
                {p.profile === f.id ? ' · Profilo' : ''}
              </small>
            </button>
          ))}
        </div>
      ) : (
        <p>Nessun allegato in questa categoria.</p>
      )}
    </div>
  )
}
