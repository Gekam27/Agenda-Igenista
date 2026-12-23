/// <reference types="vite/client" />
/**
 * QA Fase 1 (Agente 3): ADATTATORE unico tra gli scenari QA e il codice degli Agenti 1 e 2.
 *
 * Gli scenari sono stati scritti PRIMA del codice, solo dal contratto (docs/in-poltrona/FASE1-CONTRATTO.md).
 * Dove il contratto lascia aperto un dettaglio di firma, la scelta è isolata QUI: dopo l'unione dei rami si
 * corregge questo file e basta. Gli scenari usano solo le facciate `QaManager`, `QaPure`, `QaController`,
 * `detect()` definite sotto.
 *
 * I moduli si caricano con import.meta.glob (pigro): finché session.ts / manager.ts / dictation.ts non esistono,
 * il progetto compila lo stesso (tsc -b) e gli scenari falliscono con un messaggio chiaro "modulo assente".
 * Dopo l'unione si possono sostituire con import statici per avere il controllo dei tipi sulle firme vere.
 *
 * GIRO 2 (dopo l'unione, 22/12/2026): adattatore allineato alle firme vere; differenze elencate in
 * docs/in-poltrona/FASE1-QA.md, "Giro 2: allineamento". In breve: pausa/ripresa/chiusura/annulla/ripristina
 * ricevono il SessionRef; createSession(visitId, patientId, now); editSegment(…, { text }, …); controller con
 * start({ runId, engine }), handleHidden(), stato e intermedi da getSnapshot/subscribe, riconoscitore creato
 * dall'adattatore reale createWebSpeechRecognizer; detect() legge l'ambiente con readDictationEnv su una finta
 * window e restituisce Object.values(engines); il ripiego manuale è 'tastiera'.
 *
 * ASSUNZIONI ORIGINALI (scritte prima del codice, A = appunti, D = dettatura):
 *  A1  manager.ts esporta `ChairSessionManager` (classe o funzione fabbrica) e un repo in memoria
 *      (`InMemoryChairRepository` o simile); il costruttore accetta un oggetto `{ repo, now, newId }`.
 *      Se non accetta `now`, gli scenari usano comunque vi.setSystemTime / l'orologio reale: nessuna prova
 *      dipende da orari esatti, solo dall'ordine.
 *  A2  Tutti i metodi possono essere sincroni o asincroni: la facciata li attende sempre (`await`).
 *  A3  Comandi sugli appunti: `segments.add(ref, { id?, text, source, engine?, processing? })`,
 *      `segments.update(ref, segmentId, text)`, `segments.redictate(ref, segmentId, { text, source, engine?, processing? })`,
 *      `segments.remove(ref, segmentId)`, `segments.restore(ref, segmentId)`, `segments.reorder(ref, ids)`,
 *      con `ref = { visitId, patientId }` (regola 1 del contratto). Ognuno restituisce l'appunto (o la seduta).
 *  A4  Comandi sulla seduta: `start(visitId, patientId)`, `get(visitId)`, `pause/resume/close/undo/redo(visitId)`,
 *      `joinedText(visitId)`, `subscribe(visitId, listener) → () => void` (il listener riceve la seduta).
 *  A5  Errori come eccezioni `ChairError` (o oggetti con `.code`), anche se restituite come Promise rifiutata.
 *  A6  `beginDictation(visitId, patientId) → runId`, `endDictation(runId)`;
 *      `deliverDictation(result)` restituisce un esito. La facciata accetta: l'appunto creato; `{ ok: true, segment }`;
 *      `{ ok: false, code, text }` / `{ accepted: false, ... }` / `{ rejected: { code, text } }`; oppure un
 *      `ChairError` lanciato (per `corsa-sconosciuta`). Tutto viene normalizzato in `DeliverOutcome`.
 *  A7  Un appunto aggiunto (a mano o da dettatura) va IN FONDO agli attivi. Annulla riporta lo stato osservabile
 *      (attivi, ordine, testi) esattamente a prima del comando annullato. La posizione dopo un "ripristina"
 *      esplicito non è fissata dal contratto: il modello di riferimento la legge dall'implementazione.
 *  A8  Un risultato di dettatura accettato entra nella pila di annullamento come un'aggiunta (regola 5).
 *  A10 In pausa sono ammessi anche annulla, ripristina e "ripristina dal cestino" (sono comandi manuali, regola 4).
 *      Un `update`/`redictate` con testo identico all'attuale è un'operazione nulla (regola 2): nessuna versione
 *      in più, nessuna voce nella pila. Le aggiunte manuali senza `processing` hanno `processing: 'sconosciuto'`.
 *  A9  `session.ts` esporta comandi puri con firme `(session, ref, ...args, now)`; `createSession(ref, now)`;
 *      `joinedText(session)`, `activeSegments(session)`. Usati solo in purity.test.ts.
 *  D1  dictation.ts esporta `DictationController` (classe) con costruttore a oggetto:
 *      `{ createRecognizer, engine, processing, onResult, onInterim, onStateChange }`. Il riconoscitore
 *      iniettato ha la forma Web Speech (vedi FakeRecognizer in fakes.ts: onresult/onerror/onend, start/stop/abort).
 *      Se Agente 2 ha astratto un'interfaccia diversa, va tradotta qui in `createQaController`.
 *  D2  Stato del controller leggibile da `state` (proprietà o getter) o `getState()`; ultimo errore da
 *      `error` / `lastError` come `{ code, message }`.
 *  D3  `stop()` restituisce una Promise che si risolve dopo onend o dopo il tempo massimo (~1,5 s).
 *  D4  Uscita dalla schermata / app in background: il controller espone uno fra `suspend()`, `onHidden()`,
 *      `handleVisibility(false)`, `interrupt()`; in mancanza la facciata usa `stop()` (la UI farebbe lo stesso).
 *  D5  `detectCapabilities(env)` (anche async) riceve un ambiente; la facciata gli passa un superinsieme di campi
 *      plausibili (vedi `buildEnv`). Restituisce un array (o una mappa per id) di `{ id, available, processing,
 *      needsConsent, reason }`. Il ripiego manuale è la voce con id diverso da 'webspeech-local'/'safari-online'.
 *  D6  Il testo consegnato è già passato da tidyDictation: gli scenari confrontano con `loose()` (maiuscole,
 *      punto finale) oppure usano frasi su cui tidyDictation non cambia nulla oltre la maiuscola.
 */
