/**
 * In poltrona v2, Fase 1: tipi condivisi tra il motore degli appunti (src/domain/chair/session.ts)
 * e il motore di dettatura (src/domain/chair/dictation.ts + src/ui/dictation/).
 *
 * Regole che valgono per tutto il modulo (docs/in-poltrona/FASE1-CONTRATTO.md):
 * - solo logica, niente interfaccia: la UI (Codex) usa queste API;
 * - niente audio salvato, niente servizi cloud scelti in automatico;
 * - ogni appunto appartiene a UNA seduta (visitId) e a UN paziente (patientId), per sempre;
 * - in Fase 1 lo stato vive in memoria dietro ChairRepository: la persistenza è la Fase 2.
 */

/** Da dove arriva il testo di un appunto. 'tastiera' comprende il microfono della tastiera: l'app non li distingue. */
export type SegmentSource = 'voce-locale' | 'voce-online' | 'tastiera' | 'frase-rapida'

/**
 * Visibilità di un appunto (decisione di Mario, 22/12/2026).
 * - 'clinico': appunto clinico, può finire nella documentazione per lo studio e per il paziente;
 * - 'personale': "Solo personale" — promemoria dell'igienista. NON deve MAI comparire nella documentazione
 *   destinata allo studio o al paziente (Visit.notes, riepilogo paziente, PDF/stampa, esportazioni AI, MCP,
 *   trasferimento telefono-PC, link condivisi). Resta nella seduta e nella sua copia cifrata, che va
 *   solo nel backup e sui dispositivi dell'igienista (copy.ts).
 * La regola vale nel DOMINIO: ogni uscita verso terzi passa da `forThirdParties` (session.ts).
 * Qualunque valore diverso da 'clinico' è trattato come 'personale' (si sbaglia dalla parte della riservatezza).
 */
export type Visibility = 'clinico' | 'personale'

/** Motori di dettatura dell'app. Il microfono della tastiera non è un motore dell'app (vedi 'tastiera'). */
export type EngineId = 'webspeech-local' | 'safari-online'

/**
 * Dove avviene il riconoscimento, per quanto l'app può saperlo.
 * - 'dichiarato-dal-browser': il browser ha risposto available() === 'available' con processLocally: è una
 *   dichiarazione del browser, che l'app non può verificare da sola;
 * - 'server': il riconoscimento passa da server esterni (Apple per Safari online);
 * - 'sconosciuto': l'app non può saperlo (es. microfono della tastiera).
 */
export type Processing = 'dichiarato-dal-browser' | 'server' | 'sconosciuto'

/** Un risultato di dettatura consegnato al motore degli appunti. */
export interface DictationResult {
  /** Testo già passato da tidyDictation. */
  text: string
  engine: EngineId
  processing: Processing
  /**
   * true = risultato non definitivo del browser salvato all'uscita (arresto, perdita del microfono, app in
   * background) perché non andasse perso: l'appunto viene marcato "da controllare".
   */
  incomplete: boolean
  /** Il "biglietto" della corsa di dettatura: lega il risultato alla seduta in cui è partita. */
  runId: string
  /** ms epoch. */
  at: number
}

export type ChairErrorCode =
  | 'seduta-inesistente'
  | 'seduta-chiusa'
  | 'seduta-in-pausa'
  | 'paziente-diverso'
  | 'appunto-inesistente'
  | 'testo-vuoto'
  | 'ordine-non-valido'
  | 'niente-da-annullare'
  | 'niente-da-ripristinare'
  | 'corsa-sconosciuta'
  /** Agente 1: addSegment con un id già usato da un appunto con contenuto DIVERSO (mai sovrascrivere). */
  | 'id-duplicato'
  /**
   * Revisione finale #2: il repository ha lanciato un errore che non è un ChairError (quota, IndexedDB chiuso,
   * bug). Solo come esito di deliverDictation: il testo torna alla UI, che deve mostrarlo (mai perderlo).
   */
  | 'errore-salvataggio'
  /**
   * Fase 2: il dispositivo è pieno (QuotaExceededError o errore di transazione equivalente). Nei comandi del
   * manager lo stato NUOVO resta in memoria (`manager.hasPendingSave(visitId)`) e viene ritentato al comando
   * successivo o con `manager.retryPending()`: nessun testo perso. Nelle bozze: niente è stato scritto.
   */
  | 'spazio-insufficiente'
  /**
   * Fase 2 (QA D1): la seduta è stata modificata in un'altra scheda e il comando non si può riapplicare in modo
   * sicuro sullo stato nuovo (annulla/ripristina, riordino, scarta). Lo stato nuovo è già stato notificato; il
   * comando va ripetuto dall'utente. Aggiunte, modifiche, cancellazioni, ripristini, riclassificazioni, pausa,
   * ripresa e chiusura vengono invece riapplicati da soli.
   */
  | 'conflitto-scheda'

export class ChairError extends Error {
  readonly code: ChairErrorCode
  constructor(code: ChairErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'ChairError'
    this.code = code
  }
}
