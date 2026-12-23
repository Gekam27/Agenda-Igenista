import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChairSegment } from '../../domain/chair/session'
import type { Visibility } from '../../domain/chair/types'
import { clockTime, errorText, keptInMemory, runAll } from './text'

/** Salvataggio di sicurezza mentre si scrive: ben prima del blocco per inattività (20 minuti). */
const IDLE_SAVE_MS = 30_000

export interface ComposeTarget {
  /** Appunto da correggere; assente = appunto nuovo. */
  segment?: ChairSegment
  visibility: Visibility
  /** Testo di partenza di un appunto nuovo. */
  text?: string
  /** Versione corta: solo il testo ("Ultimo"). */
  quick?: boolean
  hint?: string
}

export interface ComposeActions {
  add(id: string, text: string, visibility: Visibility): Promise<unknown>
  update(id: string, text: string): Promise<unknown>
  setVisibility(id: string, visibility: Visibility): Promise<unknown>
  remove(id: string): Promise<unknown>
  /** Testo che nemmeno il motore ha potuto prendere mentre la pagina si chiudeva (app bloccata, memoria piena). */
  lost(text: string, visibility: Visibility): void
}

/**
 * Scrittura e correzione di un appunto. Se l'app va in background, si blocca o la pagina si chiude, il testo in
 * corso diventa subito un appunto (sempre lo stesso, anche se il salvataggio si ripete).
 */
export function Compose({ target, who, actions, done, cancelRef, removed }: {
  target: ComposeTarget
  who: string
  actions: ComposeActions
  done: () => void
  /** Chiusura senza salvare: restituisce il testo di un appunto nuovo, che la pagina ripropone. */
  cancelRef: { current: () => string }
  removed: () => void
}) {
  const { segment, quick } = target
  const [text, setText] = useState(segment?.text ?? target.text ?? '')
  const [visibility, setVisibility] = useState<Visibility>(target.visibility)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const gone = useRef(false)
  const lost = useRef(actions.lost)
  // `saved` = ciò che il motore ha già; `exists` = l'appunto è già nella seduta.
  const s = useRef({
    id: segment?.id ?? crypto.randomUUID(),
    exists: !!segment,
    saved: { text: segment?.text ?? '', visibility: target.visibility },
    now: { text, visibility },
    settled: false,
    queue: Promise.resolve() as Promise<unknown>,
  })
  useLayoutEffect(() => {
    s.current.now = { text, visibility }
  }, [text, visibility])

  const [save] = useState(() => (confirm: boolean) => {
    const run = async () => {
      const c = s.current
      const next = { text: c.now.text.trim(), visibility: c.now.visibility }
      if (!next.text) return
      try {
        if (!c.exists) await actions.add(c.id, next.text, next.visibility)
        else {
          // Il testo personale non diventa mai clinico, nemmeno per un attimo: prima si chiude, per ultimo si apre.
          const flip = next.visibility !== c.saved.visibility && (() => actions.setVisibility(c.id, next.visibility))
          // Salvare un appunto interrotto senza cambiarlo vale come conferma (regola del motore).
          const text = (next.text !== c.saved.text || confirm) && (() => actions.update(c.id, next.text))
          await runAll((next.visibility === 'personale' ? [flip, text] : [text, flip]).filter((f) => !!f))
        }
      } catch (e) {
        if (keptInMemory(e)) {
          c.exists = true
          c.saved = next
        }
        throw e
      }
      c.exists = true
      c.saved = next
    }
    const p = s.current.queue.then(run, run)
    s.current.queue = p.catch(() => undefined)
    return p
  })

  useLayoutEffect(() => {
    const el = area.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])

  useEffect(() => {
    gone.current = false
    const safe = () => {
      const c = s.current
      if (c.settled || (c.now.text.trim() === c.saved.text && c.now.visibility === c.saved.visibility)) return
      void save(false).catch((e) => {
        // Finché la finestra è aperta il testo è a schermo; dopo resta solo qui.
        if (gone.current && !keptInMemory(e)) lost.current(c.now.text.trim(), c.now.visibility)
      })
    }
    const hidden = () => document.visibilityState === 'hidden' && safe()
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', safe)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', safe)
      gone.current = true
      safe()
    }
  }, [save])
  useEffect(() => {
    if (!text.trim() || (text.trim() === s.current.saved.text && visibility === s.current.saved.visibility)) return
    const t = window.setTimeout(() => void save(false).catch(() => undefined), IDLE_SAVE_MS)
    return () => window.clearTimeout(t)
  }, [text, visibility, save])

  // Annullare riporta la seduta a com'era, anche se nel frattempo è scattato un salvataggio di sicurezza.
  useLayoutEffect(() => {
    cancelRef.current = () => {
      const c = s.current
      c.settled = true
      void c.queue.then(async () => {
        if (!segment) {
          if (c.exists) await actions.remove(c.id)
          return
        }
        const flip = c.saved.visibility !== segment.visibility && (() => actions.setVisibility(c.id, segment.visibility))
        const text = c.saved.text !== segment.text && (() => actions.update(c.id, segment.text))
        await runAll((segment.visibility === 'personale' ? [flip, text] : [text, flip]).filter((f) => !!f))
      }).catch(() => undefined)
      return segment ? '' : c.now.text.trim()
    }
  })

  const submit = async () => {
    if (busy || !text.trim()) return
    setBusy(true)
    try {
      await save(true)
      s.current.settled = true
      done()
    } catch (e) {
      if (keptInMemory(e)) {
        s.current.settled = true
        done()
        return
      }
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <form
      className={quick ? 'sc-fast' : undefined}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <small>
        {who}
        {segment ? ` · ${clockTime(segment.createdAt)}` : ''}
      </small>
      {target.hint && <p role="status">{target.hint}</p>}
      {!quick && (
        <label>
          Destinazione
          <select value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
            <option value="clinico">Nota clinica</option>
            <option value="personale">Solo personale</option>
          </select>
        </label>
      )}
      {visibility === 'personale' && <small>Solo per te, sui tuoi dispositivi. Non entra mai nella nota, nei PDF o nelle condivisioni.</small>}
      <label>
        Appunto
        <textarea
          ref={area}
          data-autofocus
          rows={quick ? 3 : 4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              void submit()
            }
          }}
        />
      </label>
      {segment && segment.rawText !== segment.text && (
        <details>
          <summary>Originale</summary>
          <p>{segment.rawText}</p>
        </details>
      )}
      {segment?.incomplete && <p className="sc-warn">Frase interrotta. Verifica la trascrizione e salva.</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <button type="submit" className="sc-main" disabled={!text.trim() || busy}>
        Salva appunto
      </button>
      {segment && (
        <button
          type="button"
          className="sc-delete"
          disabled={busy}
          onClick={() => {
            s.current.settled = true
            removed()
          }}
        >
          Rimuovi
        </button>
      )}
    </form>
  )
}