import type { ChairErrorCode, DictationResult, EngineId, Processing, SegmentSource } from '../types'
import type { FakeCtor, FakeRecognizer, BrowserProfile } from './fakes'
import { USER_AGENTS, VENDORS } from './fakes'

// ---------------------------------------------------------------------------------------------
// Forme attese dal contratto (copiate da FASE1-CONTRATTO.md: session.ts non è ancora disponibile)
// ---------------------------------------------------------------------------------------------

export interface QaVersion {
  text: string
  source: SegmentSource
  engine?: EngineId
  processing: Processing
  at: number
  reason: 'creato' | 'modificato' | 'ridettato' | 'annullato' | 'ripristinato'
}
export interface QaSegment {
  id: string
  visitId: string
  patientId: string
  seq: number
  source: SegmentSource
  engine?: EngineId
  processing: Processing
  rawText: string
  text: string
  incomplete: boolean
  versions: QaVersion[]
  createdAt: number
  updatedAt: number
  deleted: boolean
}
export interface QaSession {
  visitId: string
  patientId: string
  status: 'attiva' | 'in-pausa' | 'chiusa'
  segments: QaSegment[]
  undo: unknown[]
  redo: unknown[]
  createdAt: number
  updatedAt: number
}
export interface Ref {
  visitId: string
  patientId: string
}
export interface SegmentInput {
  id?: string
  text: string
  source: SegmentSource
  engine?: EngineId
  processing?: Processing
}
export type DeliverOutcome =
  | { accepted: true; segment?: QaSegment }
  | { accepted: false; code: ChairErrorCode | string; text: string }

/** Attivi in ordine di seq (non cancellati). */
export function active(s: QaSession | undefined): QaSegment[] {
  return (s?.segments ?? []).filter((x) => !x.deleted).sort((a, b) => a.seq - b.seq)
}

// ---------------------------------------------------------------------------------------------
// Caricamento dei moduli (pigro, tollerante all'assenza)
// ---------------------------------------------------------------------------------------------

