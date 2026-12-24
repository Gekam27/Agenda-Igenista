import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Visit } from '../../data/types'
import { pendingReview } from '../../domain/chair/organize/draft'
import type { ChairComposer } from '../../domain/chair/organize/composer'
import { draftFieldProposals, itemLine } from '../../domain/chair/organize/fields'
import { CLINICAL_SECTIONS, SECTION_ORDER, SECTION_TITLES, type ApprovalStatus, type ChairDraft, type ClinicalSection, type DraftItem, type FieldProposal, type Section } from '../../domain/chair/organize/types'
import { findSegment, segmentUsedServer, type ChairSession } from '../../domain/chair/session'
import { Icon } from '../../ui/Icon'
import { Documents } from './Documents'
import { contradicting, fieldLabel, fieldText, isInterrupted, isNegative, itemIssues, itemLabels, itemsToCheck, notesFromElsewhere, proposalKey, staleConfirmations } from './review'
import { unsavedTexts } from './service'
import { SeatSheet } from './Sheet'
import { clockTime, errorText } from './text'

const codeOf = (e: unknown) => (e as { code?: string } | undefined)?.code

/**
 * Revisione della bozza riorganizzata e approvazione. Ogni comando passa dal ChairComposer: qui non si classifica,
 * non si valida e non si scrive nella visita.
 */
