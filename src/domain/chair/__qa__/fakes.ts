/**
 * QA Fase 1 (Agente 3): strumenti finti riutilizzabili, SOLO dati sintetici.
 *
 * - FakeClock: orologio manuale (ms epoch) da iniettare dove il codice accetta `now`.
 * - mulberry32 / Rng: generatore pseudo-casuale con seme, per prove ripetibili (stesso seme = stessa sequenza).
 * - FakeRecognizer: imita un oggetto Web Speech `SpeechRecognition` (onresult/onerror/onend/onstart,
 *   addEventListener, start/stop/abort, risultati intermedi e definitivi con resultIndex), con eventi
 *   comandati a mano o a copione con ritardi (setTimeout: funziona con vi.useFakeTimers()).
 * - makeRecognizerCtor: costruttore finto con `available()` / `install()` statici (Chrome desktop,
 *   Safari, Chrome Android senza API locale, API che lancia eccezioni...).
 * - Pazienti, visite e frasi sintetiche (negazioni, numeri, unità, contraddizioni, incertezze).
 *
 * Questo file non importa codice di produzione e non usa DOM: vale per src/domain e per src/ui.
 */

// ---------------------------------------------------------------------------------------------
// Orologio
// ---------------------------------------------------------------------------------------------

export class FakeClock {
  t: number
  constructor(start = Date.UTC(2026, 11, 22, 9, 0, 0)) {
    this.t = start
  }
  /** Da passare come `now` (funzione legata). */
  readonly now = (): number => this.t
  advance(ms: number): number {
    this.t += ms
    return this.t
  }
}

// ---------------------------------------------------------------------------------------------
// Generatore pseudo-casuale con seme
// ---------------------------------------------------------------------------------------------

/** mulberry32: piccolo, veloce, deterministico. Restituisce numeri in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class Rng {
  private readonly next: () => number
  readonly seed: number
  constructor(seed: number) {
    this.seed = seed
    this.next = mulberry32(seed)
  }
  float(): number {
    return this.next()
  }
  /** Intero in [min, max] compresi. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1))
  }
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('pick su lista vuota')
    return items[Math.floor(this.next() * items.length)]
  }
  /** Scelta pesata: [[valore, peso], ...]. */
  weighted<T>(entries: readonly (readonly [T, number])[]): T {
    const total = entries.reduce((s, [, w]) => s + w, 0)
    let r = this.next() * total
    for (const [v, w] of entries) {
      if ((r -= w) < 0) return v
    }
    return entries[entries.length - 1][0]
  }
  /** Copia mescolata (Fisher-Yates). */
  shuffle<T>(items: readonly T[]): T[] {
    const out = items.slice()
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1))
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }
  /** Permutazione diversa dall'originale (serve almeno 2 elementi distinti). */
  derangedShuffle<T>(items: readonly T[]): T[] {
    if (items.length < 2) return items.slice()
    for (let k = 0; k < 20; k++) {
      const s = this.shuffle(items)
      if (s.some((x, i) => x !== items[i])) return s
    }
    const s = items.slice()
    ;[s[0], s[1]] = [s[1], s[0]]
    return s
  }
}

// ---------------------------------------------------------------------------------------------
// Dati sintetici
// ---------------------------------------------------------------------------------------------

export interface FakePatient {
  id: string
  displayName: string
  birthDate: string
}

/** Pazienti finti. I due "omonimi" hanno lo stesso nome visualizzato e la stessa data di nascita: li distingue solo l'id. */
export const PATIENTS = {
  a: { id: 'qa-paz-a', displayName: 'Paziente Prova A', birthDate: '1980-01-01' },
  b: { id: 'qa-paz-b', displayName: 'Paziente Prova B', birthDate: '1975-06-15' },
  c: { id: 'qa-paz-c', displayName: 'Paziente Prova C', birthDate: '1990-03-03' },
  omonimo1: { id: 'qa-paz-omo-1', displayName: 'Paziente Prova Omonimo', birthDate: '1985-05-05' },
  omonimo2: { id: 'qa-paz-omo-2', displayName: 'Paziente Prova Omonimo', birthDate: '1985-05-05' },
} as const satisfies Record<string, FakePatient>

let visitCounter = 0
/** Id di visita sintetico e univoco nel processo. */
export function fakeVisitId(label = 'v'): string {
  visitCounter++
  return `qa-vis-${label}-${visitCounter}`
}

let segCounter = 0
/** Id di appunto scelto dal chiamante (per l'idempotenza della doppia pressione). */
export function fakeSegmentId(label = 's'): string {
  segCounter++
  return `qa-seg-${label}-${segCounter}`
}