const loaders = import.meta.glob(['../session.ts', '../manager.ts', '../dictation.ts']) as Record<
  string,
  () => Promise<Record<string, unknown>>
>

type AnyFn = (...args: unknown[]) => unknown
type AnyObj = Record<string, unknown>

async function load(name: 'session' | 'manager' | 'dictation'): Promise<AnyObj> {
  const loader = loaders[`../${name}.ts`]
  if (!loader) {
    throw new Error(
      `QA: src/domain/chair/${name}.ts non esiste ancora (scenario scritto dal contratto prima dell'implementazione).`,
    )
  }
  return loader()
}

function pick(mod: AnyObj, names: string[], what: string): unknown {
  for (const n of names) if (mod[n] !== undefined) return mod[n]
  throw new Error(`QA adapter: nessuna esportazione per ${what} fra ${names.join(', ')}. Esportazioni: ${Object.keys(mod).join(', ')}`)
}

function isClass(f: unknown): boolean {
  return typeof f === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(f))
}

function make(f: unknown, ...args: unknown[]): AnyObj {
  if (isClass(f)) return new (f as new (...a: unknown[]) => AnyObj)(...args)
  return (f as AnyFn)(...args) as AnyObj
}

function call(obj: AnyObj, path: string, ...args: unknown[]): unknown {
  const parts = path.split('.')
  let target: AnyObj = obj
  for (const p of parts.slice(0, -1)) target = target[p] as AnyObj
  const fn = target?.[parts[parts.length - 1]]
  if (typeof fn !== 'function') throw new Error(`QA adapter: metodo ${path} assente`)
  return (fn as AnyFn).apply(target, args)
}

/** Esegue `fn` e restituisce il codice ChairError (o undefined se non lancia). */
export async function codeOf(fn: () => unknown): Promise<string | undefined> {
  try {
    await fn()
    return undefined
  } catch (e) {
    const code = (e as { code?: unknown })?.code
    if (typeof code === 'string') return code
    throw e
  }
}

// ---------------------------------------------------------------------------------------------
// Facciata del motore degli appunti (manager.ts)
// ---------------------------------------------------------------------------------------------

export interface QaManager {
  start(ref: Ref): Promise<QaSession>
  get(visitId: string): Promise<QaSession | undefined>
  add(ref: Ref, input: SegmentInput): Promise<QaSegment>
  update(ref: Ref, id: string, text: string): Promise<unknown>
  redictate(ref: Ref, id: string, input: Omit<SegmentInput, 'id'>): Promise<unknown>
  remove(ref: Ref, id: string): Promise<unknown>
  restore(ref: Ref, id: string): Promise<unknown>
  reorder(ref: Ref, ids: string[]): Promise<unknown>
  pause(ref: Ref): Promise<unknown>
  resume(ref: Ref): Promise<unknown>
  close(ref: Ref): Promise<unknown>
  undo(ref: Ref): Promise<unknown>
  redo(ref: Ref): Promise<unknown>
  joinedText(visitId: string): Promise<string>
  subscribe(visitId: string, listener: (s: QaSession) => void): () => void
  beginDictation(ref: Ref): Promise<string>
  endDictation(runId: string): Promise<void>
  deliver(result: DictationResult): Promise<DeliverOutcome>
  /** L'oggetto vero, per prove che vogliono toccarlo. */
  raw: AnyObj
}

export interface ManagerDeps {
  now?: () => number
}

