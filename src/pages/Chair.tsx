import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { store } from '../data'
import {
  DEFAULT_CHAIR_TEMPLATES,
  type Appointment,
  type Patient,
  type PerioChart,
  type Settings,
  type Studio,
  type TreatmentType,
  type Visit,
} from '../data/types'
import type { ApprovalStatus } from '../domain/chair/organize/types'
import { activeSegments, isClinical, segmentUsedServer, type ChairSegment, type ChairSession } from '../domain/chair/session'
import { KEYBOARD_HINT } from '../domain/chair/dictation'
import type { DictationResult, SegmentSource, Visibility } from '../domain/chair/types'
import { displayTime, formatDate, formatMonth, today } from '../domain/dates'
import { fullName } from '../domain/patients'
import { hasPerioData, perioSummary } from '../domain/perio'
import { holdForChair } from '../platform/activity'
import { Avatar } from '../ui/Avatar'
import { useToast } from '../ui/Feedback'
import { useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { NotesText } from '../ui/Notes'
import { PerioEditor } from '../ui/perio/PerioEditor'
import { onlineDictationAllowed, setOnlineDictation, useDictation } from '../ui/useDictation'
import { Compose, type ComposeTarget } from './chair/Compose'
import { ChangePatient, FreeSeat, Phrases, ResumeOthers } from './chair/Panels'
import { diaryFlags, notesFromElsewhere } from './chair/review'
import { Review } from './chair/Review'
import { deliver, openChair, unsavedTexts, type ChairTools } from './chair/service'
import { SeatSheet } from './chair/Sheet'
import { clockTime, errorText, keptInMemory, runAll } from './chair/text'
import './chair/chair.css'

const ACK_KEY = 'dettatura-locale-avviso-letto'
const HOLD_KEY = 'poltrona-tieni-premuto'
const PERIO_SAVE_MS = 700
/** Visita e seduta create dallo stesso primo appunto. */
const BORN_TOGETHER_MS = 10_000
/** Sotto questa durata la pressione è un tocco accidentale: niente appunto. */
const HOLD_MS = 350

const SOURCE: Record<SegmentSource, string> = {
  'voce-locale': 'Voce',
  'voce-online': 'Voce online',
  tastiera: 'Testo',
  'frase-rapida': 'Frase',
}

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

/**
 * Modalità "in poltrona" (Nordic Clinical): diario di seduta, revisione e approvazione della nota.
 * Gli appunti vivono nella seduta locale cifrata; la cartella (`Visit.notes`) cambia solo con l'approvazione.
 * Il sondaggio parodontale è un dato della visita e si salva da solo.
 */
export function Chair() {
  const { id: patientId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const apptId = params.get('appt') ?? undefined
  // Seduta senza appuntamento: al primo appunto l'id della visita va nell'indirizzo, così dopo un blocco o una
  // ricarica si riapre la stessa seduta. L'id messo da qui non deve rimontare la schermata.
  const visitParam = params.get('visita') ?? undefined
  const [ownVisit, setOwnVisit] = useState<string>()

  useWakeLock()
  // Seduta in corso: niente blocco per inattività prima di 20 minuti.
  useEffect(() => holdForChair(), [])
  useEffect(() => {
    document.body.classList.add('chair-on')
    return () => document.body.classList.remove('chair-on')
  }, [])

  const { data, error } = useQuery(async () => {
    const tools = await openChair()
    const m = tools.cp.manager
    const [patient, appt, settings, studios, treatments, all] = await Promise.all([
      store.patients.get(patientId),
      apptId ? store.appointments.get(apptId) : undefined,
      store.settings.get(),
      store.studios.list({ includeArchived: true }),
      store.treatmentTypes.list({ includeArchived: true }),
      store.visits.byPatient(patientId),
    ])
    const own = appt?.patientId === patientId ? appt : undefined
    const wanted = apptId ? await store.visits.byAppointment(apptId) : visitParam ? await store.visits.get(visitParam) : undefined
    const visit = wanted?.patientId === patientId ? wanted : undefined
    const byVisit = !apptId && visit?.appointmentId ? await store.appointments.get(visit.appointmentId) : undefined
    const linked = byVisit?.patientId === patientId ? byVisit : undefined
    const session = visit ? await m.get(visit.id) : undefined
    const open = apptId || visitParam ? [] : (await m.unfinished()).filter((u) => u.patientId === patientId && u.segmentCount)
    const date = visit?.date ?? own?.date ?? today()
    const before = all.filter((v) => v.date < date && v.id !== visit?.id)
    return {
      key: { patientId, apptId, visitParam },
      tools,
      patient,
      settings,
      studios,
      treatments,
      visit,
      session: session?.patientId === patientId ? session : undefined,
      open,
      appt: own ?? linked,
      date,
      last: before[0],
      lastPerio: before.find((v) => hasPerioData(v.perio)),
      plaque: before.find((v) => v.plaqueIndex != null)?.plaqueIndex,
      bleeding: before.find((v) => v.bleedingIndex != null)?.bleedingIndex,
    }
  }, [patientId, apptId, visitParam])

  const onVisit = useCallback(
    (id: string) => {
      if (apptId) return
      setOwnVisit(id)
      setParams({ visita: id }, { replace: true })
    },
    [apptId, setParams],
  )

  if (error && !data) {
    return (
      <main className="seat">
        <div className="sc-wrap">
          <div className="sc-rest">
            <h2>Seduta non disponibile</h2>
            <p role="alert">{errorText(error)}</p>
            <button type="button" className="sc-main" onClick={() => location.reload()}>Riprova</button>
          </div>
        </div>
      </main>
    )
  }
  const keyOf = (k: { patientId: string; apptId?: string; visitParam?: string }) =>
    `${k.patientId}|${k.apptId ?? ''}|${k.visitParam === ownVisit ? '' : (k.visitParam ?? '')}`
  const seat = keyOf({ patientId, apptId, visitParam })
  // Cambiando paziente `data` è ancora quello di prima finché la lettura non finisce: mai mostrarlo o scriverci.
  if (!data || keyOf(data.key) !== seat) return <main className="seat" aria-busy="true" />
  if (!data.patient || (apptId && !data.appt && !data.visit)) {
    return (
      <main className="seat">
        <div className="sc-wrap">
          <div className="sc-rest">
            <h2>Seduta non trovata</h2>
            <p>Il paziente o l’appuntamento non è più in agenda.</p>
            <LeaveButton />
          </div>
        </div>
      </main>
    )
  }
  const { key: _loaded, ...seatData } = data
  return <Seat key={seat} {...seatData} patient={data.patient} onVisit={onVisit} />
}

function LeaveButton() {
  const navigate = useNavigate()
  return <button type="button" onClick={() => navigate(-1)}>Esci</button>
}

export interface SeatData {
  tools: ChairTools
  patient: Patient
  settings: Settings
  studios: Studio[]
  treatments: TreatmentType[]
  visit?: Visit
  session?: ChairSession
  open: Awaited<ReturnType<ChairTools['cp']['manager']['unfinished']>>
  appt?: Appointment
  date: string
  last?: Visit
  lastPerio?: Visit
  plaque?: number
  bleeding?: number
}

type Menu =
  | 'resume'
  | 'others'
  | 'free'
  | 'discard'
  | 'exit'
  | 'finish'
  | 'options'
  | 'tools'
  | 'history'
  | 'measures'
  | 'treatment'
  | 'phrases'
  | 'patient'
  | 'ack'
  | 'online'
  | 'elsewhere'

const MENU_TITLE: Record<Menu, string> = {
  resume: 'Riprendi bozza',
  others: 'Sedute da completare',
  free: 'Senza appuntamento',
  discard: 'Eliminare la bozza?',
  exit: 'Uscire dalla seduta?',
  finish: 'Chiudere la seduta?',
  options: 'Opzioni',
  tools: 'Strumenti',
  history: 'Prima della seduta',
  measures: 'Rilevazioni',
  treatment: 'Prestazione',
  phrases: 'Frasi rapide',
  patient: 'Cambia paziente',
  ack: 'Prima di dettare',
  online: 'Dettare con Safari?',
  elsewhere: 'Note già in cartella',
}

function Seat({ tools, patient, settings, studios, treatments, visit, session: stored, open: others, appt, date, last, lastPerio, plaque, bleeding, onVisit }: SeatData & { onVisit: (id: string) => void }) {
  const m = tools.cp.manager
  const navigate = useNavigate()
  const toast = useToast()

  // ------------------------------------------------------------------ seduta
  // L'identità nasce qui: la visita e la seduta si creano solo al primo appunto o alla prima misura.
  const [visitId, setVisitId] = useState(() => visit?.id ?? crypto.randomUUID())
  const seat = useRef({ visitId, patientId: patient.id })
  const [free, setFree] = useState<{ studioId?: string; treatmentTypeId?: string }>({
    studioId: visit?.studioId ?? appt?.studioId ?? (patient.studioIds.length === 1 ? patient.studioIds[0] : undefined),
    treatmentTypeId: visit?.treatmentTypeId ?? appt?.treatmentTypeId,
  })
  const [session, setSession] = useState(stored)
  const starting = useRef<Promise<void> | undefined>(undefined)
  const [gone, setGone] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    let had = false
    const read = () =>
      void m.get(visitId).then((s) => {
        if (!alive.current) return
        if (s) {
          had = true
          setSession(s)
        } else if (had) setGone(true) // cancellata altrove (paziente, visita, altra finestra)
      }, () => undefined)
    read()
    const stops = [
      m.subscribe(visitId, (s) => {
        had = true
        setSession(s)
      }),
      store.subscribe(read),
    ]
    return () => stops.forEach((f) => f())
  }, [m, visitId])

  // Un'altra finestra ha aperto lo stesso appuntamento prima di noi: si continua quella seduta.
  useEffect(() => {
    if (!visit || visit.id === seat.current.visitId || starting.current) return
    seat.current = { ...seat.current, visitId: visit.id }
    setVisitId(visit.id)
  }, [visit])

  const freeRef = useRef(free)
  useLayoutEffect(() => {
    freeRef.current = free
  }, [free])
  /** Crea (una volta) la visita e la seduta; se un'altra finestra ha già aperto lo stesso appuntamento usa quella. */
  const ready = useCallback(() => {
    starting.current ??= (async () => {
      const ref = seat.current
      let v = await store.visits.get(ref.visitId)
      if (!v && appt) {
        v = await store.visits.byAppointment(appt.id)
        if (v && v.patientId === ref.patientId) {
          seat.current = { ...ref, visitId: v.id }
          if (alive.current) setVisitId(v.id)
        } else v = undefined
      }
      if (!v) {
        await store.visits.save({
          id: ref.visitId,
          patientId: ref.patientId,
          appointmentId: appt?.id,
          date,
          studioId: freeRef.current.studioId,
          treatmentTypeId: freeRef.current.treatmentTypeId,
          notes: '',
        } as Visit)
        if (alive.current) onVisit(ref.visitId)
      }
      await m.start(seat.current.visitId, ref.patientId)
    })().catch((e) => {
      starting.current = undefined
      throw e
    })
    return starting.current
  }, [appt, date, m, onVisit])

  // ------------------------------------------------------------------ comandi
  const [notice, setNotice] = useState('')
  const [writing, setWriting] = useState(0)
  const pending = useSyncExternalStore(
    useCallback((fn) => m.onSaveState(fn), [m]),
    () => m.hasPendingSave(visitId),
  )
  /** Esegue un comando sulla seduta mostrando salvataggio ed errori. Rifiuta come il motore. */
  const act = useCallback(
    async <T,>(fn: (ref: { visitId: string; patientId: string }) => Promise<T>): Promise<T> => {
      setWriting((n) => n + 1)
      try {
        await ready()
        const out = await fn(seat.current)
        setNotice('')
        return out
      } catch (e) {
        setNotice(errorText(e))
        throw e
      } finally {
        setWriting((n) => n - 1)
      }
    },
    [ready],
  )
  const quiet = (p: Promise<unknown>) => void p.catch(() => undefined) // l'errore è già in `notice`

  const actions = useMemo(
    () => ({
      add: (id: string, text: string, visibility: Visibility) => act((r) => m.segments.add(r, { id, text, visibility, source: 'tastiera' })),
      update: (id: string, text: string) => act((r) => m.segments.update(r, id, text)),
      setVisibility: (id: string, visibility: Visibility) => act((r) => m.segments.setVisibility(r, id, visibility)),
      remove: (id: string) => act((r) => m.segments.remove(r, id)),
      lost: (text: string, visibility: Visibility) =>
        unsavedTexts.add({ id: crypto.randomUUID(), ...seat.current, text, visibility, code: 'errore-salvataggio' }),
    }),
    [act, m],
  )

  // ------------------------------------------------------------------ sondaggio e scritture nella visita
  // Una coda sola: l'approvazione rilegge e riscrive la visita, il sondaggio non deve infilarsi in mezzo.
  const writes = useRef<Promise<unknown>>(Promise.resolve())
  const inVisit = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const run = writes.current.then(fn, fn)
    writes.current = run.catch(() => undefined)
    return run
  }, [])
  // Dopo il primo tocco vale la copia locale: la visita riletta può essere indietro di un salvataggio.
  const [chart, setChart] = useState<{ now?: PerioChart }>()
  const perio = useRef<{ chart?: PerioChart; edits: number; saved: number; base?: { perio: string; updatedAt?: string } }>({ edits: 0, saved: 0 })
  const [perioDirty, setPerioDirty] = useState(false)
  const [perioFailed, setPerioFailed] = useState(false)
  const savePerio = useCallback(
    () =>
      inVisit(async () => {
        const p = perio.current
        if (p.edits === p.saved) return
        const at = p.edits
        const next = p.chart
        try {
          await ready()
          const v = await store.visits.get(seat.current.visitId)
          if (!v) throw Object.assign(new Error('visita'), { code: 'visita-inesistente' })
          // Se intanto un altro dispositivo ha cambiato il sondaggio, si dichiara la versione da cui siamo partiti:
          // così l'archivio può conservare come conflitto quella che sostituiamo.
          const updatedAt = p.base && p.base.perio !== chartKey(v.perio) ? p.base.updatedAt : v.updatedAt
          const saved = await store.visits.save({ ...v, ...(updatedAt ? { updatedAt } : {}), perio: hasPerioData(next) ? next : undefined })
          p.base = { perio: chartKey(saved.perio), updatedAt: saved.updatedAt }
          p.saved = at
          setPerioFailed(false)
          setPerioDirty(p.edits !== at)
        } catch (e) {
          setPerioFailed(true)
          throw e
        }
      }),
    [inVisit, ready],
  )
  useEffect(() => {
    if (!perioDirty) return
    const t = window.setTimeout(() => void savePerio().catch(() => undefined), PERIO_SAVE_MS)
    return () => window.clearTimeout(t)
  }, [chart, perioDirty, savePerio])
  useEffect(() => {
    const now = () => void savePerio().catch(() => undefined)
    const hidden = () => document.visibilityState === 'hidden' && now()
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', now)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', now)
      now()
    }
  }, [savePerio])
  const currentChart = chart ? chart.now : visit?.perio

  // ------------------------------------------------------------------ dettatura
  const deliveries = useRef<Promise<unknown>>(Promise.resolve())
  const dict = useDictation(
    useCallback(
      (_text: string, result: DictationResult) => {
        const done = deliver(tools, ready, result)
        deliveries.current = Promise.all([deliveries.current, done]).catch(() => undefined)
        return done
      },
      [tools, ready],
    ),
    useCallback(() => m.beginDictationSync(seat.current.visitId, seat.current.patientId), [m]),
  )
  const active = dict.state === 'preparazione' || dict.state === 'ascolto' || dict.state === 'in-pausa'
  const [online, setOnline] = useState(onlineDictationAllowed)
  const [hold, setHold] = useState(() => localStorage.getItem(HOLD_KEY) === '1')
  const [hint, setHint] = useState('')
  const press = useRef<{ id: number; at: number; started: boolean; fresh: boolean } | undefined>(undefined)

  // ------------------------------------------------------------------ pannelli
  const [view, setView] = useState<'diary' | 'review' | 'perio'>('diary')
  const segments = useMemo(() => (session ? activeSegments(session) : []), [session])
  const hasStudios = studios.some((s) => !s.archived)
  const [menu, setMenu] = useState<Menu | undefined>(() => {
    if (stored?.status !== 'chiusa' && stored && activeSegments(stored).length) return 'resume'
    if (!visit && !appt && others.length) return 'others'
    if (!visit && !appt && !free.studioId && hasStudios) return 'free'
    return undefined
  })
  const [compose, setCompose] = useState<ComposeTarget>()
  // Testi chiusi senza salvare, riproposti la prossima volta: uno per destinazione, mai mescolati.
  const [leftover, setLeftover] = useState<Partial<Record<Visibility, string>>>({})
  const cancelCompose = useRef<() => string>(() => '')
  const [lost, setLost] = useState<string>()
  const [templates, setTemplates] = useState(settings.chairTemplates ?? DEFAULT_CHAIR_TEMPLATES)
  const feed = useRef<HTMLDivElement>(null)

  const clinical = segments.filter(isClinical)
  const personal = segments.filter((s) => !isClinical(s))
  // L'ultimo inserito, non l'ultimo in posizione: dopo un ripristino i due possono differire.
  const latest = segments.reduce<ChairSegment | undefined>((a, b) => (!a || b.createdAt >= a.createdAt ? b : a), undefined)
  const flags = useMemo(() => (session ? diaryFlags(session) : undefined), [session])
  const elsewhere = useMemo(() => notesFromElsewhere(visit, session), [visit, session])
  const closed = session?.status === 'chiusa'
  const paused = session?.status === 'in-pausa'

  const [status, setStatus] = useState<ApprovalStatus>()
  useEffect(() => {
    if (!visit || !session) return setStatus(undefined)
    let on = true
    tools.composer.approvalStatus({ visitId: visit.id, patientId: patient.id }).then((s) => on && setStatus(s), () => undefined)
    return () => {
      on = false
    }
  }, [visit, session, tools, patient.id, view])

  const rejected = useSyncExternalStore(unsavedTexts.subscribe, unsavedTexts.get).filter((t) => !t.patientId || t.patientId === patient.id)

  const openCompose = (t: Partial<ComposeTarget> = {}) => {
    setMenu(undefined)
    const visibility = t.segment?.visibility ?? t.visibility ?? 'clinico'
    const text = t.segment ? undefined : leftover[visibility]
    // Il campo deve esistere e avere il focus dentro il tocco, perché iOS apra la tastiera.
    flushSync(() => setCompose({ ...t, visibility, text }))
  }
  const closeCompose = () => {
    const text = cancelCompose.current()
    if (compose && !compose.segment) setLeftover({ ...leftover, [compose.visibility]: text })
    setCompose(undefined)
  }
  const added = () => {
    setLost(undefined)
    setMenu(undefined)
    requestAnimationFrame(() => feed.current?.scrollTo?.(0, 0))
  }
  const addText = (text: string, source: SegmentSource) => {
    const id = crypto.randomUUID()
    quiet(act((r) => m.segments.add(r, { id, text, source })))
    added()
  }

  /** Che cosa può fare "Detta" adesso, prima di partire. */
  const beforeDictation = (): 'go' | 'ack' | 'online' | 'keyboard' => {
    // iPhone/iPad (Safari) non sa riconoscere la voce solo sul telefono dentro una pagina web: senza il consenso
    // alla dettatura di Safari (server Apple) si apre la tastiera, il cui microfono lavora sul telefono.
    if (!dict.supported) return dict.onlinePossible ? (online ? 'go' : 'online') : 'keyboard'
    return localStorage.getItem(ACK_KEY) ? 'go' : 'ack'
  }
  const talk = () => {
    setHint('')
    if (active) return void dict.stop()
    const next = beforeDictation()
    if (next === 'go') void dict.start()
    else if (next === 'keyboard') openCompose({ hint: KEYBOARD_HINT })
    else setMenu(next)
  }
  /** Sospende l'ascolto. Se il microfono sta ancora partendo si ferma, o si accenderebbe senza nessuno che parla. */
  const suspend = () => void (dict.state === 'preparazione' ? dict.stop() : dict.pause())
  const interruptPress = () => {
    const p = press.current
    press.current = undefined
    if (p?.started) suspend()
  }

  /** Ferma la voce e aspetta che anche l'ultima frase sia un appunto. */
  const hush = async () => {
    await dict.stop()
    await deliveries.current
  }
  const pauseSeat = async () => {
    await hush()
    await savePerio().catch(() => undefined)
    if (session) await act((r) => m.pause(r))
  }
  const go = (to?: string) => {
    if (to) navigate(to, { replace: true })
    else navigate(-1)
  }
  /** Esce solo quando tutto è su disco; altrimenti resta sulla pagina con l'avviso. */
  const [stuck, setStuck] = useState(false)
  const leave = async (to?: string) => {
    await hush()
    try {
      await writes.current
      await savePerio()
      await starting.current
      if (m.hasPendingSave(seat.current.visitId)) {
        const { failed } = await m.retryPending()
        if (failed.some((f) => f.visitId === seat.current.visitId)) throw failed[0]
      }
    } catch (e) {
      setStuck(true)
      setNotice(errorText(e))
      setMenu('exit')
      return
    }
    go(to)
  }
  const finish = async (close: boolean) => {
    await hush()
    try {
      await savePerio()
      await starting.current
      // Riletti adesso: l'ultima frase può essere arrivata mentre la dettatura si fermava.
      const now = await m.get(seat.current.visitId)
      const notes = now ? activeSegments(now) : []
      if (unsavedTexts.get().some((t) => t.visitId === seat.current.visitId)) throw Object.assign(new Error('testo'), { code: 'errore-salvataggio' })
      if (notes.some(isClinical)) {
        const s = await tools.composer.approvalStatus(seat.current)
        close &&= s.state === 'approvata' && !s.draftChanged
      }
      // Senza appunti non c'è niente da chiudere: la seduta deve potersi ancora scrivere.
      if (notes.length && now?.status !== 'chiusa') await act((r) => (close ? m.close(r) : m.pause(r)))
      else close = true
      if (appt) await store.appointments.setStatus(appt.id, 'fatto')
    } catch (e) {
      setMenu(undefined)
      setNotice(errorText(e))
      return
    }
    toast(close ? 'Seduta salvata' : 'Seduta fatta. La nota resta da rivedere')
    go()
  }
  const tryExit = () => {
    if (active) suspend()
    setView('diary')
    let left = rejected.length
    for (const visibility of ['clinico', 'personale'] as const) {
      if (!leftover[visibility]) continue
      unsavedTexts.add({ id: crypto.randomUUID(), ...seat.current, text: leftover[visibility], visibility, code: 'errore-salvataggio' })
      left += 1
    }
    setLeftover({})
    if (left || stuck) setMenu('exit')
    else if (closed || (!active && !segments.length)) void leave()
    else setMenu('exit')
  }

  const canClose = !clinical.length || (status?.state === 'approvata' && !status.draftChanged)

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (menu || compose || view !== 'diary' || paused || closed || e.repeat || !e.altKey) return
      const run: Record<string, (() => void) | false | undefined> = {
        KeyD: talk,
        KeyN: !active && (() => openCompose()),
        KeyR: !active && (() => setMenu('measures')),
        KeyU: !active && latest && (() => openCompose({ segment: latest, quick: true })),
      }
      const f = run[e.code]
      if (!f) return
      e.preventDefault()
      f()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  // ------------------------------------------------------------------ parti
  const studio = studios.find((s) => s.id === free.studioId)?.name ?? 'Studio da scegliere'
  const treatment = treatments.find((t) => t.id === free.treatmentTypeId)?.name ?? 'Seduta'
  const time = appt ? displayTime(appt.time) : 'Senza appuntamento'
  const birth = patient.birthDate ? formatDate(patient.birthDate) : 'Nascita mancante'
  const who = `${fullName(patient)} · ${birth} · ${studio}`

  const saveLabel = pending || perioFailed ? 'Non salvato' : writing || perioDirty ? 'Salvo…' : session || visit ? 'Salvato sul dispositivo' : ''
  const retry = () => {
    quiet(
      (async () => {
        const { failed } = await m.retryPending()
        await savePerio()
        setNotice(failed.length ? errorText(failed[0]) : '')
      })(),
    )
  }

  const context = (
    <>
      <h3>Ultima visita{last ? ` · ${formatDate(last.date)}` : ''}</h3>
      {last ? last.notes ? <NotesText text={last.notes} /> : <p>Nessuna nota</p> : <p>Nessuna visita registrata</p>}
      <dl>
        <div>
          <dt>Placca</dt>
          <dd>{plaque == null ? '—' : `${plaque}%`}</dd>
        </div>
        <div>
          <dt>Sanguinamento</dt>
          <dd>{bleeding == null ? '—' : `${bleeding}%`}</dd>
        </div>
      </dl>
      <small>Ultimi valori disponibili</small>
      {lastPerio && <p>Sondaggio del {formatDate(lastPerio.date)}: {perioSummary(lastPerio.perio)}</p>}
      <h3>Per oggi</h3>
      <p>{last?.nextTime || 'Nessuna indicazione precedente'}</p>
    </>
  )
  const alertBox = (
    <div className={`sc-notice${patient.allergies ? ' sc-danger' : ''}`} role={patient.allergies ? 'alert' : undefined}>
      <Icon name="alert" size={18} />
      <span>
        <b>{patient.allergies ? `Allergie · ${patient.allergies}` : 'Allergie non registrate'}</b> {patient.medicalNotes || 'Anamnesi non compilata'}
      </span>
    </div>
  )
  const toolButtons = (
    <div className="sc-tools">
      <button type="button" disabled={active} onClick={() => setMenu('measures')}>
        <Icon name="parodontale" /> Rilevazioni <Icon name="next" size={16} />
      </button>
      <button type="button" disabled={active} onClick={() => setMenu('treatment')}>
        <Icon name="preparare" /> Prestazione <Icon name="next" size={16} />
      </button>
      <button type="button" disabled={active} onClick={() => openCompose({ visibility: 'personale' })}>
        <Icon name="lucchetto" /> Promemoria personale <Icon name="next" size={16} />
      </button>
    </div>
  )
  const entry = (s: ChairSegment) => {
    const f = flags?.get(s.id)
    const issues = [...(s.incomplete ? ['Frase interrotta. Verifica la trascrizione.'] : []), ...(f?.issues ?? [])]
    return (
      <button type="button" className="sc-entry" disabled={active || closed} key={s.id} onClick={() => openCompose({ segment: s })}>
        <small>{clockTime(s.createdAt)}</small>
        <span>
          <small>
            {SOURCE[s.source]}
            {segmentUsedServer(s) && s.source !== 'voce-online' ? ' · dettato online' : ''}
            {isClinical(s) ? '' : ' · Solo personale'}
          </small>
          {f?.negative ? <strong className="sc-denial">{s.text}</strong> : s.text}
          {issues.length > 0 && <em>Da verificare · {issues.join(' ')}</em>}
        </span>
        <Icon name="edit" size={16} />
      </button>
    )
  }

  const header = (
    <header className="sc-top">
      <div className="sc-bar">
        <button type="button" aria-label={view === 'perio' ? 'Torna al diario' : 'Esci dalla seduta'} onClick={() => (view === 'perio' ? setView('diary') : tryExit())}>
          <Icon name="back" />
          <span>{view === 'perio' ? 'Diario' : 'In poltrona'}</span>
        </button>
        <small aria-live="polite">{saveLabel}</small>
        {(pending || perioFailed) && <button type="button" onClick={retry}>Riprova</button>}
        {view === 'diary' && !closed && (
          <>
            <button type="button" disabled={active || !session} onClick={() => quiet(pauseSeat())}>Pausa</button>
            <button type="button" aria-label="Opzioni" disabled={active} onClick={() => setMenu('options')}>
              <Icon name="altro" />
            </button>
          </>
        )}
      </div>
      <div className="sc-person">
        <Avatar patient={patient} size={48} />
        <div>
          <h1>{fullName(patient)}</h1>
          <p>{birth} · {studio}</p>
        </div>
        <button type="button" disabled={active} onClick={() => setMenu('history')}>
          Storico <Icon name="giu" size={16} />
        </button>
      </div>
      {alertBox}
      {notice && <p className="sc-warn" role="alert">{notice}</p>}
    </header>
  )

  const sheets = (
    <>
      {compose && (
        <SeatSheet title={compose.segment ? (compose.quick ? 'Ultimo appunto' : 'Correggi appunto') : compose.visibility === 'personale' ? 'Promemoria personale' : 'Scrivi appunto'} close={closeCompose}>
          <Compose
            target={compose}
            who={who}
            actions={actions}
            cancelRef={cancelCompose}
            done={() => {
              setCompose(undefined)
              if (!compose.segment) {
                setLeftover({ ...leftover, [compose.visibility]: '' })
                added()
              }
            }}
            removed={() => {
              const s = compose.segment!
              setCompose(undefined)
              quiet(actions.remove(s.id).then(() => setLost(s.id)))
            }}
          />
        </SeatSheet>
      )}
      {menu && (
        <SeatSheet
          title={MENU_TITLE[menu]}
          close={() => {
            if (menu === 'resume' && !paused) quiet(pauseSeat())
            if (menu === 'free' && !free.studioId) return go()
            if (menu === 'others' && !free.studioId && hasStudios) return setMenu('free')
            setMenu(undefined)
          }}
        >
          {menu === 'resume' && (
            <>
              <p>{who}</p>
              <p>
                Seduta non conclusa · {formatDate(date)} · {time}
                <br />
                {treatment}
              </p>
              <small>Appunti salvati e cifrati, anche nel backup e, se sincronizzi, sugli altri tuoi dispositivi. In cartella entra la nota che approvi.</small>
              <button type="button" className="sc-delete" onClick={() => setMenu('discard')}>Scarta bozza</button>
              <button
                type="button"
                className="sc-main"
                onClick={() => {
                  setMenu(undefined)
                  if (paused) quiet(act((r) => m.resume(r)))
                }}
              >
                Riprendi {segments.length} {segments.length === 1 ? 'appunto' : 'appunti'}
              </button>
            </>
          )}
          {menu === 'others' && (
            <ResumeOthers list={others} go={(to) => navigate(to, { replace: true })} fresh={() => setMenu(free.studioId || !hasStudios ? undefined : 'free')} />
          )}
          {menu === 'free' && (
            <FreeSeat
              who={`${fullName(patient)} · ${birth}`}
              studios={studios}
              preferred={patient.studioIds}
              treatments={treatments}
              value={free}
              onSave={(next) => {
                setFree(next)
                setMenu(undefined)
              }}
            />
          )}
          {menu === 'discard' && (
            <>
              <p>{who}. Perderai tutti gli appunti e la bozza di questa seduta, anche quelli personali. La cartella non cambia.</p>
              <button type="button" onClick={() => setMenu('exit')}>Conserva gli appunti</button>
              <button
                type="button"
                className="sc-delete"
                onClick={() =>
                  quiet(
                    (async () => {
                      dict.cancel()
                      await savePerio()
                      const born = session?.createdAt
                      await act((r) => m.deleteSession(r))
                      // La visita nata insieme a questi appunti non deve restare vuota nello storico.
                      const v = await store.visits.get(seat.current.visitId)
                      if (v && born !== undefined && isEmptyVisit(v) && Math.abs(Date.parse(v.createdAt) - born) < BORN_TOGETHER_MS) await store.visits.remove(v.id)
                      go()
                    })(),
                  )
                }
              >
                Conferma scarto
              </button>
            </>
          )}
          {menu === 'exit' && (
            <>
              {notice && <p className="sc-warn" role="alert">{notice}</p>}
              <p>
                {rejected.length
                  ? 'C’è un testo non salvato. Torna al diario e scegli se salvarlo o scartarlo.'
                  : clinical.length && !canClose
                  ? 'Gli appunti sono salvati e cifrati, ma non sono ancora in cartella: ci entrano quando approvi la nota.'
                  : 'Tutto ciò che hai registrato è salvato.'}
              </p>
              <button type="button" className="sc-main" onClick={() => setMenu(undefined)}>Continua seduta</button>
              {rejected.length || closed ? null : canClose ? (
                <button type="button" onClick={() => void finish(true)}>Fine seduta</button>
              ) : (
                <button type="button" onClick={() => void finish(false)}>Fine seduta, rivedo la nota dopo</button>
              )}
              <button
                type="button"
                onClick={() =>
                  quiet(
                    (async () => {
                      if (segments.length && !closed) await pauseSeat()
                      await leave()
                    })(),
                  )
                }
              >
                {segments.length && !closed ? 'Conserva in pausa' : 'Esci'}
              </button>
              {segments.length > 0 && !closed && <button type="button" className="sc-delete" onClick={() => setMenu('discard')}>Scarta ed esci</button>}
              {stuck && <button type="button" onClick={() => go()}>Esci lo stesso, riprovo dopo</button>}
            </>
          )}
          {menu === 'finish' && (
            <>
              <p>La nota approvata è in cartella. Gli appunti di questa seduta diventano di sola lettura.</p>
              <button type="button" className="sc-main" onClick={() => void finish(true)}>Fine seduta</button>
              <button type="button" onClick={() => setMenu(undefined)}>Continua</button>
            </>
          )}
          {menu === 'options' && (
            <>
              <button
                type="button"
                aria-pressed={hold}
                onClick={() => {
                  localStorage.setItem(HOLD_KEY, hold ? '0' : '1')
                  setHold(!hold)
                  setHint('')
                }}
              >
                {hold && <Icon name="fatto" size={18} />} Tieni premuto per dettare
              </button>
              {hold && <small>Tieni premuto mentre parli e rilascia per inserire. Trascina fuori per sospendere.</small>}
              {dict.onlinePossible && (
                <button
                  type="button"
                  aria-pressed={online}
                  onClick={() => {
                    if (!online) return setMenu('online')
                    void dict.stop()
                    setOnlineDictation(false)
                    setOnline(false)
                  }}
                >
                  {online && <Icon name="fatto" size={18} />} Dettatura di Safari (server Apple)
                </button>
              )}
              <button type="button" onClick={() => setMenu('exit')}>Fine seduta</button>
              <button type="button" onClick={() => setMenu('patient')}>Cambia paziente</button>
              <small>Alt + D dettatura · N scrittura · R rilevazioni · U ultimo appunto</small>
            </>
          )}
          {menu === 'tools' && toolButtons}
          {menu === 'history' && (
            <>
              <p>{formatDate(date)} · {time} · {treatment}</p>
              {alertBox}
              {context}
            </>
          )}
          {menu === 'patient' && (
            <ChangePatient
              tools={tools}
              current={{ patientId: patient.id, visitId, appointmentId: appt?.id }}
              go={(to) =>
                quiet(
                  (async () => {
                    if (segments.length && session?.status === 'attiva') await pauseSeat()
                    await leave(to)
                  })(),
                )
              }
            />
          )}
          {menu === 'measures' && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const f = new FormData(e.currentTarget)
                  const values = ['Placca', 'Sanguinamento'].filter((k) => f.get(k) !== '').map((k) => `${k} ${Number(f.get(k))}%`)
                  if (!values.length) return
                  quiet(act((r) => runAll(values.map((text) => () => m.segments.add(r, { text, source: 'tastiera' })))))
                  added()
                }}
              >
                <div className="sc-line">
                  {(['Placca', 'Sanguinamento'] as const).map((k) => (
                    <label key={k}>
                      {k} (%)
                      <input type="number" min="0" max="100" step="1" name={k} inputMode="numeric" />
                    </label>
                  ))}
                </div>
                {(visit?.plaqueIndex != null || visit?.bleedingIndex != null) && (
                  <small>
                    In cartella per oggi: {[visit.plaqueIndex != null && `placca ${visit.plaqueIndex}%`, visit.bleedingIndex != null && `sanguinamento ${visit.bleedingIndex}%`].filter(Boolean).join(' · ')}
                  </small>
                )}
                <button type="submit" className="sc-main">Inserisci indici</button>
              </form>
              <button
                type="button"
                onClick={() => {
                  setMenu(undefined)
                  setView('perio')
                }}
              >
                Sondaggio parodontale completo <Icon name="next" size={18} />
              </button>
              {hasPerioData(currentChart) && <small>Oggi: {perioSummary(currentChart)}</small>}
            </>
          )}
          {menu === 'treatment' &&
            treatments
              .filter((t) => !t.archived || t.id === free.treatmentTypeId)
              .sort((a, b) => Number(b.id === free.treatmentTypeId) - Number(a.id === free.treatmentTypeId))
              .map((t) => (
                <button type="button" key={t.id} onClick={() => addText(`Prestazione eseguita: ${t.name}`, 'tastiera')}>
                  Eseguita · {t.name}
                </button>
              ))}
          {menu === 'phrases' && (
            <Phrases
              list={templates}
              add={(t) => addText(t, 'frase-rapida')}
              save={async (list) => {
                await store.settings.save({ ...(await store.settings.get()), chairTemplates: list })
                setTemplates(list)
              }}
            />
          )}
          {menu === 'elsewhere' && (
            <>
              <p>Queste righe sono già nella visita ma non fra gli appunti. Approvando una nuova nota verrebbero sostituite, se non le aggiungi.</p>
              <ul>{elsewhere.map((l) => <li key={l}>{l}</li>)}</ul>
              <button type="button" className="sc-main" onClick={() => {
                const lines = elsewhere
                setMenu(undefined)
                quiet(act((r) => runAll(lines.map((text) => () => m.segments.add(r, { text, source: 'tastiera' })))))
              }}>
                Aggiungi agli appunti
              </button>
            </>
          )}
          {menu === 'ack' && (
            <>
              <p>La dettatura usa solo il riconoscimento che il browser dichiara sul dispositivo: l’app non può verificarlo da sola. La prima volta può scaricare il pacchetto per l’italiano.</p>
              <p>Se il browser non lo offre, la dettatura resta spenta e puoi usare il microfono della tastiera. Non dettare nome, cognome o altri dati che identificano il paziente: sono già nella scheda.</p>
              <button
                type="button"
                className="sc-main"
                onClick={() => {
                  localStorage.setItem(ACK_KEY, '1')
                  setMenu(undefined)
                  void dict.start()
                }}
              >
                Ho capito, inizia a dettare
              </button>
            </>
          )}
          {menu === 'online' && (
            <>
              <p>Su iPhone Safari non sa trascrivere la voce solo sul telefono. Se accendi la sua dettatura, l’audio delle note viene inviato ai server di Apple per diventare testo.</p>
              <p>Sono dati sanitari dei tuoi pazienti: non dire mai nome, cognome o altri dati che li identificano. L’alternativa è il microfono della tastiera. Puoi spegnere la dettatura di Safari quando vuoi, dalle Opzioni.</p>
              <button
                type="button"
                className="sc-main"
                onClick={() => {
                  setOnlineDictation(true)
                  setOnline(true)
                  localStorage.setItem(ACK_KEY, '1')
                  setMenu(undefined)
                  void dict.start()
                }}
              >
                Accetto, detta con Safari
              </button>
              <button type="button" onClick={() => openCompose({ hint: KEYBOARD_HINT })}>Uso il microfono della tastiera</button>
            </>
          )}
        </SeatSheet>
      )}
    </>
  )

  if (gone || paused) {
    return (
      <main className="seat">
        <div className="sc-wrap">
          <div className="sc-rest">
            <h2>{gone ? 'Seduta non più disponibile' : 'Seduta in pausa'}</h2>
            <p>{who}</p>
            {gone ? (
              <p>Il paziente, la visita o la bozza sono stati eliminati, da qui o da un altro dispositivo.</p>
            ) : (
              <>
                <p>Microfono inattivo · {segments.length} {segments.length === 1 ? 'appunto salvato' : 'appunti salvati'} su questo dispositivo</p>
                {notice && <p role="alert">{notice}</p>}
                <button type="button" className="sc-main" onClick={() => quiet(act((r) => m.resume(r)))}>Riprendi seduta</button>
              </>
            )}
            <button type="button" onClick={() => (gone || stuck ? go() : void leave())}>Esci</button>
          </div>
          {!gone && sheets}
        </div>
      </main>
    )
  }

  if (view === 'perio') {
    return (
      <main className="seat">
        <div className="sc-wrap sc-head">
          {header}
          {sheets}
        </div>
        <section className="sc-perio" aria-label="Sondaggio parodontale">
          <PerioEditor
            big
            chart={currentChart}
            previous={lastPerio?.perio}
            previousLabel={lastPerio ? formatDate(lastPerio.date) : undefined}
            onChange={(next) => {
              const p = perio.current
              p.base ??= { perio: chartKey(visit?.perio), updatedAt: visit?.updatedAt }
              p.chart = next
              p.edits += 1
              setChart({ now: next })
              setPerioDirty(true)
            }}
          />
        </section>
      </main>
    )
  }

  return (
    <main className="seat">
      <div className="sc-wrap">
        {header}
        {view === 'review' && session && visit ? (
          <Review
            composer={tools.composer}
            session={session}
            visit={visit}
            status={status}
            inVisit={async (fn) => {
              await savePerio()
              return inVisit(fn)
            }}
            confirmSegment={async (id) => {
              const s = segments.find((x) => x.id === id)
              if (s) await actions.update(id, s.text)
            }}
            importNotes={() => setMenu('elsewhere')}
            back={() => setView('diary')}
            finish={() => (closed ? void leave() : setMenu('finish'))}
          />
        ) : (
          <div className="sc-grid">
            <aside className="sc-past">
              <small>{formatDate(date)} · {time}</small>
              <h2>{treatment}</h2>
              {context}
            </aside>
            <section className="sc-diary" aria-label="Diario di seduta">
              <div className="sc-line sc-loghead">
                <h2>Appunti <small>{segments.length || ''}</small></h2>
                {latest && !closed && (
                  <button type="button" className="sc-latest" disabled={active} onClick={() => openCompose({ segment: latest, quick: true })}>Ultimo</button>
                )}
                {lost && !closed ? (
                  <button
                    type="button"
                    disabled={active}
                    onClick={() => {
                      const id = lost
                      setLost(undefined)
                      quiet(act((r) => m.segments.restore(r, id)))
                    }}
                  >
                    Ripristina
                  </button>
                ) : (
                  latest && !closed && (
                    <button
                      type="button"
                      disabled={active}
                      aria-label="Annulla ultimo"
                      onClick={() => {
                        const id = latest.id
                        quiet(actions.remove(id).then(() => setLost(id)))
                      }}
                    >
                      <UndoIcon />
                      <span className="sc-undo-text">Annulla · {clockTime(latest.createdAt)}</span>
                    </button>
                  )
                )}
                <button type="button" className="sc-read" disabled={active || !segments.length} onClick={() => setView('review')}>
                  {closed ? 'Nota' : 'Rivedi'} <Icon name="next" size={17} />
                </button>
              </div>
              <div className="sc-feed" ref={feed}>
                <p className="sc-compact">{time} · {treatment}</p>
                {closed && <p className="sc-state">Seduta chiusa. Gli appunti sono di sola lettura; la nota si può rettificare.</p>}
                {status?.state === 'approvata' && !closed && <p className="sc-state sc-ok">Nota approvata e in cartella</p>}
                {status?.state === 'da-riapprovare' && (
                  <p className="sc-warn">Nota da riapprovare: {status.notesDivergent ? 'il testo in cartella è stato cambiato fuori da questa seduta' : 'gli appunti sono cambiati'}. In cartella resta l’ultima versione.</p>
                )}
                {rejected.map((t) => (
                  <div className="sc-warn sc-rejected" role="alert" key={t.id}>
                    <p>
                      Testo non salvato{t.patientId ? '' : ' (seduta non riconosciuta)'}: «{t.text}»
                    </p>
                    {!closed && (
                      <button
                        type="button"
                        onClick={() =>
                          quiet(
                            act((r) => m.segments.add(r, { id: t.id, text: t.text, source: 'tastiera', visibility: t.visibility })).then(
                              () => unsavedTexts.remove(t.id),
                              (e) => {
                                if (keptInMemory(e)) unsavedTexts.remove(t.id)
                                throw e
                              },
                            ),
                          )
                        }
                      >
                        Salva qui
                      </button>
                    )}
                    <button type="button" className="sc-delete" onClick={() => unsavedTexts.remove(t.id)}>Scarta</button>
                  </div>
                ))}
                {elsewhere.length > 0 && !closed && (
                  <button type="button" className="sc-warn" onClick={() => setMenu('elsewhere')}>
                    In cartella ci sono già note per questa seduta · Leggi e aggiungi
                  </button>
                )}
                {!segments.length && (
                  <div className="sc-empty">
                    <div className="sc-desktop-intro">
                      <h3>Primo appunto</h3>
                      <p>Detta una breve osservazione o scrivila.</p>
                      <small>Puoi correggere ogni appunto prima della revisione.</small>
                    </div>
                    <div className="sc-mobile-intro">
                      <h3>{last?.nextTime ? 'Dalla visita precedente' : 'Primo appunto'}</h3>
                      <p>{last?.nextTime || 'Registra una breve osservazione o scrivila qui.'}</p>
                      <small>
                        {last ? `Ultima visita ${formatDate(last.date)}${last.nextRecall ? ` · richiamo ${formatMonth(last.nextRecall)}` : ''}` : 'Nessuna visita precedente'}
                      </small>
                    </div>
                  </div>
                )}
                {[...clinical].reverse().map(entry)}
                {personal.length > 0 && (
                  <section className="sc-personal" aria-label="Solo personali">
                    <h3><Icon name="lucchetto" size={18} /> Solo personali</h3>
                    <small>Mai nella nota, nei PDF o nelle condivisioni</small>
                    {[...personal].reverse().map(entry)}
                  </section>
                )}
              </div>
              {!closed && (
                <div className="sc-dock">
                  {active ? (
                    <div className="sc-live" role="status">
                      <div className="sc-line">
                        <b>{dict.preparing ? 'Scarico l’italiano…' : dict.state === 'in-pausa' ? 'Dettatura in pausa' : '● In ascolto'}</b>
                        {dict.state !== 'preparazione' && (
                          <button type="button" onClick={() => (dict.state === 'in-pausa' ? dict.resume() : void dict.pause())}>
                            {dict.state === 'in-pausa' ? 'Riprendi voce' : 'Pausa voce'}
                          </button>
                        )}
                      </div>
                      <p>{dict.interim}</p>
                    </div>
                  ) : (
                    <div className="sc-links">
                      <button type="button" onClick={() => setMenu('phrases')}>Frasi rapide</button>
                      <button type="button" onClick={() => setMenu('measures')}>Indici e sondaggio</button>
                      <button type="button" aria-label="Altri strumenti" onClick={() => setMenu('tools')}>
                        <Icon name="plus" />
                      </button>
                    </div>
                  )}
                  <div className="sc-actions">
                    <button
                      type="button"
                      className={`sc-main${active ? ' sc-stop' : ''}${hold ? ' sc-hold' : ''}`}
                      disabled={dict.state === 'arresto'}
                      onContextMenu={(e) => hold && e.preventDefault()}
                      onPointerDown={(e) => {
                        if (!hold || press.current || !e.isPrimary || e.button !== 0) return
                        e.currentTarget.setPointerCapture?.(e.pointerId)
                        const start = !active && beforeDictation() === 'go'
                        press.current = { id: e.pointerId, at: performance.now(), started: active || start, fresh: start }
                        // Subito, non dopo la soglia: Safari accetta l'avvio solo dentro il gesto.
                        if (start) {
                          setHint('')
                          void dict.start()
                        }
                      }}
                      onPointerCancel={interruptPress}
                      onLostPointerCapture={interruptPress}
                      onPointerUp={(e) => {
                        const p = press.current
                        if (!p || p.id !== e.pointerId) return
                        press.current = undefined
                        if (!p.started) return talk()
                        if (p.fresh && performance.now() - p.at < HOLD_MS) {
                          dict.cancel()
                          return setHint('Tieni premuto un po’ più a lungo')
                        }
                        const b = e.currentTarget.getBoundingClientRect()
                        const outside = e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom
                        if (outside) suspend()
                        else void dict.stop()
                      }}
                      onClick={(e) => {
                        if (!hold || !e.detail) talk() // da tastiera resta avvio/arresto
                      }}
                    >
                      <MicIcon active={active} />
                      {active ? 'Ferma' : hold ? 'Tieni premuto' : 'Detta'}
                    </button>
                    <button type="button" onClick={() => (active ? dict.cancel() : openCompose())}>
                      {active ? 'Scarta' : <><Icon name="edit" /> Scrivi</>}
                    </button>
                  </div>
                  <small aria-live="polite">
                    {hint || dict.error || (!dict.supported && dict.onlinePossible && online ? 'Dettatura di Safari: l’audio passa dai server Apple' : active ? 'Scarta elimina solo la frase in corso' : 'L’audio non viene mai salvato')}
                  </small>
                </div>
              )}
            </section>
            <aside className="sc-side">
              {!closed && (
                <>
                  <h3>Durante la seduta</h3>
                  {toolButtons}
                  <h3>Frasi rapide</h3>
                  {templates.slice(0, 3).map((s) => (
                    <button type="button" key={s} disabled={active} onClick={() => addText(s, 'frase-rapida')}>+ {s}</button>
                  ))}
                  <button type="button" disabled={active} onClick={() => setMenu('phrases')}>Tutte le frasi</button>
                </>
              )}
            </aside>
          </div>
        )}
        {sheets}
      </div>
    </main>
  )
}

const chartKey = (c: PerioChart | undefined) => (hasPerioData(c) ? JSON.stringify(c) : '')

/** Visita senza alcun contenuto clinico. */
function isEmptyVisit(v: Visit): boolean {
  return !v.notes?.trim() && !v.approvedNote && !v.notesHistory?.length && !hasPerioData(v.perio) && !v.probing && v.plaqueIndex == null && v.bleedingIndex == null && !v.nextTime && !v.nextRecall
}

function UndoIcon() {
  return (
    <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 4L3 9l5 5M3 9h11a5 5 0 0 1 0 10h-2" />
    </svg>
  )
}

function MicIcon({ active }: { active: boolean }) {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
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
