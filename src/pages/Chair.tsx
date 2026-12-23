import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import { DEFAULT_CHAIR_TEMPLATES, type Visit } from '../data/types'
import { ageAt, formatDate, today } from '../domain/dates'
import { hasPerioData, perioSummary } from '../domain/perio'
import { fullName } from '../domain/patients'
import { Sheet, useToast } from '../ui/Feedback'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { PerioEditor } from '../ui/perio/PerioEditor'
import { onlineDictationAllowed, setOnlineDictation, useDictation } from '../ui/useDictation'
import { holdForChair } from '../platform/activity'
import { NotesText, TidyNotesButton } from '../ui/Notes'
import { looksTidy } from '../domain/tidyNotes'

const ACK_KEY = 'dettatura-locale-avviso-letto'

/** Tiene lo schermo acceso finché la pagina è aperta (dove il telefono lo permette). */
function useWakeLock() {
  useEffect(() => {
    let lock: { release(): Promise<void> } | undefined
    let stopped = false
    const nav = navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }
    const get = () => {
      if (!nav.wakeLock || document.visibilityState !== 'visible') return
      nav.wakeLock.request('screen').then((l) => {
        if (stopped) l.release()
        else lock = l
      }, () => {})
    }
    get()
    document.addEventListener('visibilitychange', get)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', get)
      lock?.release().catch(() => {})
    }
  }, [])
}

/** Aggiunge un risultato della dettatura in coda alle note (con uno spazio se serve). */
function appendDictated(notes: string, text: string): string {
  return notes && !/[\s\n]$/.test(notes) ? `${notes} ${text}` : notes + text
}

/** Aggiunge una frase alle note, su una riga nuova. */
function appendLine(notes: string, line: string): string {
  const t = notes.trimEnd()
  if (!t) return line
  return /[.\n]$/.test(t) ? `${t}\n${line}` : `${t}.\n${line}`
}

/**
 * Modalità "in poltrona": schermata per la seduta in corso, leggibile a
 * distanza e usabile coi guanti. Le note si salvano da sole mentre si scrive,
 * così un blocco automatico dell'app non fa perdere niente.
 */