export async function createQaManager(deps: ManagerDeps = {}): Promise<QaManager> {
  const mod = await load('manager')
  let n = 0
  const newId = () => `qa-id-${++n}`
  let repo: AnyObj | undefined
  try {
    const Repo = pick(mod, ['InMemoryChairRepository', 'MemoryChairRepository', 'createInMemoryChairRepository', 'createMemoryChairRepository', 'inMemoryChairRepository', 'memoryChairRepository'], 'repo in memoria')
    repo = make(Repo)
  } catch {
    repo = undefined // il manager crea da sé il repo in memoria
  }
  const M = pick(mod, ['ChairSessionManager', 'createChairSessionManager', 'createChairManager'], 'ChairSessionManager')
  const m = make(M, { repo, now: deps.now, newId })

  const deliver = async (result: DictationResult): Promise<DeliverOutcome> => {
    let out: unknown
    try {
      out = await call(m, 'deliverDictation', result)
    } catch (e) {
      const code = (e as { code?: unknown })?.code
      if (typeof code === 'string') return { accepted: false, code, text: result.text }
      throw e
    }
    const o = (out ?? {}) as AnyObj
    const rej = (o.rejected ?? o.rejection) as AnyObj | undefined
    if (rej && typeof rej === 'object') return { accepted: false, code: String(rej.code), text: String(rej.text ?? result.text) }
    if (o.ok === false || o.accepted === false) return { accepted: false, code: String(o.code ?? o.reason), text: String(o.text ?? result.text) }
    const seg = (o.segment ?? (typeof o.id === 'string' && 'rawText' in o ? o : undefined)) as QaSegment | undefined
    return { accepted: true, segment: seg }
  }

  return {
    raw: m,
    start: async (r) => (await call(m, 'start', r.visitId, r.patientId)) as QaSession,
    get: async (v) => (await call(m, 'get', v)) as QaSession | undefined,
    add: async (r, input) => {
      const out = (await call(m, 'segments.add', r, input)) as AnyObj
      // Se restituisce la seduta, si cerca l'appunto appena creato.
      if (out && Array.isArray(out.segments)) {
        const segs = out.segments as QaSegment[]
        return (input.id ? segs.find((s) => s.id === input.id) : segs[segs.length - 1]) as QaSegment
      }
      return out as unknown as QaSegment
    },
    update: async (r, id, text) => call(m, 'segments.update', r, id, text),
    redictate: async (r, id, input) => call(m, 'segments.redictate', r, id, input),
    remove: async (r, id) => call(m, 'segments.remove', r, id),
    restore: async (r, id) => call(m, 'segments.restore', r, id),
    reorder: async (r, ids) => call(m, 'segments.reorder', r, ids),
    // Giro 2: i comandi di seduta ricevono il SessionRef completo (contratto, "Agente 1" punto 1).
    pause: async (r) => call(m, 'pause', r),
    resume: async (r) => call(m, 'resume', r),
    close: async (r) => call(m, 'close', r),
    undo: async (r) => call(m, 'undo', r),
    redo: async (r) => call(m, 'redo', r),
    joinedText: async (v) => String(await call(m, 'joinedText', v)),
    subscribe: (v, l) => call(m, 'subscribe', v, l) as () => void,
    beginDictation: async (r) => String(await call(m, 'beginDictation', r.visitId, r.patientId)),
    endDictation: async (runId) => {
      if (typeof m.endDictation === 'function') await call(m, 'endDictation', runId)
    },
    deliver,
  }
}

/** Risultato di dettatura sintetico. */
export function dictationResult(runId: string, text: string, over: Partial<DictationResult> = {}): DictationResult {
  return { text, engine: 'webspeech-local', processing: 'dichiarato-dal-browser', incomplete: false, runId, at: Date.now(), ...over }
}

// ---------------------------------------------------------------------------------------------
// Facciata dei comandi puri (session.ts)
// ---------------------------------------------------------------------------------------------

export interface QaPure {
  createSession(ref: Ref, now: number): QaSession
  addSegment(s: QaSession, ref: Ref, input: SegmentInput, now: number): QaSession
  editSegment(s: QaSession, ref: Ref, id: string, text: string, now: number): QaSession
  redictateSegment(s: QaSession, ref: Ref, id: string, input: Omit<SegmentInput, 'id'>, now: number): QaSession
  removeSegment(s: QaSession, ref: Ref, id: string, now: number): QaSession
  restoreSegment(s: QaSession, ref: Ref, id: string, now: number): QaSession
  reorderSegments(s: QaSession, ref: Ref, ids: string[], now: number): QaSession
  pauseSession(s: QaSession, now: number): QaSession
  resumeSession(s: QaSession, now: number): QaSession
  closeSession(s: QaSession, now: number): QaSession
  undo(s: QaSession, now: number): QaSession
  redo(s: QaSession, now: number): QaSession
  joinedText(s: QaSession): string
  activeSegments(s: QaSession): QaSegment[]
}

const selfRef = (s: QaSession): Ref => ({ visitId: s?.visitId, patientId: s?.patientId })

