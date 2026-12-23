/**
 * In poltrona v2, Fase 1 — motore di dettatura (puro, senza DOM).
 *
 * Contiene:
 * 1. il rilevamento delle capacità del dispositivo, `detectCapabilities(env)`: l'ambiente (browser,
 *    sistema, risposta di `available()`, consenso) arriva da fuori, così si prova ogni piattaforma
 *    senza un browser vero (l'adattatore reale è src/ui/dictation/webSpeech.ts);
 * 2. la macchina a stati `DictationController`, con il riconoscitore e i timer iniettati.
 *
 * Regole (docs/in-poltrona/FASE1-CONTRATTO.md, "Motore di dettatura"):
 * - niente audio: questo modulo vede solo testo, non registra, non salva, non chiama la rete;
 * - niente cloud scelto in automatico: Safari online solo con consenso salvato sul dispositivo;
 * - "locale" non è mai un fatto verificato dall'app: è `'dichiarato-dal-browser'` (C10);
 * - nessun testo perso all'arresto (C9): `stop()` aspetta `onend` (o ~1,5 s) e consegna i definitivi;
 *   un intermedio rimasto senza definitivo diventa un risultato `incomplete: true`.
 */
import type { DictationResult, EngineId, Processing } from './types'
import { tidyDictation } from '../tidyDictation'

// ───────────────────────────── Capacità ─────────────────────────────

/** Risposte possibili di `SpeechRecognition.available()` (Web Speech API). */
export type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable'

/**
 * Descrizione dell'ambiente, raccolta dall'adattatore (src/ui/dictation/webSpeech.ts → `readDictationEnv`).
 * Tutti i campi sono fatti osservabili dal browser, nessuno è una garanzia sul trattamento dell'audio.
 */
export interface DictationEnv {
  /** Esiste `SpeechRecognition` o `webkitSpeechRecognition`. */
  hasSpeechRecognition: boolean
  /** Il costruttore ha `available()` (API per il riconoscimento sul dispositivo, Chrome/Edge 139+, Firefox 161+). */
  hasAvailableApi: boolean
  /**
   * Risposta di `available({ langs: ['it-IT'], processLocally: true })`.
   * `'errore'` = la chiamata ha lanciato un'eccezione; `undefined` = non ancora chiesta.
   */
  availability?: Availability | 'errore'
  /** Motore WebKit: Safari su Mac, e qualunque browser su iPhone/iPad (anche Chrome e Firefox per iOS). */
  isWebKit: boolean
  isIOS: boolean
  isAndroid: boolean
  /** Web app aggiunta alla schermata Home (display-mode standalone o navigator.standalone). */
  standalone: boolean
  /** Consenso alla dettatura online di Safari salvato su questo dispositivo (ONLINE_KEY). */
  consentOnline: boolean
}

/** Il microfono della tastiera e la scrittura a mano: sempre disponibili, non sono un motore dell'app. */
export type EngineChoice = EngineId | 'tastiera'

/** Perché un motore è (o non è) disponibile. */
export type CapabilityReason =
  /** `available()` ha risposto 'available': il browser dichiara il riconoscimento sul dispositivo. */
  | 'locale-dichiarato'
  /** `available()` ha risposto 'downloadable'/'downloading': serve `install()` (al tocco su "Detta"). */
  | 'locale-da-scaricare'
  /** `available()` c'è ma ha risposto 'unavailable' o ha lanciato un errore. */
  | 'locale-non-disponibile'
  /** Il browser non ha la Web Speech API. */
  | 'nessuna-api'
  /** Il browser riconosce la voce solo tramite server (Chrome Android, Firefox/Chrome senza API locale…). */
  | 'solo-online'
  /** Safari/WebKit: la dettatura passa dai server Apple, manca il consenso. */
  | 'consenso-mancante'
  /** Safari/WebKit: consenso dato su questo dispositivo. */
  | 'consenso-dato'
  /** Il motore non riguarda questo browser (es. Safari online fuori da WebKit). */
  | 'non-pertinente'
  /** Tastiera: sempre disponibile. */
  | 'sempre'

export interface EngineCapability {
  id: EngineChoice
  /** Si può usare adesso, senza altre domande all'utente. */
  available: boolean
  /** Dove avviene il riconoscimento, per quanto l'app può saperlo (mai "verificato"). */
  processing: Processing
  /** Va chiesto un consenso esplicito prima di usarlo. */
  needsConsent: boolean
  reason: CapabilityReason
}