/**
 * Frasi sintetiche che il motore NON deve alterare: negazioni, numeri, unità, decimali, denti,
 * contraddizioni, incertezze, correzioni. Sono scritte come le restituirebbe tidyDictation
 * (maiuscola iniziale, punteggiatura già convertita), così il confronto è esatto.
 */
export const CLINICAL_PHRASES = [
  'Non presenta tartaro sopragengivale',
  'Sanguinamento al sondaggio 18%',
  'Non sanguinamento al sondaggio in sestante 3',
  'Tasca 4,5 mm distale del 46',
  'Placca 1',
  'Placca 18',
  'Forse ipersensibilità sul 21, da ricontrollare',
  'Recessione di 2 mm sul 31',
  'Non ho fatto air polishing perché il paziente aveva fretta',
  'Rimandato il fluoro alla prossima seduta',
  'Usa lo scovolino 0,6 mm una volta al giorno',
  'Non utilizza il filo interdentale',
  'Mobilità di grado 1 sul 41',
  'Indice di placca 35%',
  'Punto di contatto aperto tra 36 e 37',
  'Due punti di sanguinamento sul 16',
  'Tasca 6 mm sul 17, anzi 5 mm',
  'No aspetta, il 46 non il 36',
  'Riferisce dolore al freddo, non al caldo',
  'Richiamo tra 4 mesi',
] as const

/** Coppie contraddittorie: entrambe le frasi devono restare, nessuna deduplica. */
export const CONTRADICTIONS = [
  ['Sanguinamento al sondaggio', 'Non sanguinamento al sondaggio'],
  ['Placca 1', 'Placca 18'],
  ['Tartaro presente sul 31', 'Tartaro assente sul 31'],
] as const

// ---------------------------------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------------------------------

/** Congela in profondità: un comando "puro" che muta l'ingresso lancia TypeError in strict mode. */
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const k of Object.keys(value as object)) deepFreeze((value as Record<string, unknown>)[k])
  }
  return value
}

/** Normalizza per confronti tolleranti a tidyDictation (maiuscola iniziale, punto finale, spazi). */
export function loose(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim()
}

/** Lascia girare le microattività (promesse già risolte). */
export async function flushMicrotasks(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
}

// ---------------------------------------------------------------------------------------------
// Riconoscitore vocale finto (forma Web Speech)
// ---------------------------------------------------------------------------------------------

export interface FakeAlternative {
  transcript: string
  confidence: number
}
export interface FakeResult {
  isFinal: boolean
  length: number
  0: FakeAlternative
  item(i: number): FakeAlternative
}
export interface FakeResultEvent {
  type: 'result'
  resultIndex: number
  results: FakeResult[] & { item(i: number): FakeResult }
}
export interface FakeErrorEvent {
  type: 'error'
  error: string
  message: string
}

/** Comportamento del finto riconoscitore quando l'app chiama stop(). */
export type StopBehavior =
  /** come Chrome/Safari: l'intermedio in corso diventa definitivo, poi onend */
  | 'finalize-then-end'
  /** l'intermedio in corso si perde, poi onend */
  | 'drop-then-end'
  /** onend non arriva mai (serve a provare il tempo massimo di ~1,5 s del C9) */
  | 'hang'

export interface FakeRecognizerOptions {
  /** ms tra stop() e gli eventi conseguenti (0 = in una microattività successiva, mai sincrono). */
  stopLatencyMs?: number
  onStop?: StopBehavior
  /** start() lancia (es. InvalidStateError se già avviato, o Safari fuori dal tocco). */
  startThrows?: boolean
  /** Dopo start() arriva subito questo errore e poi onend (permesso negato, microfono assente...). */
  failOnStartWith?: string
  /** C10: la proprietà processLocally si rilegge sempre true, qualunque cosa le si assegni. */
  processLocallyAlwaysTrue?: boolean
}

type Listener = (ev: unknown) => void

let recognizerCounter = 0

export class FakeRecognizer {
  readonly name = `fake-recognizer-${++recognizerCounter}`
  // Proprietà impostate dall'app (registrate per i controlli).
  lang = ''
  continuous = false
  interimResults = false
  maxAlternatives = 1
  private _processLocally: boolean | undefined
  get processLocally(): boolean | undefined {
    return this.opts.processLocallyAlwaysTrue ? true : this._processLocally
  }
  set processLocally(v: boolean | undefined) {
    this._processLocally = v
  }

