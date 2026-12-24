import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { markActivity } from '../platform/activity'
import { DictationController, detectCapabilities, type Capabilities, type DictationEnv, type DictationState } from '../domain/chair/dictation'
import type { DictationResult, Processing } from '../domain/chair/types'
import {
  createWebSpeechRecognizer,
  ensureLocalRecognition,
  onlineDictationAllowed,
  pageVisible,
  platformOf,
  readDictationEnv,
  speechCtor,
  syncDictationEnv,
  watchPageVisibility,
} from './dictation/webSpeech'

/**
 * Dettatura con la Web Speech API del browser (italiano), sul controller di Fase 1
 * (src/domain/chair/dictation.ts) e sull'adattatore src/ui/dictation/webSpeech.ts.
 *
 * Privacy (revisione di sicurezza, dicembre 2026): solo il riconoscimento che il browser DICHIARA sul
 * dispositivo (`available({ processLocally: true })` === 'available'). L'app non può verificarlo da sola.
 * Se il browser non lo offre, la dettatura nell'app non parte e si rimanda al microfono della tastiera.
 *
 * Eccezione scelta da Mario (19/12/2026): su iPhone/iPad (WebKit), dove Safari non ha processLocally, si può
 * accendere la dettatura "online" di Safari solo dopo un consenso esplicito salvato su questo dispositivo
 * (ONLINE_KEY). Spegnibile. Su Android non viene mai proposta (lì i server sarebbero di Google).
 *
 * C9: `stop()` restituisce una promessa che si risolve dopo che gli ultimi risultati sono stati consegnati a
 * `onText` (anche l'intermedio rimasto, marcato incompleto). Allo smontaggio, quando la pagina va in background
 * (visibilitychange hidden, pagehide, freeze) e con `flushNow()` la consegna è SINCRONA (revisione finale
 * #3/#7): l'intermedio rimasto arriva a `onText` come incompleto prima che la chiamata ritorni.
 *
 * `onText` può restituire una promessa (es. `deliverDictation`): un rifiuto viene registrato e non diventa un
 * rifiuto non gestito. La UI deve mostrare ogni testo non salvato (esito `ok: false`), mai perderlo.
 */

export { tidyDictation } from '../domain/tidyDictation'
export { KEYBOARD_HINT } from '../domain/chair/dictation'
export { ensureLocalRecognition, ONLINE_KEY, onlineDictationAllowed, setOnlineDictation } from './dictation/webSpeech'

/** C'è un riconoscimento vocale che può lavorare sul dispositivo secondo il browser (non è detto che l'italiano sia già scaricato). */
export const dictationSupported = () => typeof window !== 'undefined' && typeof speechCtor()?.available === 'function'

/**
 * Il browser ha un riconoscimento vocale solo via server Apple: Safari/WebKit (iPhone, iPad, Mac).
 * Su Android e sugli altri browser solo online è false: lì si usa la tastiera.
 */
export const onlineDictationPossible = () => {
  if (typeof window === 'undefined' || !speechCtor() || dictationSupported()) return false
  const p = platformOf(window.navigator)
  return p.isWebKit && !p.isAndroid
}

let runs = 0
const newRunId = () => globalThis.crypto?.randomUUID?.() ?? `corsa-${Date.now()}-${++runs}`

/** Durante la sonda di `available()` vale il comportamento di prima: API locale presente = si prova. */
function capsOf(env: DictationEnv): Capabilities {
  if (env.availability !== undefined) return detectCapabilities(env)
  return detectCapabilities({ ...env, availability: env.hasAvailableApi ? 'downloadable' : undefined })
}

/**
 * Controller sulla Web Speech API reale del browser. Utile anche a Codex per legare la dettatura a
 * ChairSessionManager: `start({ runId: manager.beginDictationSync(...), engine })` nel tocco (senza await) e
 * `onResult` → `deliverDictation` (la UI mostra ogni esito `ok: false`).
 * Il destinatario si cambia con `setResultHandler`.
 */
export function browserController(onResult: (result: DictationResult) => unknown = () => {}): DictationController {
  return new DictationController({
    createRecognizer: (engine) => {
      const C = speechCtor()
      if (!C) throw new Error('SpeechRecognition assente')
      return createWebSpeechRecognizer(C, engine)
    },
    prepare: (_engine, onDownload) => ensureLocalRecognition(speechCtor(), onDownload),
    onResult,
    onDeliveryError: (err) => console.error('Dettatura: risultato non consegnato', err),
    onActivity: markActivity, // parlare conta come attività: niente blocco a metà dettatura
    isVisible: () => pageVisible(),
  })
}

export interface UseDictation {
  /** Sta ascoltando (anche in pausa). */
  listening: boolean
  /** Testo provvisorio da mostrare; non è salvato finché non diventa definitivo. */
  interim: string
  /** Messaggio d'errore in italiano. */
  error?: string
  /** Sta scaricando l'italiano per il riconoscimento sul dispositivo. */
  preparing: boolean
  /** Avvia la dettatura (dentro il tocco: Safari online parte in modo sincrono). */
  start(): Promise<boolean>
  /** Ferma; si risolve quando gli ultimi risultati sono arrivati a `onText` (C9). */
  stop(): Promise<void>
  /**
   * Revisione finale #3: ferma SUBITO e consegna in modo sincrono a `onText` l'intermedio rimasto (incompleto).
   * Da chiamare prima di salvare quando non si può aspettare (pagehide, app in background). Stabile tra i render.
   */
  flushNow(): void
  /** Il motore locale si può usare (o scaricare), secondo il browser. */
  supported: boolean
  /** Si può proporre la dettatura online di Safari (solo WebKit, mai Android). */
  onlinePossible: boolean
  /** Fase 1 — per Codex: stato completo, pausa e ripresa, capacità, trattamento dichiarato. */
  state: DictationState
  pause(): Promise<void>
  resume(): boolean
  /**
   * Smette di ascoltare quando il dito si alza o il gesto si interrompe: pausa se sta ascoltando, arresto se il
   * microfono sta ancora partendo (lì la pausa non ha effetto e l'ascolto si accenderebbe da solo). Decide sullo
   * stato vivo del controller, non su `state`, che è quello dell'ultimo disegno.
   */
  suspend(): Promise<void>
  /** Scarta la frase in corso (l'intermedio non consegnato); i risultati già arrivati a `onText` restano. */
  cancel(): void
  capabilities: Capabilities
  processing?: Processing
}