export interface Capabilities {
  engines: Record<EngineChoice, EngineCapability>
  /**
   * Il motore da usare al tocco su "Detta": quello locale se disponibile o scaricabile; Safari online solo
   * se il consenso è già stato dato (scelta esplicita dell'utente); altrimenti la tastiera.
   */
  preferred: EngineChoice
  /** Il motore locale si può usare subito o dopo lo scaricamento dell'italiano. */
  localPossible: boolean
  /** Safari online si può offrire (chiedendo il consenso se manca). Mai vero su Android. */
  onlinePossible: boolean
}

/** Rilevamento delle capacità, puro: stesso ambiente → stessa risposta. */
export function detectCapabilities(env: DictationEnv): Capabilities {
  const sr = env.hasSpeechRecognition
  const api = sr && env.hasAvailableApi
  const a = env.availability
  const localReady = api && a === 'available'
  const localDownload = api && (a === 'downloadable' || a === 'downloading')
  const localPossible = localReady || localDownload

  const local: EngineCapability = {
    id: 'webspeech-local',
    available: localReady,
    processing: 'dichiarato-dal-browser',
    needsConsent: false,
    reason: !sr ? 'nessuna-api' : !api ? 'solo-online' : localReady ? 'locale-dichiarato' : localDownload ? 'locale-da-scaricare' : 'locale-non-disponibile',
  }

  // Safari online: solo WebKit (Apple), mai Android, e solo se il motore locale non c'è.
  const onlinePossible = sr && env.isWebKit && !env.isAndroid && !localPossible
  const online: EngineCapability = {
    id: 'safari-online',
    available: onlinePossible && env.consentOnline,
    processing: 'server',
    needsConsent: true,
    reason: !sr ? 'nessuna-api' : !onlinePossible ? 'non-pertinente' : env.consentOnline ? 'consenso-dato' : 'consenso-mancante',
  }

  const keyboard: EngineCapability = { id: 'tastiera', available: true, processing: 'sconosciuto', needsConsent: false, reason: 'sempre' }

  const preferred: EngineChoice = localPossible ? 'webspeech-local' : online.available ? 'safari-online' : 'tastiera'
  return { engines: { 'webspeech-local': local, 'safari-online': online, tastiera: keyboard }, preferred, localPossible, onlinePossible }
}

/** Il trattamento di un motore dell'app. Il motore locale è soltanto dichiarato dal browser (C10). */
export function processingOf(engine: EngineId): Processing {
  return engine === 'webspeech-local' ? 'dichiarato-dal-browser' : 'server'
}

/** Etichetta onesta per l'interfaccia: non afferma mai come fatto che l'audio resta sul telefono. */
export function processingLabel(p: Processing): string {
  switch (p) {
    case 'dichiarato-dal-browser':
      return 'Sul dispositivo secondo il browser (l’app non può verificarlo)'
    case 'server':
      return 'Passa da server esterni'
    case 'sconosciuto':
      return 'Non verificabile dall’app'
  }
}

// ───────────────────────────── Errori ─────────────────────────────

/** Codici della Web Speech API più quelli dell'app. */
export type DictationErrorCode =
  | 'not-allowed'
  | 'service-not-allowed'
  | 'audio-capture'
  | 'network'
  | 'language-not-supported'
  | 'bad-grammar'
  | 'phrases-not-supported'
  /** L'app: riconoscimento locale non disponibile (né scaricabile) → tastiera. */
  | 'locale-non-disponibile'
  /** L'app: `start()` del riconoscitore ha lanciato un'eccezione. */
  | 'avvio-fallito'
  /** L'app: il browser ha chiuso l'ascolto più di 5 volte in 10 s. */
  | 'troppi-riavvii'
  /** Codice sconosciuto del browser (resta in `raw`). */
  | 'sconosciuto'

export interface DictationError {
  code: DictationErrorCode
  /** Messaggio in italiano per l'interfaccia. */
  message: string
  /** Codice originale del browser, se c'era. */
  raw?: string
}

/** Testo dell'aiuto che rimanda al microfono della tastiera (stesso testo di sempre, riesportato da src/ui/useDictation). */
export const KEYBOARD_HINT =
  'Su questo telefono la dettatura dell’app non può funzionare senza internet, quindi è spenta per privacy. Tocca il campo delle note e usa il microfono della tastiera.'

const KNOWN: ReadonlySet<string> = new Set([
  'not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported', 'bad-grammar', 'phrases-not-supported',
  'locale-non-disponibile', 'avvio-fallito', 'troppi-riavvii',
])

