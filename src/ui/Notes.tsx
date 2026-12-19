import { useState, type ReactElement } from 'react'
import { looksTidy, parseNotes, tidyNotes, type NoteSpan } from '../domain/tidyNotes'
import { Sheet, useToast } from './Feedback'
import { Icon } from './Icon'

function Spans({ parts }: { parts: NoteSpan[] }) {
  return <>{parts.map((p, i) => (p.bold ? <strong key={i}>{p.text}</strong> : <span key={i}>{p.text}</span>))}</>
}

/**
 * Mostra le note della seduta: titoli, elenchi puntati e grassetto se sono
 * state riordinate, altrimenti il testo così com'è. Niente HTML dal testo.
 */
export function NotesText({ text, className = '' }: { text: string; className?: string }) {
  if (!looksTidy(text)) return <p className={`pre-line ${className}`.trim()}>{text}</p>
  const blocks = parseNotes(text)
  const out: ReactElement[] = []
  let items: ReactElement[] = []
  const flush = () => {
    if (items.length) out.push(<ul key={`u${out.length}`}>{items}</ul>)
    items = []
  }
  blocks.forEach((b, i) => {
    if (b.kind === 'item') return void items.push(<li key={i}><Spans parts={b.parts} /></li>)
    flush()
    out.push(b.kind === 'heading' ? <p key={i} className="notes-heading">{b.text}</p> : <p key={i}><Spans parts={b.parts} /></p>)
  })
  flush()
  return <div className={`notes-view ${className}`.trim()}>{out}</div>
}

/**
 * Tasto "Sistema le note": riordina in sezioni con elenchi e grassetto,
 * mostra l'anteprima e cambia le note solo se si conferma. Tutto sul telefono.
 */
export function TidyNotesButton({ notes, onApply, big = false }: { notes: string; onApply: (text: string) => void; big?: boolean }) {
  const toast = useToast()
  const [preview, setPreview] = useState<string>()
  const [undo, setUndo] = useState<{ before: string; after: string }>()

  const open = () => {
    const tidy = tidyNotes(notes)
    if (!tidy) return toast('Non c’è niente da sistemare')
    if (tidy === notes.trim()) return toast('Le note sono già in ordine')
    setPreview(tidy)
  }

  return (
    <>
      <div className="row tidy-row">
        <button type="button" className={`btn${big ? ' chair-btn' : ''}`} onClick={open} disabled={!notes.trim()}>
          <Icon name="elenco" size={big ? 24 : 20} /> Sistema le note
        </button>
        {undo && undo.after === notes && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              onApply(undo.before)
              setUndo(undefined)
            }}
          >
            Annulla
          </button>
        )}
      </div>
      {preview && (
        <Sheet title="Note riordinate" onClose={() => setPreview(undefined)}>
          <p className="soft">Controlla prima di usarle. Il riordino avviene solo sul telefono: le note non escono da qui.</p>
          <div className="card">
            <NotesText text={preview} />
          </div>
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setPreview(undefined)}>Lascia com’era</button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setUndo({ before: notes, after: preview })
                onApply(preview)
                setPreview(undefined)
                toast('Note sistemate')
              }}
            >
              Usa questa versione
            </button>
          </div>
        </Sheet>
      )}
    </>
  )
}
