import { useState, type ReactElement } from 'react'
import { looksTidy, parseNotes, tidyNotesReport, type NoteSpan, type TidyWarning } from '../domain/tidyNotes'
import { applyTidy, canUndoTidy, undoTidy } from '../domain/notesHistory'
import type { NotesHistoryEntry } from '../data/types'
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
 * Il testo di prima resta salvato nella visita (notesHistory): "Annulla" funziona anche
 * dopo una ricarica, finché le note sono ancora quelle uscite dal riordino.
 */
export function TidyNotesButton({
  notes,
  notesHistory,
  onApply,
  big = false,
}: {
  notes: string
  notesHistory?: NotesHistoryEntry[]
  onApply: (next: { notes: string; notesHistory: NotesHistoryEntry[] }) => void
  big?: boolean
}) {
  const toast = useToast()
  const [preview, setPreview] = useState<{ text: string; warnings: TidyWarning[] }>()
  const doc = { notes, notesHistory }

  const open = () => {
    const report = tidyNotesReport(notes)
    if (!report.text) return toast('Non c’è niente da sistemare')
    // già in ordine ma con dubbi (contraddizioni, correzioni…): si mostrano comunque, nella stessa anteprima
    if (report.text === notes.trim() && !report.warnings.length) return toast('Le note sono già in ordine')
    setPreview(report)
  }

  return (
    <>
      <div className="row tidy-row">
        <button type="button" className={`btn${big ? ' chair-btn' : ''}`} onClick={open} disabled={!notes.trim()}>
          <Icon name="elenco" size={big ? 24 : 20} /> Sistema le note
        </button>
        {canUndoTidy(doc) && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              const back = undoTidy(doc)
              if (back) onApply(back)
            }}
          >
            Annulla
          </button>
        )}
      </div>
      {preview && (
        <Sheet title="Note riordinate" onClose={() => setPreview(undefined)}>
          <p className="soft">Controlla prima di usarle. Il riordino avviene solo sul telefono: le note non escono da qui.</p>
          {preview.warnings.map((w, i) => (
            <p key={i} className="soft">{w.message} {w.lines.map((l) => `“${l}”`).join(' · ')}</p>
          ))}
          <div className="card">
            <NotesText text={preview.text} />
          </div>
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setPreview(undefined)}>Lascia com’era</button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setPreview(undefined)
                // testo invariato (anteprima aperta solo per gli avvisi): niente da salvare né da aggiungere alla storia
                if (preview.text === notes.trim()) return toast('Le note sono già in ordine')
                onApply(applyTidy(doc, preview.text, new Date()))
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