export function Chair() {
  const { id: patientId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const apptId = params.get('appt') ?? undefined
  // Seduta senza appuntamento: dopo il primo salvataggio l'id della visita va nell'indirizzo,
  // così dopo un blocco automatico (o una ricarica) si riapre la stessa seduta e non una vuota.
  const visitId = params.get('visita') ?? undefined
  const navigate = useNavigate()
  const toast = useToast()
  useWakeLock()
  const [showAllTemplates, setShowAllTemplates] = useState(false)
  // Seduta in corso: niente blocco per inattività prima di 20 minuti.
  useEffect(() => holdForChair(), [])

  useEffect(() => {
    document.body.classList.add('chair-on')
    return () => document.body.classList.remove('chair-on')
  }, [])

  const { data } = useQuery(async () => {
    const [patient, appt, settings] = await Promise.all([
      store.patients.get(patientId),
      apptId ? store.appointments.get(apptId) : Promise.resolve(undefined),
      store.settings.get(),
    ])
    const existing = apptId
      ? await store.visits.byAppointment(apptId)
      : visitId
        ? await store.visits.get(visitId).then((v) => (v?.patientId === patientId ? v : undefined))
        : undefined
    const date = appt?.date ?? today()
    const all = await store.visits.byPatient(patientId)
    const last = all.find((v) => v.date < date && v.id !== existing?.id)
    const lastPerio = all.find((v) => v.date < date && v.id !== existing?.id && hasPerioData(v.perio))
    const treatment = appt ? await store.treatmentTypes.get(appt.treatmentTypeId) : undefined
    return { patient, appt, settings, existing, last, lastPerio, treatment }
  }, [patientId, apptId, visitId])

  const [form, setForm] = useState<Partial<Visit>>()
  const [dirty, setDirty] = useState(false)
  const [panel, setPanel] = useState<'note' | 'sondaggio'>('note')
  const [editTemplates, setEditTemplates] = useState(false)
  const [askDictation, setAskDictation] = useState(false)
  const savedId = useRef<string | undefined>(undefined)
  // updatedAt dell'ultima versione salvata da qui: se intanto ne arriva una da un altro dispositivo, lo store la conserva.
  const savedAt = useRef<string | undefined>(undefined)
  const [saved, setSaved] = useState(false)
  const [myTemplates, setMyTemplates] = useState<string[]>()

  useEffect(() => {
    if (!data || form) return
    const { existing, appt, patient } = data
    savedId.current = existing?.id
    setSaved(!!existing)
    setForm(
      existing ?? {
        patientId,
        appointmentId: appt?.id,
        date: appt?.date ?? today(),
        studioId: appt?.studioId ?? patient?.studioIds[0],
        treatmentTypeId: appt?.treatmentTypeId,
        notes: '',
      },
    )
  }, [data, form, patientId])

  // Conta le modifiche: un salvataggio finito non deve «pulire» quelle fatte mentre salvava.
  const edits = useRef(0)
  const upd = useCallback((p: Partial<Visit>) => {
    edits.current++
    setForm((f) => ({ ...f, ...p }))
    setDirty(true)
  }, [])

  // I salvataggi vanno in fila: così il primo crea la visita e i successivi la aggiornano.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  // Modifiche già messe in fila per il salvataggio, e pagina ancora aperta (per il salvataggio allo smontaggio).
  const queuedEdits = useRef(0)
  const alive = useRef(true)
  // L'indirizzo completo di questa seduta: la stessa scheda riaperta da un appuntamento è un'altra seduta.
  const here = useRef(window.location.hash)
  useEffect(() => {
    if (alive.current) here.current = window.location.hash
  })
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const persist = useCallback((f: Partial<Visit>) => {
    queuedEdits.current = edits.current
    const run = queue.current.catch(() => {}).then(async () => {
      const v = await store.visits.save({ ...(f as Visit), id: savedId.current ?? f.id, updatedAt: savedAt.current ?? f.updatedAt, notes: f.notes ?? '', perio: hasPerioData(f.perio) ? f.perio : undefined })
      // Smontata la pagina (salvataggio allo smontaggio) l'indirizzo non va più toccato: è già un'altra pagina.
      // Ma se la pagina è sparita per il blocco dell'app l'indirizzo è ancora questo: va aggiornato, altrimenti
      // allo sblocco si aprirebbe una seduta vuota e nascerebbe una seconda visita.
      if (!savedId.current && !apptId && (alive.current || window.location.hash === here.current)) setParams({ visita: v.id }, { replace: true })
      savedId.current = v.id
      savedAt.current = v.updatedAt
      setSaved(true)
      return v
    })
    queue.current = run
    return run
  }, [apptId, setParams])

  // Se l'app va in background (telefono bloccato, altra app) si salva subito:
  // in background i timer si fermano e dopo 1 minuto l'app si blocca.
  const latest = useRef({ form, dirty })
  useEffect(() => {
    latest.current = { form, dirty }
  }, [form, dirty])
  // Revisione finale #3: prima di salvare, le ultime parole della dettatura (anche l'intermedio, come
  // incompleto) vanno nelle note in modo sincrono; il ref è assegnato dopo useDictation, più sotto.
  const flushDictation = useRef<() => void>(() => {})
  useEffect(() => {
    const flush = (e: Event) => {
      if (e.type === 'pagehide' || document.visibilityState === 'hidden') flushDictation.current()
      const { form: f, dirty: d } = latest.current
      if ((e.type === 'pagehide' || document.visibilityState === 'hidden') && f && d) {
        const at = edits.current
        persist(f).then(() => { if (edits.current === at) setDirty(false) }, () => {})
      }
    }
    document.addEventListener('visibilitychange', flush)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', flush)
      window.removeEventListener('pagehide', flush)
    }
  }, [persist])

  // Salvataggio automatico 1,5 s dopo l'ultima modifica.
  useEffect(() => {
    if (!dirty || !form) return
    const t = window.setTimeout(() => {
      const at = edits.current
      persist(form).then(() => { if (edits.current === at) setDirty(false) }, () => {})
    }, 1500)
    return () => window.clearTimeout(t)
  }, [form, dirty, persist])

  const dict = useDictation(useCallback((text: string) => {
    edits.current++
    // Subito anche in `latest`: i salvataggi che non aspettano il prossimo disegno (pagehide, app in background,
    // smontaggio) devono già vedere queste parole (C9, revisione finale #3/#7).
    const cur = latest.current
    if (cur.form) latest.current = { form: { ...cur.form, notes: appendDictated(cur.form.notes ?? '', text) }, dirty: true }
    setForm((f) => ({ ...f, notes: appendDictated(f?.notes ?? '', text) }))
    setDirty(true)
  }, []))
  useEffect(() => {
    flushDictation.current = dict.flushNow
  }, [dict.flushNow])

  // Smontaggio senza "Esci" (gesto indietro del telefono): la pulizia di useDictation, che viene prima di questa,
  // ha già consegnato le ultime parole; qui si salva ciò che non è ancora in fila per il salvataggio.
  const persistRef = useRef(persist)
  useEffect(() => {
    persistRef.current = persist
  }, [persist])
  useEffect(
    () => () => {
      const { form: f, dirty: d } = latest.current
      if (f && d && edits.current !== queuedEdits.current) void persistRef.current(f).catch(() => {})
    },
    [],
  )

  const finish = useAsyncAction(async () => {
    if (!form) return
    await dict.stop() // C9: gli ultimi risultati della dettatura arrivano nelle note prima di salvare
    await persist(latest.current.form ?? form)
    if (form.appointmentId) await store.appointments.setStatus(form.appointmentId, 'fatto')
    toast('Seduta salvata')
    navigate(-1)
  })

  const exit = async () => {
    await dict.stop() // C9: come sopra
    const { form: f, dirty: d } = latest.current
    if (f && d) await persist(f)
    navigate(-1)
  }

  const notesRef = useRef<HTMLTextAreaElement>(null)
  const [keyboardTip, setKeyboardTip] = useState(false)
  const [askOnline, setAskOnline] = useState(false)
  const [online, setOnline] = useState(onlineDictationAllowed)

  // Note già riordinate: si mostrano in ordine (titoli, elenchi, grassetto); "Modifica" riapre il testo.
  const [editNotes, setEditNotes] = useState(false)

  const openKeyboard = () => {
    // Il campo di testo deve esistere subito, dentro il tocco, perché iOS apra la tastiera.
    flushSync(() => setEditNotes(true))
    const el = notesRef.current
    if (el) {
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    }
    setKeyboardTip(true)
  }

  const startDictation = () => {
    if (dict.listening) return dict.stop()
    // iPhone/iPad (Safari) non sa riconoscere la voce solo sul telefono dentro una pagina web:
    // si apre subito la tastiera sulle note, il cui microfono (dettatura di iOS) lavora sul telefono.
    // Il focus deve avvenire qui, dentro il tocco, altrimenti iOS non mostra la tastiera.
    if (!dict.supported) {
      // Safari su iPhone: la sua dettatura passa dai server Apple, quindi solo col consenso.
      if (dict.onlinePossible && online) return void dict.start()
      if (dict.onlinePossible) return setAskOnline(true)
      return openKeyboard()
    }
    if (!localStorage.getItem(ACK_KEY)) return setAskDictation(true)
    dict.start()
  }

  if (!data || !form) return <main className="page chair" aria-busy="true" />
  const { patient, appt, settings, last, lastPerio, treatment } = data
  const templates = myTemplates ?? settings.chairTemplates ?? DEFAULT_CHAIR_TEMPLATES
  const step = (key: 'plaqueIndex' | 'bleedingIndex', d: number) => upd({ [key]: Math.max(0, Math.min(100, (form[key] ?? 0) + d)) })

  return (
    <main className="page chair">
      <div className="chair-top">
        <button type="button" className="btn chair-btn" onClick={exit}><Icon name="back" size={24} /> Esci</button>
        <span className="chair-saved small" aria-live="polite">{dirty ? 'Salvo…' : saved ? 'Salvato' : ''}</span>
      </div>

      <header>
        <h1 className="chair-name">{patient ? fullName(patient) : 'Paziente'}</h1>
        <p className="chair-meta">
          {[patient?.birthDate ? `${ageAt(patient.birthDate, form.date ?? today())} anni` : '', treatment?.name, appt?.time].filter(Boolean).join(' · ')}
        </p>
      </header>

      {(patient?.allergies || patient?.medicalNotes) && (
        <div className="chair-alert" role="alert">
          <Icon name="alert" size={28} />
          <div>
            {patient.allergies && <p><strong>Allergie:</strong> {patient.allergies}</p>}
            {patient.medicalNotes && <p>{patient.medicalNotes}</p>}
          </div>
        </div>
      )}

      {last && (
        <section className="chair-box">
          <p className="chair-label">Volta scorsa · {formatDate(last.date)}</p>
          {last.notes && <NotesText text={last.notes} />}
          {last.nextTime && <p className="chair-todo">Da fare oggi: {last.nextTime}</p>}
          {hasPerioData(last.perio) && <p className="chair-soft">Sondaggio: {perioSummary(last.perio)}</p>}
        </section>
      )}

      <div className="chair-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={panel === 'note'} className={`btn chair-btn ${panel === 'note' ? 'btn-dark' : ''}`} onClick={() => setPanel('note')}>
          <Icon name="nota" size={24} /> Note
        </button>
        <button type="button" role="tab" aria-selected={panel === 'sondaggio'} className={`btn chair-btn ${panel === 'sondaggio' ? 'btn-dark' : ''}`} onClick={() => setPanel('sondaggio')}>
          <Icon name="parodontale" size={24} /> Sondaggio
        </button>
      </div>

      {panel === 'note' ? (
        <>
          <button type="button" className={`btn chair-mic${dict.listening ? ' on' : ''}`} onClick={startDictation} aria-pressed={dict.listening}>
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
            </svg>
            {dict.preparing ? 'Scarico l’italiano sul telefono…' : dict.listening ? 'Sto ascoltando… tocca per fermare' : 'Detta le note'}
          </button>
          {online && !dict.supported && (
            <p className="soft chair-soft">
              Dettatura di Safari: l’audio passa dai server Apple.{' '}
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  dict.stop()
                  setOnlineDictation(false)
                  setOnline(false)
                }}
              >
                Spegni
              </button>
            </p>
          )}
          {keyboardTip && !dict.supported && !online && (
            <p className="soft chair-soft" role="status">
              Tocca il microfono in basso sulla tastiera e parla: la dettatura di iPhone lavora sul telefono. Di’ “punto”, “virgola”, “a capo”.
            </p>
          )}
          {dict.listening && dict.interim && <p className="chair-interim">{dict.interim}</p>}
          {dict.error && <p className="error-text chair-soft">{dict.error}</p>}

          {looksTidy(form.notes ?? '') && !editNotes ? (
            <div className="card stack-sm">
              <NotesText text={form.notes ?? ''} className="chair-notes-view" />
              <button type="button" className="btn btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setEditNotes(true)}>
                <Icon name="nota" size={20} /> Modifica il testo
              </button>
            </div>
          ) : (
            <textarea
              ref={notesRef}
              className="input chair-notes"
              rows={6}
              value={form.notes ?? ''}
              onChange={(e) => upd({ notes: e.target.value })}
              placeholder="Note della seduta"
              aria-label="Note della seduta"
            />
          )}
          <TidyNotesButton
            big
            notes={form.notes ?? ''}
            notesHistory={form.notesHistory}
            onApply={(next) => {
              upd(next)
              setEditNotes(false)
            }}
          />

          <div className="row-between">
            <p className="chair-label">Frasi rapide</p>
            <button type="button" className="btn btn-ghost" onClick={() => setEditTemplates(true)}>Modifica</button>
          </div>
          <div className="chair-templates">
            {(showAllTemplates ? templates : templates.slice(0, 6)).map((t) => (
              <button key={t} type="button" className="btn chair-template" onClick={() => upd({ notes: appendLine(form.notes ?? '', t) })}>
                {t}
              </button>
            ))}
          </div>
          {templates.length > 6 && (
            <button type="button" className="btn btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setShowAllTemplates((x) => !x)}>
              {showAllTemplates ? 'Meno frasi' : `Altre (${templates.length - 6})`}
            </button>
          )}

          <div className="chair-steppers">
            {([['plaqueIndex', 'Placca'], ['bleedingIndex', 'Sanguinamento']] as const).map(([k, label]) => (
              <div key={k} className="chair-stepper">
                <p className="chair-label">{label}</p>
                <div className="row">
                  <button type="button" className="btn chair-step" onClick={() => step(k, -5)} aria-label={`${label} meno 5`}>−</button>
                  <span className="chair-value">{form[k] ?? 0}%</span>
                  <button type="button" className="btn chair-step" onClick={() => step(k, 5)} aria-label={`${label} più 5`}>+</button>
                </div>
              </div>
            ))}
          </div>

          <label className="field">
            <span className="chair-label">Da ricordare la prossima volta</span>
            <input className="input chair-input" value={form.nextTime ?? ''} onChange={(e) => upd({ nextTime: e.target.value || undefined })} />
          </label>
        </>
      ) : (
        <PerioEditor
          big
          chart={form.perio}
          previous={lastPerio?.perio}
          previousLabel={lastPerio ? formatDate(lastPerio.date) : undefined}
          onChange={(perio) => upd({ perio })}
        />
      )}

      {finish.error && <p className="error-text">{finish.error}</p>}
      <button type="button" className="btn btn-primary chair-finish" onClick={() => finish.run()} disabled={finish.busy}>
        <Icon name="fatto" size={26} /> {appt && appt.status !== 'fatto' ? 'Fine seduta' : 'Salva ed esci'}
      </button>

      {askDictation && (
        <Sheet title="Prima di dettare" onClose={() => setAskDictation(false)}>
          <p>La dettatura funziona solo sul telefono: l’audio non esce mai dal dispositivo. La prima volta il browser può scaricare il pacchetto per l’italiano.</p>
          <p className="soft">Se il tuo browser non sa riconoscere la voce senza internet, la dettatura resta spenta e ti diciamo di usare il microfono della tastiera. Non dettare comunque nome, cognome o altri dati che identificano il paziente: sono già nella scheda.</p>
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => {
              localStorage.setItem(ACK_KEY, '1')
              setAskDictation(false)
              dict.start()
            }}
          >
            Ho capito, inizia a dettare
          </button>
        </Sheet>
      )}

      {askOnline && (
        <Sheet title="Dettare con Safari?" onClose={() => setAskOnline(false)}>
          <p>Su iPhone Safari non sa trascrivere la voce solo sul telefono. Se accendi la sua dettatura, l’audio delle note viene inviato ai server di Apple per diventare testo.</p>
          <p className="soft">
            Sono dati sanitari dei tuoi pazienti: non dire mai nome, cognome o altri dati che li identificano. L’alternativa che resta sul telefono è il microfono della tastiera. Puoi spegnere la dettatura di Safari quando vuoi, dalla poltrona.
          </p>
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => {
              setOnlineDictation(true)
              setOnline(true)
              setAskOnline(false)
              localStorage.setItem(ACK_KEY, '1')
              void dict.start()
            }}
          >
            Accetto, detta con Safari
          </button>
          <button
            type="button"
            className="btn btn-block"
            onClick={() => {
              setAskOnline(false)
              openKeyboard()
            }}
          >
            Uso il microfono della tastiera
          </button>
        </Sheet>
      )}

      {editTemplates && (
        <TemplatesSheet
          value={templates}
          onClose={() => setEditTemplates(false)}
          onSave={async (list) => {
            await store.settings.save({ ...settings, chairTemplates: list })
            setMyTemplates(list)
            setEditTemplates(false)
            toast('Frasi rapide salvate')
          }}
        />
      )}
    </main>
  )
}

function TemplatesSheet({ value, onClose, onSave }: { value: string[]; onClose: () => void; onSave: (list: string[]) => void }) {
  const [text, setText] = useState(value.join('\n'))
  return (
    <Sheet title="Frasi rapide" onClose={onClose}>
      <p className="soft small">Una frase per riga. Non scrivere dati dei pazienti: le frasi non sono cifrate.</p>
      <textarea className="input" rows={12} value={text} onChange={(e) => setText(e.target.value)} aria-label="Frasi rapide, una per riga" />
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => setText(DEFAULT_CHAIR_TEMPLATES.join('\n'))}>Ripristina</button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onSave(text.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 40))}
        >
          Salva
        </button>
      </div>
    </Sheet>
  )
}