/** Da codice del browser (o dell'app) a errore con messaggio italiano. */
export function dictationError(raw: string, engine?: EngineId): DictationError {
  const code = (KNOWN.has(raw) ? raw : 'sconosciuto') as DictationErrorCode
  return { code, message: errorMessage(code, engine), raw }
}

export function errorMessage(code: DictationErrorCode, engine?: EngineId): string {
  switch (code) {
    case 'not-allowed':
      return 'Il microfono non è consentito: abilitalo nelle impostazioni del browser.'
    case 'service-not-allowed':
      return 'La dettatura non è disponibile in questo browser.'
    case 'audio-capture':
      return 'Nessun microfono trovato.' // testo di prima della Fase 1: i testi sono di Codex (revisione finale #8)
    case 'network':
      return engine === 'safari-online' ? 'Senza internet la dettatura di Safari non funziona: usa il microfono della tastiera.' : KEYBOARD_HINT
    case 'language-not-supported':
      return 'Italiano non disponibile per la dettatura.'
    case 'locale-non-disponibile':
      return KEYBOARD_HINT
    case 'avvio-fallito':
      return 'La dettatura non è partita: riprova.'
    case 'troppi-riavvii':
      return 'La dettatura si è fermata più volte di seguito: tocca di nuovo per riprendere.'
    case 'bad-grammar':
    case 'phrases-not-supported':
    case 'sconosciuto':
      return 'La dettatura si è interrotta.'
  }
}

// ───────────────────────────── Riconoscitore iniettato ─────────────────────────────

/** Un risultato del riconoscitore (sottoinsieme di SpeechRecognitionResult). */
export interface RecognizerResult {
  readonly isFinal: boolean
  readonly 0: { readonly transcript: string }
}

/** Evento dei risultati (sottoinsieme di SpeechRecognitionEvent): `results` è l'elenco di tutto l'ascolto in corso. */
export interface RecognizerResultEvent {
  resultIndex: number
  results: ArrayLike<RecognizerResult>
}

/**
 * Il riconoscitore vocale, come lo vede il controller. L'adattatore reale avvolge
 * `SpeechRecognition`; i test usano un finto riconoscitore. Dopo `stop()` il riconoscitore può ancora
 * mandare risultati, poi chiama `onend`; dopo `abort()` non manda più risultati.
 */
