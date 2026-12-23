/**
 * Finti riconoscitore e orologio per provare il controller di dettatura senza browser (solo test e QA).
 * Il finto riconoscitore imita la Web Speech API: `results` è l'elenco cumulativo dell'ascolto in corso,
 * l'ultimo risultato può essere intermedio, `start()` su un riconoscitore già avviato lancia un errore.
 */
import type { DictationTimers, Recognizer, RecognizerResultEvent } from '../dictation'

export class FakeRecognizer implements Recognizer {
  onresult: ((e: RecognizerResultEvent) => void) | null = null
  onerror: ((e: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  running = false
  calls: string[] = []
  results: { transcript: string; isFinal: boolean }[] = []
  /** Se true, il prossimo start() lancia (come InvalidStateError). */
  failStart = false

  start() {
    this.calls.push('start')
    if (this.failStart || this.running) throw new Error('InvalidStateError')
    this.running = true
    this.results = []
  }
  stop() {
    this.calls.push('stop')
  }
  abort() {
    this.calls.push('abort')
    this.running = false
  }

  private emit(from: number) {
    this.onresult?.({ resultIndex: from, results: this.results.map((r) => ({ isFinal: r.isFinal, 0: { transcript: r.transcript } })) })
  }
  /** Testo provvisorio: aggiorna l'ultimo risultato intermedio o ne apre uno nuovo. */
  interim(transcript: string) {
    const last = this.results[this.results.length - 1]
    if (last && !last.isFinal) last.transcript = transcript
    else this.results.push({ transcript, isFinal: false })
    this.emit(this.results.length - 1)
  }
  /** Risultato definitivo: chiude l'intermedio in corso o ne aggiunge uno. */
  final(transcript: string) {
    const last = this.results[this.results.length - 1]
    if (last && !last.isFinal) Object.assign(last, { transcript, isFinal: true })
    else this.results.push({ transcript, isFinal: true })
    this.emit(this.results.length - 1)
  }
  /** Rimanda tutto l'elenco com'è (alcuni browser ripetono risultati già definitivi). */
  resend() {
    this.emit(0)
  }
  error(code: string) {
    this.onerror?.({ error: code })
  }
  end() {
    this.running = false
    this.onend?.()
  }
}

/** Orologio manuale con timer. */
export class FakeClock implements DictationTimers {
  t = 0
  private tasks: { at: number; fn: () => void; id: number }[] = []
  private ids = 0
  now = () => this.t
  setTimeout = (fn: () => void, ms: number) => {
    const id = ++this.ids
    this.tasks.push({ at: this.t + ms, fn, id })
    return id
  }
  clearTimeout = (h: unknown) => {
    this.tasks = this.tasks.filter((x) => x.id !== h)
  }
  pending() {
    return this.tasks.length
  }
  advance(ms: number) {
    const end = this.t + ms
    for (;;) {
      this.tasks.sort((a, b) => a.at - b.at)
      const next = this.tasks[0]
      if (!next || next.at > end) break
      this.tasks.shift()
      this.t = next.at
      next.fn()
    }
    this.t = end
  }
}