export async function loadPure(): Promise<QaPure> {
  const mod = await load('session')
  const f = (name: string) => {
    const fn = mod[name]
    if (typeof fn !== 'function') throw new Error(`QA adapter: session.ts non esporta ${name}`)
    return fn as AnyFn
  }
  return {
    // Giro 2: createSession(visitId, patientId, now); pausa/ripresa/chiusura/annulla/ripristina ricevono anche il
    // SessionRef (contratto, "Agente 1" punto 1). La facciata usa il ref della seduta stessa; editSegment
    // riceve { text } (EditSegmentInput).
    createSession: (ref, now) => f('createSession')(ref.visitId, ref.patientId, now) as QaSession,
    addSegment: (s, ref, input, now) => f('addSegment')(s, ref, input, now) as QaSession,
    editSegment: (s, ref, id, text, now) => f('editSegment')(s, ref, id, { text }, now) as QaSession,
    redictateSegment: (s, ref, id, input, now) => f('redictateSegment')(s, ref, id, input, now) as QaSession,
    removeSegment: (s, ref, id, now) => f('removeSegment')(s, ref, id, now) as QaSession,
    restoreSegment: (s, ref, id, now) => f('restoreSegment')(s, ref, id, now) as QaSession,
    reorderSegments: (s, ref, ids, now) => f('reorderSegments')(s, ref, ids, now) as QaSession,
    pauseSession: (s, now) => f('pauseSession')(s, selfRef(s), now) as QaSession,
    resumeSession: (s, now) => f('resumeSession')(s, selfRef(s), now) as QaSession,
    closeSession: (s, now) => f('closeSession')(s, selfRef(s), now) as QaSession,
    undo: (s, now) => f('undo')(s, selfRef(s), now) as QaSession,
    redo: (s, now) => f('redo')(s, selfRef(s), now) as QaSession,
    joinedText: (s) => String(f('joinedText')(s)),
    activeSegments: (s) => f('activeSegments')(s) as QaSegment[],
  }
}

// ---------------------------------------------------------------------------------------------
// Facciata del controller di dettatura (dictation.ts)
// ---------------------------------------------------------------------------------------------

export type ControllerState = 'inattivo' | 'preparazione' | 'ascolto' | 'in-pausa' | 'arresto' | 'errore'

export interface QaController {
  start(runId: string): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  stop(): Promise<void>
  /** Pagina nascosta / pagehide / uscita dalla schermata (D4). */
  hide(): Promise<void>
  state(): ControllerState
  error(): { code: string; message: string } | undefined
  raw: AnyObj
}

export interface ControllerHooks {
  /** Restituisce un nuovo riconoscitore finto a ogni richiesta (il controller può ricrearlo al riavvio). */
  createRecognizer: () => FakeRecognizer
  engine?: EngineId
  processing?: Processing
  onFinal: (r: DictationResult) => void
  onInterim?: (text: string) => void
  onState?: (s: ControllerState) => void
  /** La pagina è visibile? (per il riavvio automatico dopo il silenzio) */
  isVisible?: () => boolean
  now?: () => number
}