  onresult: ((e: FakeResultEvent) => void) | null = null
  onerror: ((e: FakeErrorEvent) => void) | null = null
  onend: ((e: { type: 'end' }) => void) | null = null
  onstart: ((e: { type: 'start' }) => void) | null = null
  onaudiostart: ((e: { type: 'audiostart' }) => void) | null = null
  onspeechend: ((e: { type: 'speechend' }) => void) | null = null
  onnomatch: ((e: unknown) => void) | null = null

  /** Contatori per le prove di doppia pressione. */
  startCalls = 0
  stopCalls = 0
  abortCalls = 0
  /** true tra start() e onend. */
  running = false
  /** Tutti gli eventi emessi, in ordine (per il debug delle prove). */
  readonly log: string[] = []

  private results: FakeResult[] = []
  private readonly listeners = new Map<string, Set<Listener>>()
  private stopping = false

  readonly opts: FakeRecognizerOptions
  constructor(opts: FakeRecognizerOptions = {}) {
    this.opts = opts
  }

  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type)
    if (!set) this.listeners.set(type, (set = new Set()))
    set.add(fn)
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn)
  }

  private dispatch(type: string, ev: unknown): void {
    this.log.push(type)
    const prop = (this as unknown as Record<string, unknown>)[`on${type}`]
    if (typeof prop === 'function') (prop as Listener).call(this, ev)
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn.call(this, ev)
  }

  start(): void {
    this.startCalls++
    if (this.opts.startThrows) throw new Error('InvalidStateError: recognition has already started')
    if (this.running) throw new Error('InvalidStateError: recognition has already started')
    this.running = true
    this.stopping = false
    this.results = []
    queueMicrotask(() => {
      if (!this.running) return
      this.dispatch('start', { type: 'start' })
      this.dispatch('audiostart', { type: 'audiostart' })
      if (this.opts.failOnStartWith) {
        this.error(this.opts.failOnStartWith)
        this.end()
      }
    })
  }

  stop(): void {
    this.stopCalls++
    if (!this.running || this.stopping) return
    this.stopping = true
    const behavior = this.opts.onStop ?? 'finalize-then-end'
    if (behavior === 'hang') return
    const fire = () => {
      if (!this.running) return
      const pending = this.pendingInterim()
      if (behavior === 'finalize-then-end' && pending !== undefined) this.final(pending)
      this.end()
    }
    const ms = this.opts.stopLatencyMs ?? 0
    if (ms > 0) setTimeout(fire, ms)
    else queueMicrotask(fire)
  }

  abort(): void {
    this.abortCalls++
    if (!this.running) return
    this.error('aborted')
    this.end()
  }

  // ---- comandi della prova ----

  /** Il testo dell'intermedio in corso (non ancora definitivo), se c'è. */
  pendingInterim(): string | undefined {
    const last = this.results[this.results.length - 1]
    return last && !last.isFinal ? last[0].transcript : undefined
  }

  /** Risultato intermedio: sostituisce l'intermedio in corso o ne apre uno nuovo. */
  interim(text: string): this {
    this.ensureRunning('interim')
    const last = this.results[this.results.length - 1]
    if (last && !last.isFinal) {
      this.results[this.results.length - 1] = makeResult(text, false)
    } else {
      this.results.push(makeResult(text, false))
    }
    this.emitResult(this.results.length - 1)
    return this
  }

  /** Risultato definitivo: chiude l'intermedio in corso (anche con testo diverso) o ne crea uno nuovo. */
  final(text: string): this {
    this.ensureRunning('final')
    const last = this.results[this.results.length - 1]
    if (last && !last.isFinal) this.results[this.results.length - 1] = makeResult(text, true)
    else this.results.push(makeResult(text, true))
    this.emitResult(this.results.length - 1)
    return this
  }

  /** Errore Web Speech ('no-speech', 'aborted', 'audio-capture', 'not-allowed', 'network', ...). */
  error(code: string): this {
    this.dispatch('error', { type: 'error', error: code, message: '' } satisfies FakeErrorEvent)
    return this
  }

  /** Fine della sessione di riconoscimento (silenzio, stop, errore, perdita del microfono). */
  end(): this {
    if (!this.running) return this
    this.running = false
    this.stopping = false
    this.dispatch('end', { type: 'end' })
    return this
  }

  /** Eventi "in ritardo": arrivano anche se il riconoscitore è già terminato (browser bacati, code di eventi). */
  lateFinal(text: string): this {
    this.results.push(makeResult(text, true))
    this.emitResult(this.results.length - 1)
    return this
  }

  /**
   * Copione con ritardi: [{ after: ms, do: 'interim'|'final'|'error'|'end', text? }]. I ritardi sono cumulativi
   * e usano setTimeout: con vi.useFakeTimers() si avanzano con vi.advanceTimersByTime().
   */
  play(steps: readonly ScriptStep[]): void {
    let at = 0
    for (const s of steps) {
      at += s.after
      setTimeout(() => {
        if (s.do === 'interim') {
          if (this.running) this.interim(s.text ?? '')
        } else if (s.do === 'final') {
          if (this.running) this.final(s.text ?? '')
        }
        else if (s.do === 'late-final') this.lateFinal(s.text ?? '')
        else if (s.do === 'error') this.error(s.text ?? 'network')
        else this.end()
      }, at)
    }
  }

  private ensureRunning(what: string): void {
    if (!this.running) throw new Error(`FakeRecognizer: ${what} senza start() (usa lateFinal per gli eventi in ritardo)`)
  }

  private emitResult(index: number): void {
    const results = Object.assign(this.results.slice(), {
      item(this: FakeResult[], i: number) {
        return this[i]
      },
    })
    this.dispatch('result', { type: 'result', resultIndex: index, results } satisfies FakeResultEvent)
  }
}