export function Review({ composer, session, visit, status, inVisit, confirmSegment, importNotes, back, finish }: {
  composer: ChairComposer
  session: ChairSession
  visit: Visit
  status: ApprovalStatus | undefined
  /** Esegue in fila con le altre scritture della visita (il sondaggio si salva da solo). */
  inVisit: <T>(fn: () => Promise<T>) => Promise<T>
  /** Conferma il testo di un appunto interrotto lasciandolo com'è. */
  confirmSegment: (id: string) => Promise<void>
  importNotes: () => void
  back: () => void
  finish: () => void
}) {
  const ref = useMemo(() => ({ visitId: visit.id, patientId: visit.patientId }), [visit.id, visit.patientId])
  const closed = session.status === 'chiusa'
  const [draft, setDraft] = useState<ChairDraft>()
  const [steps, setSteps] = useState({ undo: false, redo: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [docs, setDocs] = useState(status?.state === 'approvata' && !status.draftChanged)
  const [selected, setSelected] = useState('')
  const [editing, setEditing] = useState<{ id: string; text: string; section: ClinicalSection }>()
  // "Solo testo": il dato resta nella nota ma non nel campo. Vale per il valore visto, non per uno nuovo.
  const [textOnly, setTextOnly] = useState<ReadonlySet<string>>(new Set())
  const [replaceNotes, setReplaceNotes] = useState('')
  const [amending, setAmending] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const last = useRef<ChairDraft | undefined>(undefined)
  /** Mostra la bozza `next` dopo aver tolto le conferme date a un valore che non è più quello. */
  const show = useCallback(
    async (next: ChairDraft) => {
      let d = next
      for (const f of staleConfirmations(last.current, next, visit.date)) d = await composer.draft.confirmField(ref, d.id, f, false)
      last.current = d
      const all = new Map((await composer.versions(ref)).map((v) => [v.id, v]))
      // Tornare a una bozza nata da altri appunti la renderebbe subito obsoleta: lì "Annulla" si ferma.
      const same = (id: string | undefined) => !!id && all.get(id)?.inputFingerprint === d.inputFingerprint
      if (!alive.current) return
      setDraft(d)
      setSteps({ undo: same(d.parentId), redo: same(d.redoId) })
    },
    [composer, ref, visit.date],
  )

  const queue = useRef<Promise<unknown>>(Promise.resolve())
  /** Un comando per volta. Restituisce true se è riuscito. */
  const run = useCallback(
    (fn: () => Promise<ChairDraft | void>): Promise<boolean> => {
      const job = async () => {
        if (alive.current) setBusy(true)
        try {
          const next = await fn()
          if (next) await show(next)
          if (alive.current) setError('')
          return true
        } catch (e) {
          if (alive.current) setError(errorText(e))
          const code = codeOf(e)
          try {
            if (code === 'bozza-obsoleta') await show(await composer.compose(ref))
            else if (code === 'bozza-non-corrente') {
              const head = await composer.current(ref)
              if (head) await show(head)
            }
          } catch {
            // resta il primo errore
          }
          return false
        } finally {
          if (alive.current) setBusy(false)
        }
      }
      const out = queue.current.then(job, job)
      queue.current = out
      return out
    },
    [composer, ref, show],
  )

  useEffect(() => {
    void run(async () => {
      // Un dato confermato prima di uscire dalla revisione può essere cambiato nel diario: serve il confronto.
      last.current ??= await composer.current(ref)
      return composer.compose(ref)
    })
  }, [run, composer, ref, session])

  // Il testo in correzione entra nella bozza (annullabile) se l'app va in background, si blocca o si torna al diario.
  const typing = useRef(editing)
  /** Com'era la voce aprendo l'editor. */
  const started = useRef(editing)
  useLayoutEffect(() => {
    typing.current = editing
  }, [editing])
  const commitEdit = useCallback(async (): Promise<ChairDraft | undefined> => {
    const e = typing.current
    const head = last.current
    const text = e?.text.trim()
    if (!e || !head || !text) return undefined
    if (e.id === '') {
      const d = await composer.draft.addItem(ref, head.id, { section: e.section, text })
      // Un secondo salvataggio corregge questa voce, non ne aggiunge un'altra.
      const id = d.items.find((i) => !head.items.some((x) => x.id === i.id))!.id
      typing.current = { ...e, id }
      if (alive.current) {
        setEditing((now) => now && { ...now, id })
        setSelected(id)
      }
      return d
    }
    const before = head.items.find((i) => i.id === e.id)
    if (!before) return undefined
    let d = head
    if (text !== itemLine(before)) d = await composer.draft.editItem(ref, d.id, e.id, text)
    if (e.section !== before.section) d = await composer.draft.moveItem(ref, d.id, e.id, e.section)
    return d
  }, [composer, ref])
  useEffect(() => {
    const safe = (leaving: boolean) => {
      const text = typing.current?.text.trim()
      if (!text) return
      void run(commitEdit).then((ok) => {
        if (!ok && leaving) unsavedTexts.add({ id: crypto.randomUUID(), ...ref, text, visibility: 'clinico', code: 'errore-salvataggio' })
      })
    }
    const hidden = () => document.visibilityState === 'hidden' && safe(false)
    const hide = () => safe(false)
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', hide)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', hide)
      safe(true)
    }
  }, [run, commitEdit, ref])

  const labels = useMemo(() => (draft ? itemLabels(draft) : new Map<string, string>()), [draft])
  const items = useMemo(
    () => (draft ? SECTION_ORDER.flatMap((s) => draft.items.filter((i) => i.section === s)) : []),
    [draft],
  )
  useLayoutEffect(() => {
    if (selected) document.getElementById(`rv-${selected}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [selected])

  if (docs) return <Documents composer={composer} visit={visit} back={() => setDocs(false)} finish={finish} />
  if (!draft) {
    return (
      <div className="rv">
        <header>
          <button type="button" onClick={back}><Icon name="back" /> Diario</button>
          <h2>Rivedi la bozza</h2>
        </header>
        {error ? <p className="sc-warn" role="alert">{error}</p> : <p role="status">Riordino gli appunti…</p>}
        {error && <button type="button" onClick={() => void run(() => composer.compose(ref))}>Riprova</button>}
      </div>
    )
  }

  // A seduta chiusa gli appunti non si possono più confermare: contano solo le richieste del motore.
  const live = closed ? undefined : session
  const checks = itemsToCheck(draft, live)
  const required = new Set(pendingReview(draft).map((i) => i.id))
  const proposals = draftFieldProposals(draft, visit.date) as FieldProposal[]
  const checking = new Set(checks.map((i) => i.id))
  const facts = proposals.filter((p) => !p.confirmed && !textOnly.has(proposalKey(p)) && !p.itemIds.some((id) => checking.has(id)))
  const factOf = (i: DraftItem) => facts.find((p) => p.itemIds.includes(i.id))
  const pending = [...items.filter((i) => checking.has(i.id)), ...items.filter((i) => !checking.has(i.id) && factOf(i))]
  const current = items.find((i) => i.id === selected) ?? pending[0]
  const idx = current ? pending.indexOf(current) : -1
  const clinical = items.filter((i) => i.section !== 'personali')
  const personal = items.filter((i) => i.section === 'personali')
  const outside = notesFromElsewhere(visit, session, draft)
  const outsideKey = outside.join('\n')
  const outsideOpen = outside.length > 0 && replaceNotes !== outsideKey
  const ready = !busy && !editing && !pending.length && !outsideOpen && clinical.some((i) => !i.excluded)
  const upToDate = status?.state === 'approvata' && !status.draftChanged && draft.status === 'approvata'

  const command = (fn: () => Promise<ChairDraft>, next = true) =>
    run(fn).then((ok) => {
      if (ok && next && alive.current) setSelected('')
    })
  const verify = async (i: DraftItem) => {
    if (live && isInterrupted(i, live)) {
      // La conferma dell'appunto aggiorna la seduta e la bozza si ricompone: poi si conferma la voce.
      for (const id of new Set(i.sources.map((s) => s.segmentId))) if (findSegment(live, id)?.incomplete) await confirmSegment(id)
    }
    await command(async () => {
      const d = await composer.compose(ref)
      const now = d.items.find((x) => x.id === i.id)
      return now && !now.reviewed && itemIssues(now).length ? composer.draft.confirmItem(ref, d.id, i.id) : d
    })
  }
  const approve = async (reason?: string) => {
    const ok = await run(() =>
      inVisit(async () => {
        await (reason ? composer.amend(ref, draft.id, reason) : composer.approve(ref, draft.id))
        return composer.current(ref)
      }),
    )
    if (!alive.current) return
    setAmending(false)
    if (ok) setDocs(true)
  }

  const row = (i: DraftItem) => {
    const n = labels.get(i.id) ?? '+'
    const text = itemLine(i)
    const issues = [...itemIssues(i), ...(live && isInterrupted(i, live) ? ['Frase interrotta.'] : [])]
    const fact = factOf(i)
    const confirmed = proposals.find((p) => p.confirmed && p.itemIds.includes(i.id))
    const original = i.originalText ?? i.text
    return (
      <div className={`rv-row${current === i ? ' active' : ''}${i.excluded ? ' omitted' : ''}`} id={`rv-${i.id}`} key={i.id}>
        <button type="button" className="rv-text" disabled={!!editing} aria-label={`Originale ${n}`} onClick={() => setSelected(i.id)}>
          <span>#{n}</span>
          <span>
            {isNegative(i) ? <strong>{text}</strong> : text}
            {original && original !== text && <small>Originale · {original}</small>}
            {checking.has(i.id) ? (
              <em>{issues.join(' ') || 'Da verificare.'}</em>
            ) : i.excluded ? (
              <small>Escluso</small>
            ) : fact ? (
              <em>Dato da confermare</em>
            ) : confirmed ? (
              <small>Dato confermato</small>
            ) : i.originalText !== undefined && i.text !== i.originalText ? (
              <small>Modifica manuale</small>
            ) : null}
          </span>
        </button>
        <button type="button" disabled={!!editing || busy} aria-label={`Modifica ${n}`} onClick={() => begin(i)}>
          <Icon name="edit" size={16} />
        </button>
      </div>
    )
  }
  const openEditor = (e: NonNullable<typeof editing>) => {
    started.current = e
    setEditing(e)
  }
  const begin = (i: DraftItem) => {
    setSelected(i.id)
    openEditor({ id: i.id, text: itemLine(i), section: i.section as ClinicalSection })
  }
  const cancelEdit = () => {
    const from = started.current
    // Un salvataggio automatico (app in background) può essere già entrato nella bozza: si torna a prima.
    if (from)
      void run(async () => {
        let d = last.current
        const id = typing.current?.id
        for (let n = 0; d && id && n < 20; n++) {
          const now = d.items.find((i) => i.id === id)
          if (from.id === '' ? !now : !now || (itemLine(now) === from.text && now.section === from.section)) break
          d = await composer.draft.undo(ref)
        }
        return d
      }).then((ok) => {
        if (ok && alive.current) setEditing(undefined)
      })
  }
  const saveEdit = () =>
    void run(commitEdit).then((ok) => {
      if (ok && alive.current) setEditing(undefined)
    })

  const editor = editing && (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        saveEdit()
      }}
    >
      <textarea autoFocus aria-label="Correzione" rows={3} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
      <select aria-label="Sezione" value={editing.section} onChange={(e) => setEditing({ ...editing, section: e.target.value as ClinicalSection })}>
        {CLINICAL_SECTIONS.map((s) => <option key={s} value={s}>{SECTION_TITLES[s]}</option>)}
      </select>
      {draft.items.find((i) => i.id === editing.id)?.proposedField && (
        <small>Per aggiornare anche il campo in cartella, correggi l’appunto nel diario.</small>
      )}
      <div>
        <button type="button" disabled={busy} onClick={cancelEdit}>Annulla</button>
        <button type="submit" disabled={!editing.text.trim() || busy}>Salva modifica</button>
      </div>
    </form>
  )

  const detail = (i: DraftItem) => {
    const n = labels.get(i.id) ?? '+'
    const segment = i.sources[0] && findSegment(session, i.sources[0].segmentId)
    const check = checking.has(i.id)
    const fact = factOf(i)
    const related = contradicting(draft, i)
    const pair = check && related.length === 1 && checking.has(related[0].id) ? related[0] : undefined
    const issues = [...itemIssues(i), ...(live && isInterrupted(i, live) ? ['Frase interrotta. Verifica la trascrizione.'] : [])]
    const candidates = [...new Set(i.flags.flatMap((f) => (f.kind === 'ambiguo' ? (f.candidates ?? []) : [])))].filter((s): s is ClinicalSection => s !== 'personali')
    const inChart = fact && visit[fact.field]
    return (
      <div key={i.id} className="rv-detail">
        {segment ? (
          <>
            <small>
              #{n} · {clockTime(segment.createdAt)} · {segment.source.startsWith('voce') ? 'Voce' : segment.source === 'frase-rapida' ? 'Frase' : 'Testo'}
              {segmentUsedServer(segment) ? ' online' : ''} · Originale
            </small>
            <p>{segment.rawText}</p>
            {segment.rawText !== segment.text && <small>Nel diario · {segment.text}</small>}
          </>
        ) : (
          <small>#{n} · Voce aggiunta in revisione</small>
        )}
        {editor || (
          <>
            {segment && itemLine(i) !== segment.text && <p>Bozza · {itemLine(i)}</p>}
            {check && (
              <em>
                {issues.join(' ') || 'Da verificare.'}
                {related.map((r) => <span key={r.id} style={{ display: 'block' }}>#{labels.get(r.id)} · {r.text}</span>)}
              </em>
            )}
            {fact && (
              <em>
                {fieldLabel(fact.field)} · {fieldText(fact.field, fact.value)}
                {inChart != null && inChart !== '' && String(inChart) !== String(fact.value) && (
                  <span style={{ display: 'block' }}>In cartella ora: {fieldText(fact.field, inChart)}</span>
                )}
              </em>
            )}
            {i.section !== 'personali' && (
              <div className="rv-fix">
                {check ? (
                  pair ? (
                    [i, pair].map((keep) => (
                      <button
                        type="button"
                        key={keep.id}
                        disabled={busy}
                        onClick={() =>
                          void command(async () => {
                            const drop = keep === i ? pair : i
                            const d = await composer.draft.removeItem(ref, draft.id, drop.id)
                            const left = d.items.find((x) => x.id === keep.id)!
                            return pendingReview(d).some((x) => x.id === left.id) ? composer.draft.confirmItem(ref, d.id, left.id) : d
                          })
                        }
                      >
                        Tieni solo #{labels.get(keep.id)}
                      </button>
                    ))
                  ) : candidates.length && required.has(i.id) ? (
                    candidates.map((s) => (
                      <button
                        type="button"
                        key={s}
                        disabled={busy}
                        onClick={() =>
                          void command(async () => {
                            const d = await composer.draft.moveItem(ref, draft.id, i.id, s)
                            return composer.draft.confirmItem(ref, d.id, i.id)
                          })
                        }
                      >
                        {SECTION_TITLES[s]}
                      </button>
                    ))
                  ) : (
                    <button type="button" disabled={busy} onClick={() => void verify(i)}>
                      {i.section === 'da_classificare' ? 'Lascia senza sezione' : 'Verificato'}
                    </button>
                  )
                ) : fact ? (
                  <>
                    <button type="button" disabled={busy} onClick={() => void command(() => composer.draft.confirmField(ref, draft.id, fact.field))}>Confermo il dato</button>
                    <button
                      type="button"
                      onClick={() => {
                        setTextOnly(new Set([...textOnly, proposalKey(fact)]))
                        setSelected('')
                      }}
                    >
                      Solo testo
                    </button>
                  </>
                ) : null}
              </div>
            )}
            {i.section === 'personali' ? (
              <small>Solo per te: non entra nella nota. Si modifica dal diario.</small>
            ) : (
              <div>
                <button type="button" disabled={busy} onClick={() => begin(i)}>{i.section === 'da_classificare' ? 'Scegli la sezione' : 'Modifica'}</button>
                {pair && <button type="button" disabled={busy} onClick={() => void verify(i)}>Conferma #{n}</button>}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void command(() => (i.excluded ? composer.draft.restoreItem(ref, draft.id, i.id) : composer.draft.removeItem(ref, draft.id, i.id)))}
                >
                  {i.excluded ? 'Ripristina' : 'Escludi'}
                </button>
                {idx < 0 && <button type="button" onClick={() => setSelected('')}>{pending.length ? 'Alla verifica' : 'Chiudi fonte'}</button>}
              </div>
            )}
          </>
        )}
      </div>
    )
  }

  const approveButton = upToDate ? (
    <button type="button" className="sc-main" onClick={() => setDocs(true)}>Apri i documenti <Icon name="next" /></button>
  ) : (
    <button type="button" className="sc-main" disabled={!ready} onClick={() => (closed && visit.approvedNote ? setAmending(true) : void approve())}>
      Approvo la nota <Icon name="next" />
    </button>
  )

  return (
    <div className="rv">
      <header>
        <button type="button" onClick={back}><Icon name="back" /> Diario</button>
        <h2>Rivedi la bozza</h2>
        <div>
          <button type="button" aria-label="Annulla modifica" disabled={!steps.undo || !!editing || busy} onClick={() => void command(() => composer.draft.undo(ref))}>
            <Arrow d="M9 4 3 10l6 6M3 10h11a6 6 0 0 1 6 6v3" />
          </button>
          <button type="button" aria-label="Ripeti modifica" disabled={!steps.redo || !!editing || busy} onClick={() => void command(() => composer.draft.redo(ref))}>
            <Arrow d="m15 4 6 6-6 6m6-6H10a6 6 0 0 0-6 6v3" />
          </button>
        </div>
      </header>
      <div className="rv-page">
        <article aria-label="Bozza completa">
          <small>{clinical.length} {clinical.length === 1 ? 'voce' : 'voci'} · Tocca il testo per la fonte</small>
          {SECTION_ORDER.filter((s) => s !== 'personali').map((s: Section) => {
            const rows = clinical.filter((i) => i.section === s)
            return rows.length ? (
              <div key={s}>
                <h3>{SECTION_TITLES[s]}</h3>
                {rows.map(row)}
              </div>
            ) : null
          })}
          <button type="button" className="rv-add" disabled={!!editing || busy} onClick={() => openEditor({ id: '', text: '', section: 'osservazioni' })}>
            <Icon name="plus" size={18} /> Aggiungi una voce
          </button>
          {personal.length > 0 && (
            <section className="sc-personal" aria-label="Solo personali">
              <h3><Icon name="lucchetto" size={18} /> Solo personali</h3>
              <small>Non entrano nella nota che approvi</small>
              {personal.map((i) => <p key={i.id}>{itemLine(i)}</p>)}
            </section>
          )}
        </article>
        <aside className="rv-check" aria-label="Verifiche">
          <div className="rv-nav">
            <h3 aria-live="polite">
              {checks.length ? `${checks.length} da chiarire` : facts.length ? (facts.length === 1 ? '1 dato da confermare' : `${facts.length} dati da confermare`) : 'Verifiche completate'}
            </h3>
            {pending.length > 1 &&
              ([-1, 1] as const).map((step) => (
                <button
                  type="button"
                  key={step}
                  disabled={!!editing}
                  aria-label={step > 0 ? 'Verifica successiva' : 'Verifica precedente'}
                  onClick={() => setSelected(pending[(Math.max(idx, 0) + step + pending.length) % pending.length].id)}
                >
                  <Icon name={step > 0 ? 'next' : 'back'} />
                </button>
              ))}
          </div>
          {error && <p className="sc-warn" role="alert">{error}</p>}
          {editing?.id === '' ? <div className="rv-detail">{editor}</div> : current ? detail(current) : <p>Rileggi il testo completo prima di approvarlo.</p>}
          {outsideOpen && !pending.length && !editing && (
            <div className="rv-detail">
              <em>
                In cartella ci sono note che questa bozza non contiene:
                {outside.map((l, k) => <span key={k} style={{ display: 'block' }}>{l}</span>)}
              </em>
              <div>
                {!closed && <button type="button" onClick={importNotes}>Aggiungi agli appunti</button>}
                <button type="button" onClick={() => setReplaceNotes(outsideKey)}>Sostituisci, restano nella cronologia</button>
              </div>
            </div>
          )}
          {approveButton}
        </aside>
      </div>
      {amending && (
        <SeatSheet title="Rettifica della nota" close={() => setAmending(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const reason = String(new FormData(e.currentTarget).get('motivo') ?? '').trim()
              if (reason) void approve(reason)
            }}
          >
            <p>La seduta è chiusa. La nuova versione sostituisce la nota in cartella; la precedente resta nella cronologia.</p>
            <label>
              Motivo
              <input name="motivo" required maxLength={200} autoComplete="off" />
            </label>
            <button type="submit" className="sc-main" disabled={busy}>Approvo la rettifica</button>
          </form>
        </SeatSheet>
      )}
    </div>
  )
}

function Arrow({ d }: { d: string }) {
  return (
    <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}