/**
 * Hook della dettatura. `onText(text, result)` riceve ogni risultato già passato da tidyDictation; `result`
 * dice motore, trattamento (`processing`) e se è un intermedio salvato all'uscita (`incomplete`).
 * `beginRun` (facoltativo) dà il `runId` di ogni nuova corsa, dentro il tocco: "In poltrona" passa
 * `beginDictationSync` del ChairSessionManager, così ogni risultato resta legato alla seduta in cui è partito.
 */
export function useDictation(onText: (text: string, result: DictationResult) => unknown, beginRun?: () => string): UseDictation {
  const [ctrl] = useState(() => browserController())
  // Consegna a React. Durante l'arresto la pagina (Chair) aspetta stop() e poi salva: il testo deve essere
  // già nello stato, quindi flushSync. Smontata la pagina, l'ultimo onText riceve comunque i risultati.
  useEffect(() => {
    let mounted = true
    ctrl.setResultHandler((r) => {
      if (mounted && ctrl.getSnapshot().state === 'arresto') {
        try {
          let ret: unknown
          flushSync(() => {
            ret = onText(r.text, r)
          })
          return ret
        } catch {
          /* flushSync non ammesso qui: consegna normale */
        }
      }
      return onText(r.text, r)
    })
    return () => {
      mounted = false
    }
  }, [ctrl, onText])

  // `available()` NON si chiama all'apertura della schermata: solo dopo il tocco su "Detta" (come prima della
  // Fase 1). QA giro 2: in Chromium senza servizio vocale (e2e headless) la sola chiamata fa cadere la pagina,
  // e aprire "In poltrona" non deve dipendere da quella API. Fino al primo tocco: API locale presente = si prova.
  const [env, setEnv] = useState(() => syncDictationEnv())
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const probe = useCallback(() => {
    readDictationEnv().then((e) => alive.current && setEnv(e), () => {})
  }, [])

  const snap = useSyncExternalStore(ctrl.subscribe, ctrl.getSnapshot, ctrl.getSnapshot)

  useEffect(() => watchPageVisibility(() => void ctrl.handleHidden()), [ctrl])
  // Smontaggio (anche gesto "indietro" mentre si detta): consegna SINCRONA all'ultimo onText prima di
  // smontare, niente risultati che arrivano a una pagina già chiusa (revisione finale #7).
  useEffect(() => () => ctrl.stopNow(), [ctrl])

  const envRef = useRef(env)
  useEffect(() => {
    envRef.current = env
  }, [env])

  const beginRunRef = useRef(beginRun)
  useEffect(() => {
    beginRunRef.current = beginRun
  }, [beginRun])

  const start = useCallback((): Promise<boolean> => {
    const caps = capsOf({ ...envRef.current, consentOnline: onlineDictationAllowed() })
    // Doppio tocco su "Detta": stessa corsa, così il controller lo tratta come doppia pressione (nessun effetto)
    // e non come una corsa nuova (che chiuderebbe e riaprirebbe l'ascolto).
    const cur = ctrl.getSnapshot()
    const busy = cur.state === 'preparazione' || cur.state === 'ascolto' || cur.state === 'in-pausa'
    const runId = busy && cur.runId !== undefined ? cur.runId : (beginRunRef.current ?? newRunId)()
    // Safari online solo col consenso (mai automatico): parte subito, senza attese, perché Safari vuole
    // start() dentro il tocco.
    if (caps.engines['safari-online'].available) return ctrl.start({ runId, engine: 'safari-online' })
    // Altrimenti solo il motore locale: prepare() decide (e scarica l'italiano se serve), o errore → tastiera.
    // Dopo il tocco si aggiorna la risposta di available() (supported diventa falso se l'italiano non c'è).
    const started = ctrl.start({ runId, engine: 'webspeech-local' })
    if (envRef.current.hasAvailableApi && envRef.current.availability === undefined) void started.finally(probe)
    return started
  }, [ctrl, probe])
  const stop = useCallback(() => ctrl.stop(), [ctrl])
  const flushNow = useCallback(() => ctrl.stopNow(), [ctrl])
  const pause = useCallback(() => ctrl.pause(), [ctrl])
  const resume = useCallback(() => ctrl.resume(), [ctrl])
  const suspend = useCallback(() => (ctrl.getSnapshot().state === 'preparazione' ? ctrl.stop() : ctrl.pause()), [ctrl])
  const cancel = useCallback(() => ctrl.cancel(), [ctrl])

  const capabilities = capsOf({ ...env, consentOnline: onlineDictationAllowed() })
  return {
    listening: snap.state === 'ascolto' || snap.state === 'in-pausa',
    interim: snap.interim,
    error: snap.error?.message,
    preparing: snap.state === 'preparazione' && snap.downloading,
    start,
    stop,
    flushNow,
    supported: capabilities.localPossible,
    onlinePossible: capabilities.onlinePossible,
    state: snap.state,
    pause,
    resume,
    suspend,
    cancel,
    capabilities,
    processing: snap.processing,
  }
}