export interface ScriptStep {
  after: number
  do: 'interim' | 'final' | 'late-final' | 'error' | 'end'
  text?: string
}

function makeResult(transcript: string, isFinal: boolean): FakeResult {
  const alt = { transcript, confidence: 0.9 }
  return { isFinal, length: 1, 0: alt, item: () => alt }
}

// ---------------------------------------------------------------------------------------------
// Costruttore finto (window.SpeechRecognition / webkitSpeechRecognition)
// ---------------------------------------------------------------------------------------------

export type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable'

export interface FakeCtorOptions extends FakeRecognizerOptions {
  /** Senza available()/install(): come Chrome Android o Safari (riconoscimento solo online). */
  noLocalApi?: boolean
  /** Risposte successive di available(); l'ultima si ripete. */
  availability?: Availability[]
  /** available() lancia. */
  availableThrows?: boolean
  /** Esito di install(); 'throws' = lancia. Dopo un install riuscito available() risponde 'available'. */
  install?: boolean | 'throws'
}

export interface FakeCtor {
  new (): FakeRecognizer
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<Availability>
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>
  /** Istanze create, in ordine. */
  instances: FakeRecognizer[]
  /** Chiamate ad available/install con le opzioni ricevute. */
  calls: { fn: 'available' | 'install'; langs: string[]; processLocally: boolean }[]
  last(): FakeRecognizer
}

export function makeRecognizerCtor(opts: FakeCtorOptions = {}): FakeCtor {
  const instances: FakeRecognizer[] = []
  const calls: FakeCtor['calls'] = []
  const answers = (opts.availability ?? ['available']).slice()
  let installed = false
  const Ctor = function FakeSpeechRecognition(this: unknown) {
    const r = new FakeRecognizer(opts)
    instances.push(r)
    return r
  } as unknown as FakeCtor
  Ctor.instances = instances
  Ctor.calls = calls
  Ctor.last = () => {
    const r = instances[instances.length - 1]
    if (!r) throw new Error('nessun riconoscitore creato')
    return r
  }
  if (!opts.noLocalApi) {
    Ctor.available = async (o) => {
      calls.push({ fn: 'available', langs: o.langs, processLocally: o.processLocally })
      if (opts.availableThrows) throw new Error('available() non funziona')
      if (installed) return 'available'
      return (answers.length > 1 ? answers.shift() : answers[0]) ?? 'unavailable'
    }
    Ctor.install = async (o) => {
      calls.push({ fn: 'install', langs: o.langs, processLocally: o.processLocally })
      if (opts.install === 'throws') throw new Error('install() non funziona')
      installed = opts.install ?? true
      return installed
    }
  }
  return Ctor
}

// ---------------------------------------------------------------------------------------------
// Profili di browser (userAgent sintetici ma realistici)
// ---------------------------------------------------------------------------------------------

export const USER_AGENTS = {
  chromeDesktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  edgeDesktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  samsungInternet:
    'Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1',
  chromeIos:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1',
  safariIpadDesktopMode:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15',
  firefoxDesktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
} as const

export const VENDORS = {
  chromeDesktop: 'Google Inc.',
  edgeDesktop: 'Google Inc.',
  chromeAndroid: 'Google Inc.',
  samsungInternet: 'Google Inc.',
  safariIphone: 'Apple Computer, Inc.',
  chromeIos: 'Apple Computer, Inc.',
  safariIpadDesktopMode: 'Apple Computer, Inc.',
  safariMac: 'Apple Computer, Inc.',
  firefoxDesktop: '',
} as const satisfies Record<keyof typeof USER_AGENTS, string>

export type BrowserProfile = keyof typeof USER_AGENTS