export interface Recognizer {
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: RecognizerResultEvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

/** Orologio e timer iniettati (i test usano un orologio finto). */
export interface DictationTimers {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const realTimers: DictationTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}

export interface DictationControllerOptions {
  /** Crea un riconoscitore per il motore scelto (uno per ogni `start()` o dopo un riconoscitore perso). */
  createRecognizer(engine: EngineId): Recognizer
  /**
   * Prepara il motore prima di ascoltare (solo 'webspeech-local': `available()` / `install()`).
   * `onDownload` va chiamato se parte lo scaricamento dell'italiano. false → errore 'locale-non-disponibile'.
   * Safari online non ha preparazione: `start()` deve chiamare il riconoscitore dentro il tocco.
   */
  prepare?(engine: EngineId, onDownload: () => void): Promise<boolean>
  /**
   * Ogni risultato definitivo (o intermedio salvato all'uscita, `incomplete: true`). Può restituire una promessa
   * (es. `deliverDictation`): se viene rifiutata, l'errore va a `onDeliveryError` e non diventa mai un rifiuto
   * non gestito (revisione finale #2). La UI deve comunque mostrare gli esiti `ok: false` di deliverDictation.
   */
  onResult(result: DictationResult): unknown
  /** Parlare conta come attività (niente blocco automatico a metà frase). */
  onActivity?(): void
  /** Se `onResult` lancia un'eccezione o la sua promessa viene rifiutata: il controller continua, l'errore arriva qui. */
  onDeliveryError?(err: unknown, result: DictationResult): void
  /** La pagina è visibile? Il riavvio automatico avviene solo se sì. Predefinito: sempre visibile. */
  isVisible?(): boolean
  timers?: DictationTimers
  /** Attesa massima di `onend` dopo `stop()`/`pause()`. Predefinito 1500 ms. */
  stopTimeoutMs?: number
  /** Riavvii automatici ammessi nella finestra. Predefinito 5. */
  restartLimit?: number
  /** Finestra dei riavvii, ms. Predefinito 10 000. */
  restartWindowMs?: number
}

/**
 * Stati: `inattivo → preparazione → ascolto ⇄ in-pausa → arresto → inattivo`, più `errore`
 * (da cui si riparte con `start()`).
 */
export type DictationState = 'inattivo' | 'preparazione' | 'ascolto' | 'in-pausa' | 'arresto' | 'errore'

export interface DictationSnapshot {
  state: DictationState
  /** Testo provvisorio, solo da mostrare: non è un risultato. */
  interim: string
  error?: DictationError
  runId?: string
  engine?: EngineId
  processing?: Processing
  /** In preparazione è partito lo scaricamento dell'italiano. */
  downloading: boolean
  /** Riavvii automatici dall'ultimo `start()`. */
  restarts: number
  /** Risultati consegnati dall'ultimo `start()` (definitivi + incompleti). */
  delivered: number
  /** Eventi arrivati da un riconoscitore già chiuso, ignorati (dopo il tempo massimo di `stop()`). */
  ignoredLate: number
}

export interface StartOptions {
  /** Il "biglietto" della corsa (ChairSessionManager.beginDictationSync / beginDictation): ogni risultato lo porta con sé. */
  runId: string
  engine: EngineId
}

interface Leg {
  rec: Recognizer
  /** Indici dei risultati definitivi già consegnati in questo ascolto. */
  finals: Set<number>
  interim: string
  /** `onend` ricevuto per questo ascolto. */
  ended: boolean
}

/** Corsa e motore a cui appartiene un risultato (quella del riconoscitore che l'ha prodotto). */
interface RunCtx {
  runId: string
  engine: EngineId
  processing: Processing
}

/** Un riconoscitore di una corsa già chiusa che sta ancora consegnando gli ultimi risultati (vedi `handOff`). */
interface Drain {
  /** Chiude subito: consegna l'intermedio rimasto come incompleto; `abort` ferma il riconoscitore. */
  finish(abort: boolean): void
}

interface Waiter {
  promise: Promise<void>
  resolve: () => void
  timer?: unknown
}

function waiter(): Waiter {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

/**
 * Macchina a stati della dettatura. Una istanza per schermata (o per `useDictation`).
 * Tutti i metodi sono sicuri contro la doppia pressione: un comando che non ha senso nello stato attuale
 * non fa niente.
 */
export class DictationController {
  private readonly o: Required<Pick<DictationControllerOptions, 'stopTimeoutMs' | 'restartLimit' | 'restartWindowMs'>> & DictationControllerOptions
  private readonly t: DictationTimers
  private snap: DictationSnapshot = { state: 'inattivo', interim: '', downloading: false, restarts: 0, delivered: 0, ignoredLate: 0 }
  private readonly listeners = new Set<(s: DictationSnapshot) => void>()
  private leg: Leg | null = null
  /** L'utente vuole ascoltare (ascolto, non in pausa né in arresto). */
  private want = false
  private startToken = 0
  private stopping: Waiter | null = null
  private pausing: Waiter | null = null
  private restartTimes: number[] = []
  /** Vecchie corse che finiscono di consegnare mentre ne è già partita una nuova (revisione finale #1). */
  private readonly drains = new Set<Drain>()
  private starting: Promise<boolean> | null = null
  /** Istante dell'ultimo risultato consegnato (per tenere `at` strettamente crescente). */
  private lastAt = Number.NEGATIVE_INFINITY

  constructor(options: DictationControllerOptions) {
    this.o = { stopTimeoutMs: 1500, restartLimit: 5, restartWindowMs: 10_000, ...options }
    this.t = options.timers ?? realTimers
  }

  /** Stato attuale (oggetto nuovo a ogni cambiamento: va bene per useSyncExternalStore). */
  getSnapshot = (): DictationSnapshot => this.snap

  /** Ascolta i cambiamenti di stato. Restituisce la funzione per smettere. */
  subscribe = (listener: (s: DictationSnapshot) => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Inizia una corsa di dettatura. Risolve true se l'ascolto è partito.
   * Senza `prepare` (Safari online) il riconoscitore parte in modo sincrono, dentro il tocco.
   * Doppia pressione (stesso `runId`): se sta già preparando o ascoltando non fa niente e restituisce la
   * promessa della prima pressione (o false se l'ascolto era già partito in modo sincrono).
   * Durante un arresto, o con una corsa DIVERSA mentre si ascolta (es. cambio paziente senza "Fine"), NON
   * aspetta (revisione finale #1): la corsa in corso passa a un "riconoscitore in chiusura" che continua a
   * consegnare i suoi definitivi col VECCHIO runId (e l'intermedio rimasto come incompleto a `onend` o dopo
   * ~1,5 s), e il nuovo riconoscitore viene creato e avviato nella stessa chiamata, cioè dentro il tocco
   * (Safari online rifiuta `start()` fuori dal gesto). Se il nuovo `start()` lancia perché il vecchio tiene
   * ancora il microfono, il vecchio viene chiuso subito (intermedio salvato) e si riprova una volta.
   * Le promesse di `stop()`/`pause()` della vecchia corsa si risolvono quando ha consegnato tutto (C9).
   */
  start(opts: StartOptions): Promise<boolean> {
    const s = this.snap.state
    if (s === 'arresto' && this.stopping) this.handOff()
    else if (s === 'preparazione' || s === 'ascolto' || s === 'in-pausa') {
      if (opts.runId === this.snap.runId) return this.starting ?? Promise.resolve(false)
      this.handOff()
    }
    const token = ++this.startToken
    this.restartTimes = []
    this.set({ state: 'preparazione', interim: '', error: undefined, runId: opts.runId, engine: opts.engine, processing: processingOf(opts.engine), downloading: false, restarts: 0, delivered: 0 })
    const prepare = opts.engine === 'webspeech-local' ? this.o.prepare : undefined
    if (!prepare) {
      const ok = this.begin()
      return Promise.resolve(ok)
    }
    const p = (async () => {
      let ok = false
      try {
        ok = await prepare(opts.engine, () => token === this.startToken && this.set({ downloading: true }))
      } catch {
        ok = false
      }
      if (token !== this.startToken || this.snap.state !== 'preparazione') return false // annullato da stop()
      if (!ok) {
        this.set({ state: 'errore', downloading: false, error: dictationError('locale-non-disponibile', opts.engine) })
        return false
      }
      this.set({ downloading: false })
      return this.begin()
    })()
    this.starting = p
    void p.finally(() => {
      if (this.starting === p) this.starting = null
    })
    return p
  }

  /** Mette in pausa: ferma il riconoscimento ma tiene la corsa. Risolve quando gli ultimi risultati sono arrivati. */
  pause(): Promise<void> {
    if (this.snap.state === 'in-pausa') return this.pausing?.promise ?? Promise.resolve()
    if (this.snap.state !== 'ascolto' || !this.leg) return Promise.resolve()
    this.want = false
    this.set({ state: 'in-pausa' })
    const w = waiter()
    this.pausing = w
    const leg = this.leg
    w.timer = this.t.setTimeout(() => this.endPause(leg, true), this.o.stopTimeoutMs)
    try {
      leg.rec.stop()
    } catch {
      this.endPause(leg, true)
    }
    return w.promise
  }

  /** Riprende dopo la pausa (sincrono: va chiamato dentro il tocco). Restituisce true se l'ascolto riparte. */
  resume(): boolean {
    if (this.snap.state !== 'in-pausa') return this.snap.state === 'ascolto'
    this.want = true
    this.set({ state: 'ascolto' })
    // Pausa non ancora conclusa (onend in arrivo): il riavvio avviene in onend senza contare come riavvio automatico.
    if (this.leg && !this.leg.ended) return true
    return this.relaunch(false)
  }

  /**
   * Ferma la corsa. Risolve dopo `onend` del riconoscitore o dopo il tempo massimo (~1,5 s): nel frattempo
   * i risultati definitivi vengono consegnati e l'intermedio rimasto diventa `incomplete: true` (C9).
   * Più chiamate restituiscono la stessa promessa.
   */
  stop(): Promise<void> {
    if (this.stopping) return this.stopping.promise
    const s = this.snap.state
    if (s === 'preparazione') {
      this.startToken++
      this.set({ state: 'inattivo', downloading: false })
      return Promise.resolve()
    }
    if (s !== 'ascolto' && s !== 'in-pausa') return Promise.resolve()
    this.want = false
    const w = waiter()
    this.stopping = w
    this.set({ state: 'arresto' })
    const leg = this.leg
    if (!leg || leg.ended) {
      this.settle(false)
      return w.promise
    }
    w.timer = this.t.setTimeout(() => this.settle(true), this.o.stopTimeoutMs)
    try {
      leg.rec.stop()
    } catch {
      this.settle(true)
    }
    return w.promise
  }

  /**
   * Annulla la frase in corso (es. "Annulla" mentre si detta): ferma il riconoscimento SENZA consegnare
   * l'intermedio rimasto, che viene scartato. Ciò che è già stato consegnato (definitivi, intermedi già salvati
   * come incompleti da una pausa) resta. Gli eventi che il riconoscitore manda dopo vengono ignorati
   * (`ignoredLate`). Sincrono: stato `inattivo` subito; una `stop()`/`pause()` in attesa si risolve.
   * Da `inattivo` o `errore` non fa niente (l'errore resta da mostrare).
   */
  cancel(): void {
    const s = this.snap.state
    if (s === 'inattivo' || s === 'errore') return
    this.startToken++ // annulla una preparazione in corso
    this.want = false
    const leg = this.leg
    if (leg) {
      leg.interim = ''
      this.detach(leg, true)
    }
    this.clearWaiters()
    this.set({ state: 'inattivo', interim: '', downloading: false })
  }

  /**
   * Revisione finale #3/#7 — ferma SUBITO, in modo sincrono: i definitivi già arrivati sono già consegnati,
   * l'intermedio rimasto (della corsa attuale e di eventuali vecchie corse ancora in chiusura) viene consegnato
   * come `incomplete: true` prima che la chiamata ritorni; il riconoscitore viene interrotto (`abort`), quindi
   * un suo definitivo in ritardo non arriva (niente doppioni). Le promesse di `stop()`/`pause()` in attesa si
   * risolvono. Da usare quando non si può aspettare: pagehide / app in background, smontaggio della pagina.
   */
  stopNow(): void {
    for (const d of [...this.drains]) d.finish(true)
    const s = this.snap.state
    if (s === 'preparazione') {
      this.startToken++
      this.set({ state: 'inattivo', downloading: false })
      return
    }
    if (s !== 'ascolto' && s !== 'in-pausa' && s !== 'arresto') return
    this.want = false
    const leg = this.leg
    if (leg) {
      this.flush(leg)
      this.detach(leg, true)
    }
    this.clearWaiters()
    this.set({ state: this.snap.error ? 'errore' : 'inattivo', interim: '' })
  }

  /**
   * La pagina è diventata invisibile o sta per chiudersi (visibilitychange hidden, pagehide, freeze): consegna
   * e si ferma SUBITO ({@link stopNow}), perché in background i timer si fermano e la pagina può essere chiusa.
   */
  handleHidden(): Promise<void> {
    this.stopNow()
    return Promise.resolve()
  }

  /**
   * Cambia chi riceve i risultati (es. la pagina ha un nuovo callback). I risultati in arrivo dopo vanno al
   * nuovo destinatario; non si perde niente.
   */
  setResultHandler(onResult: (result: DictationResult) => unknown): void {
    this.o.onResult = onResult
  }

  /** Toglie l'errore mostrato (stato errore → inattivo). */
  clearError(): void {
    if (this.snap.state === 'errore') this.set({ state: 'inattivo', error: undefined })
  }

  // ───────────── interno ─────────────

  /** Contesto della corsa attuale (runId, motore, trattamento), se c'è. */
  private ctx(): RunCtx | undefined {
    const { runId, engine, processing } = this.snap
    return runId !== undefined && engine && processing ? { runId, engine, processing } : undefined
  }

  /**
   * Chiude la corsa attuale SENZA aspettare (revisione finale #1): il suo riconoscitore, se non ha ancora
   * chiuso, diventa un {@link Drain} che consegna col vecchio runId; stato `inattivo` subito.
   */
  private handOff(): void {
    const s = this.snap.state
    this.startToken++ // annulla una preparazione in corso
    this.want = false
    const waiters = [this.stopping, this.pausing].filter((w): w is Waiter => !!w)
    this.stopping = null
    this.pausing = null
    for (const w of waiters) if (w.timer !== undefined) this.t.clearTimeout(w.timer)
    const resolveAll = () => {
      for (const w of waiters) w.resolve()
    }
    const leg = this.leg
    const ctx = this.ctx()
    this.leg = null
    if (leg && !leg.ended && ctx) {
      if (s === 'ascolto') {
        try {
          leg.rec.stop()
        } catch {
          /* già fermo */
        }
      }
      this.drain(leg, ctx, resolveAll)
    } else {
      if (leg) this.detach(leg, false)
      resolveAll()
    }
    this.set({ state: 'inattivo', interim: '', downloading: false })
  }

  /** Il riconoscitore di una corsa chiusa finisce di consegnare (col SUO contesto) fino a onend o al tempo massimo. */
  private drain(leg: Leg, ctx: RunCtx, done: () => void) {
    const r = leg.rec
    let finished = false
    let timer: unknown
    const d: Drain = {
      finish: (abort) => {
        if (finished) return
        finished = true
        this.t.clearTimeout(timer)
        this.drains.delete(d)
        const text = leg.interim
        leg.interim = ''
        if (text.trim()) this.deliver(text, true, ctx)
        r.onresult = () => this.late()
        r.onerror = () => this.late()
        r.onend = null
        if (abort) {
          try {
            r.abort()
          } catch {
            /* già fermo */
          }
        }
        done()
      },
    }
    this.drains.add(d)
    r.onresult = (e) => {
      this.o.onActivity?.()
      leg.interim = this.collect(leg, e, ctx)
    }
    r.onerror = () => d.finish(true)
    r.onend = () => d.finish(false)
    timer = this.t.setTimeout(() => d.finish(true), this.o.stopTimeoutMs)
  }

  private set(p: Partial<DictationSnapshot>) {
    this.snap = { ...this.snap, ...p }
    for (const l of [...this.listeners]) l(this.snap)
  }

  /** Crea il riconoscitore e lo avvia. */
  private begin(): boolean {
    this.want = true
    this.set({ state: 'ascolto' })
    return this.relaunch(false)
  }

  /**
   * Avvia un nuovo ascolto: sullo stesso riconoscitore se c'è ancora (come fa Safari dopo il silenzio),
   * altrimenti su uno nuovo.
   */
  private relaunch(automatic: boolean): boolean {
    const engine = this.snap.engine!
    let rec = this.leg?.rec
    let fresh = false
    if (!rec) {
      try {
        rec = this.o.createRecognizer(engine)
      } catch {
        return this.fail('avvio-fallito')
      }
      fresh = true
    }
    const leg: Leg = { rec, finals: new Set(), interim: '', ended: false }
    this.attach(leg)
    try {
      rec.start()
    } catch {
      if (fresh && this.drains.size) {
        // Il vecchio riconoscitore (in chiusura) tiene ancora il microfono: lo si chiude subito (intermedio
        // salvato come incompleto) e si riprova una volta, sempre dentro il tocco.
        for (const d of [...this.drains]) d.finish(true)
        this.detach(leg, true)
        return this.relaunch(automatic)
      }
      if (!fresh) {
        // Riconoscitore in uno stato strano (onend perso): se ne crea uno nuovo.
        this.detach(leg, true)
        return this.relaunch(automatic)
      }
      return this.fail('avvio-fallito')
    }
    if (automatic) this.set({ restarts: this.snap.restarts + 1 })
    return true
  }

  private attach(leg: Leg) {
    if (this.leg && this.leg !== leg && this.leg.rec !== leg.rec) this.detach(this.leg, true)
    this.leg = leg
    const r = leg.rec
    r.onresult = (e) => (this.leg === leg ? this.onResult(leg, e) : this.late())
    r.onerror = (e) => (this.leg === leg ? this.onError(leg, e.error) : this.late())
    r.onend = () => (this.leg === leg ? this.onEnd(leg) : undefined)
  }

  /** Stacca il riconoscitore: i suoi eventi successivi vengono ignorati. */
  private detach(leg: Leg, abort: boolean) {
    const r = leg.rec
    // Gli eventi di un riconoscitore staccato contano come "in ritardo" e vengono ignorati.
    r.onresult = () => this.late()
    r.onerror = () => this.late()
    r.onend = null
    if (abort) {
      try {
        r.abort()
      } catch {
        /* già fermo */
      }
    }
    if (this.leg === leg) this.leg = null
  }

  private late() {
    this.set({ ignoredLate: this.snap.ignoredLate + 1 })
  }

  private onResult(leg: Leg, e: RecognizerResultEvent) {
    this.o.onActivity?.()
    const interim = this.collect(leg, e)
    leg.interim = interim
    if (interim !== this.snap.interim) this.set({ interim })
  }

  /** Consegna i definitivi nuovi dell'evento (col contesto dato, o quello attuale) e restituisce l'intermedio. */
  private collect(leg: Leg, e: RecognizerResultEvent, ctx?: RunCtx): string {
    let interim = ''
    const n = e.results.length
    for (let i = 0; i < n; i++) {
      const res = e.results[i]
      if (!res) continue
      if (res.isFinal) {
        if (!leg.finals.has(i)) {
          leg.finals.add(i)
          this.deliver(res[0]?.transcript ?? '', false, ctx)
        }
      } else interim += res[0]?.transcript ?? ''
    }
    return interim
  }

  private onError(leg: Leg, code: string) {
    // Silenzio o interruzione voluta: segue onend, che decide se riavviare.
    if (code === 'no-speech' || code === 'aborted') return
    this.flush(leg)
    this.want = false
    const error = dictationError(code, this.snap.engine)
    this.detach(leg, true)
    this.clearWaiters()
    this.set({ state: 'errore', error, interim: '' })
  }

  private onEnd(leg: Leg) {
    leg.ended = true
    this.flush(leg)
    const s = this.snap.state
    if (s === 'arresto') return this.settle(false)
    if (s === 'in-pausa') return this.endPause(leg, false)
    if (s !== 'ascolto' || !this.want) {
      this.detach(leg, false)
      this.set({ state: 'inattivo', interim: '' })
      return
    }
    // Ripresa chiesta mentre la pausa non era ancora finita: si riparte, non è un riavvio automatico.
    if (this.pausing) {
      this.resolvePause()
      this.relaunch(false)
      return
    }
    // Silenzio: Safari e Chrome chiudono dopo qualche secondo. Si riparte solo se la pagina è visibile e
    // non troppo spesso (un microfono che cade di continuo non deve girare all'infinito).
    if (!(this.o.isVisible?.() ?? true)) {
      this.want = false
      this.detach(leg, false)
      this.set({ state: 'inattivo', interim: '' })
      return
    }
    const now = this.t.now()
    this.restartTimes = this.restartTimes.filter((at) => now - at < this.o.restartWindowMs)
    if (this.restartTimes.length >= this.o.restartLimit) {
      this.want = false
      this.detach(leg, false)
      this.set({ state: 'errore', interim: '', error: dictationError('troppi-riavvii', this.snap.engine) })
      return
    }
    this.restartTimes.push(now)
    this.relaunch(true)
  }

  private endPause(leg: Leg, timeout: boolean) {
    if (timeout) {
      this.flush(leg)
      this.detach(leg, true) // alla ripresa servirà un riconoscitore nuovo
    }
    if (this.snap.state === 'ascolto' && this.want) {
      // resume() arrivato prima della fine della pausa
      this.resolvePause()
      if (timeout) this.relaunch(false)
      else if (this.leg === leg) this.relaunch(false)
      return
    }
    this.resolvePause()
  }

  private resolvePause() {
    const w = this.pausing
    if (!w) return
    this.pausing = null
    if (w.timer !== undefined) this.t.clearTimeout(w.timer)
    w.resolve()
  }

  /** Fine dell'arresto: consegna l'intermedio rimasto, stacca il riconoscitore, risolve stop(). */
  private settle(timeout: boolean) {
    const leg = this.leg
    if (leg) {
      this.flush(leg)
      this.detach(leg, timeout)
    }
    const error = this.snap.error
    this.set({ state: error ? 'errore' : 'inattivo', interim: '' })
    this.clearWaiters()
  }

  private clearWaiters() {
    this.resolvePause()
    const w = this.stopping
    if (!w) return
    this.stopping = null
    if (w.timer !== undefined) this.t.clearTimeout(w.timer)
    w.resolve()
  }

  /** Un intermedio senza definitivo non va perso: diventa un risultato `incomplete: true`. */
  private flush(leg: Leg) {
    const text = leg.interim
    leg.interim = ''
    if (this.snap.interim) this.set({ interim: '' })
    if (text.trim()) this.deliver(text, true)
  }

  private deliver(raw: string, incomplete: boolean, ctx: RunCtx | undefined = this.ctx()) {
    const text = tidyDictation(raw)
    if (!text.trim()) return
    if (!ctx) return
    const { engine, processing, runId } = ctx
    // `at` strettamente crescente: ChairSessionManager riconosce le doppie consegne da (runId, at, testo,
    // incomplete). Due risultati distinti con lo stesso testo nello stesso millisecondo (frase ripetuta, o due
    // definitivi nello stesso evento) venivano scartati come doppioni: testo perso (QA giro 2).
    const at = Math.max(this.t.now(), this.lastAt + 1)
    this.lastAt = at
    const result: DictationResult = { text, engine, processing, incomplete, runId, at }
    this.set({ delivered: this.snap.delivered + 1 })
    try {
      const ret = this.o.onResult(result)
      if (ret && typeof (ret as PromiseLike<unknown>).then === 'function') {
        ;(ret as PromiseLike<unknown>).then(undefined, (err: unknown) => this.deliveryError(err, result))
      }
    } catch (err) {
      this.deliveryError(err, result)
    }
  }

  private deliveryError(err: unknown, result: DictationResult) {
    try {
      this.o.onDeliveryError?.(err, result)
    } catch {
      /* chi riceve l'errore non deve fermare la dettatura */
    }
  }

  private fail(code: DictationErrorCode): false {
    this.want = false
    if (this.leg) this.detach(this.leg, true)
    this.clearWaiters()
    this.set({ state: 'errore', interim: '', error: dictationError(code, this.snap.engine) })
    return false
  }
}