export async function createQaController(h: ControllerHooks): Promise<QaController> {
  const mod = await load('dictation')
  const web = await loadWebSpeech()
  const C = pick(mod, ['DictationController'], 'DictationController')
  const engine = h.engine ?? 'webspeech-local'
  // Giro 2 (D1): il riconoscitore passa dall'adattatore VERO (createWebSpeechRecognizer di
  // src/ui/dictation/webSpeech.ts), come in produzione: è lui a chiedere processLocally (C10), lang, continuous...
  // Il costruttore finto restituisce il FakeRecognizer della prova (new su una funzione che restituisce un oggetto).
  const createWeb = web.createWebSpeechRecognizer as (ctor: unknown, engine: EngineId) => unknown
  const ctorFromHook = function QaCtor() {
    return h.createRecognizer()
  } as unknown
  // Nessun `prepare`: available()/install() sono provati in capabilities/useDictation; qui l'ascolto parte subito.
  const c = make(C, {
    createRecognizer: (e: EngineId) => createWeb(ctorFromHook, e),
    onResult: h.onFinal,
    isVisible: h.isVisible ?? (() => true),
    ...(h.now ? { timers: { now: h.now, setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (x: unknown) => clearTimeout(x as ReturnType<typeof setTimeout>) } } : {}),
  })
  type Snap = { state: ControllerState; interim: string; error?: { code: string; message: string } }
  const snap = () => (c.getSnapshot as () => Snap)()
  // D1/D2: intermedi e stato si leggono dall'istantanea (subscribe), non da callback dedicate.
  let lastInterim = ''
  let lastState = snap().state
  ;(c.subscribe as (l: (s: Snap) => void) => () => void)((x) => {
    if (x.interim !== lastInterim) {
      lastInterim = x.interim
      if (x.interim) h.onInterim?.(x.interim)
    }
    if (x.state !== lastState) {
      lastState = x.state
      h.onState?.(x.state)
    }
  })
  return {
    raw: c,
    // Giro 2: start({ runId, engine }) (contratto, "Agente 2" API).
    start: async (runId) => {
      await call(c, 'start', { runId, engine })
    },
    pause: async () => {
      await call(c, 'pause')
    },
    resume: async () => {
      call(c, 'resume')
    },
    stop: async () => {
      await call(c, 'stop')
    },
    // Giro 2 (D4): handleHidden().
    hide: async () => {
      await call(c, 'handleHidden')
    },
    state: () => snap().state,
    error: () => snap().error,
  }
}

const webLoaders = import.meta.glob(['../../../ui/dictation/webSpeech.ts']) as Record<string, () => Promise<Record<string, unknown>>>
/** L'adattatore reale (DOM): caricato in modo pigro, così src/domain non dipende dai tipi DOM in tsc. */
async function loadWebSpeech(): Promise<AnyObj> {
  const l = webLoaders['../../../ui/dictation/webSpeech.ts']
  if (!l) throw new Error('QA: src/ui/dictation/webSpeech.ts assente')
  return l()
}

// ---------------------------------------------------------------------------------------------
// Facciata del rilevamento capacità (dictation.ts)
// ---------------------------------------------------------------------------------------------

export interface EnvSpec {
  browser: BrowserProfile
  /** Costruttore finto; assente = il browser non ha riconoscimento vocale. */
  ctor?: FakeCtor
  /** Esposto come webkitSpeechRecognition invece che SpeechRecognition (Safari, Chrome Android). */
  prefixed?: boolean
  /** Consenso alla dettatura online di Safari salvato sul dispositivo. */
  onlineConsent?: boolean
  /** PWA sulla Home (display-mode standalone). */
  standalone?: boolean
  online?: boolean
}

export interface QaCapability {
  id: string
  available: boolean
  processing: Processing
  needsConsent: boolean
  reason?: string
}

export async function detect(spec: EnvSpec): Promise<QaCapability[]> {
  const mod = await load('dictation')
  const web = await loadWebSpeech()
  const fn = pick(mod, ['detectCapabilities'], 'detectCapabilities') as AnyFn
  // Giro 2 (D5): detectCapabilities riceve un DictationEnv già letto. Lo si legge con l'adattatore VERO
  // (readDictationEnv su una finta `window`), poi si imposta il consenso (che in produzione sta in localStorage).
  const ua = USER_AGENTS[spec.browser]
  const fakeWindow = {
    SpeechRecognition: spec.prefixed ? undefined : spec.ctor,
    webkitSpeechRecognition: spec.prefixed ? spec.ctor : undefined,
    navigator: { userAgent: ua, vendor: VENDORS[spec.browser], maxTouchPoints: /iPhone|iPad|Android/.test(ua) ? 5 : 0, standalone: spec.standalone ? true : undefined },
    matchMedia: () => ({ matches: !!spec.standalone }),
  }
  const env = (await (web.readDictationEnv as AnyFn)(fakeWindow)) as AnyObj
  const out = (await fn({ ...env, consentOnline: !!spec.onlineConsent })) as AnyObj
  return Object.values(out.engines as Record<string, QaCapability>)
}

export function capById(caps: QaCapability[], id: EngineId): QaCapability | undefined {
  return caps.find((c) => c.id === id)
}
export function manualCap(caps: QaCapability[]): QaCapability | undefined {
  // Giro 2: il ripiego manuale è la voce 'tastiera'.
  return caps.find((c) => c.id === 'tastiera')
}
