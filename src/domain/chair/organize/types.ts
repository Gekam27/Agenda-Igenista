/**
 * In poltrona v2, Fase 3 — tipi del motore di riorganizzazione L1 v2 ("classificare, non riscrivere").
 *
 * Contratto: docs/in-poltrona/FASI2-3-CONTRATTO.md (sezione "Fase 3"), architettura §5.3–5.4.
 * Regole che valgono per tutto il modulo:
 * - ogni voce nasce da span ORIGINALI degli appunti (`sources`), mai da testo scritto dal motore;
 * - gli appunti "Solo personale" vanno SOLO nella sezione `personali`, e lì vanno solo loro (o voci aggiunte a mano
 *   in quella sezione); nessuna uscita verso terzi contiene `personali`;
 * - nessuna diagnosi, nessun numero, nessuna parola inventati: il validatore lo verifica (validate.ts);
 * - funzioni pure, niente DOM: compila con tsconfig.sw.
 */
import type { ApprovedNote, ClinicalSection, ProposableField } from '../../../data/types'
import type { Visibility } from '../types'

export type { ApprovedLineOriginal, ApprovedNote, ApprovedNoteSources, AppliedField, ClinicalSection, ProposableField } from '../../../data/types'

/** Sezioni della bozza: le 8 cliniche + `personali` (solo appunti "Solo personale", mai verso terzi). */
export type Section = ClinicalSection | 'personali'

/** Ordine di lettura delle sezioni (anche nella nota approvata, per le cliniche). */
export const SECTION_ORDER: readonly Section[] = [
  'prestazioni',
  'osservazioni',
  'riferito',
  'indici',
  'domiciliari',
  'monitorare',
  'richiamo',
  'da_classificare',
  'personali',
]

/** Sezioni cliniche in ordine (tutte tranne `personali`). */
export const CLINICAL_SECTIONS: readonly ClinicalSection[] = SECTION_ORDER.filter((s): s is ClinicalSection => s !== 'personali')

/** Titoli mostrati e scritti nella nota approvata. */
export const SECTION_TITLES: Readonly<Record<Section, string>> = {
  prestazioni: 'Prestazioni effettuate',
  osservazioni: 'Osservazioni cliniche',
  riferito: 'Informazioni riferite dal paziente',
  indici: 'Indici e misurazioni',
  domiciliari: 'Indicazioni domiciliari',
  monitorare: 'Elementi da monitorare',
  richiamo: 'Richiamo',
  da_classificare: 'Informazioni da classificare',
  personali: 'Promemoria personali',
}

/** true per una sezione valida. */
export function isSection(s: unknown): s is Section {
  return typeof s === 'string' && (SECTION_ORDER as readonly string[]).includes(s)
}

/**
 * Riferimento a un pezzo di appunto: `span` = [inizio, fine) in caratteri sul testo dell'appunto alla versione
 * `segmentVersion` (indice in `ChairSegment.versions`, l'ultima = testo corrente).
 */
export interface SourceRef {
  segmentId: string
  segmentVersion: number
  span: [number, number]
}

/** Unità di misura riconosciute. */
export type NumberUnit = 'mm' | '%' | 'mesi' | 'settimane' | 'giorni' | 'anni'

/**
 * Segnalazioni su una voce. Tutte quelle legate al testo hanno `source`: il punto esatto dell'appunto originale.
 * - negazione/incertezza/correzione: parola trovata (`token`);
 * - numero: `original` com'è stato detto, `normalized` in cifre (con unità se c'è), `value` numerico;
 *   `sospetto` = cifre staccate ("1 8"), numero fuori scala o dente non valido: mai normalizzato in `display`;
 * - dente: numerazione FDI; `proposto` = detto in lettere o cifra per cifra ("uno sei", "4 7"): da confermare;
 *   `valido` = esiste nella numerazione FDI (permanenti 11–48, decidui 51–85);
 * - contraddizione: con un'altra voce (`withItemId`), segnata su entrambe;
 * - non_eseguito: prestazione negata, rimandata o rifiutata (mai in `prestazioni`);
 * - ambiguo: dubbio di sezione o di lettura (`reason`, `candidates`);
 * - non_classificato: nessun indizio di sezione (la voce è in `da_classificare`);
 * - duplicato: identica a una voce precedente della stessa sezione (non scritta due volte nella nota);
 * - fonte-cambiata: voce modificata a mano il cui appunto è cambiato dopo la modifica.
 */
export type Flag =
  | { kind: 'negazione' | 'incertezza' | 'correzione'; token: string; source: SourceRef }
  | {
      kind: 'numero'
      original: string
      normalized: string
      value: number
      unit?: NumberUnit
      sospetto: boolean
      source: SourceRef
    }
  | {
      kind: 'dente'
      original: string
      fdi: string
      proposto: boolean
      valido: boolean
      dentizione?: 'permanente' | 'decidua'
      source: SourceRef
    }
  | { kind: 'contraddizione'; withItemId: string; reason: string }
  | { kind: 'non_eseguito' }
  | { kind: 'ambiguo'; reason: string; candidates?: Section[] }
  | { kind: 'non_classificato' }
  | { kind: 'duplicato'; withItemId: string }
  | { kind: 'fonte-cambiata' }

export type FlagKind = Flag['kind']

/** Durata detta per il richiamo ("tra quattro mesi"). */
export interface RecallDuration {
  amount: number
  unit: 'mesi' | 'settimane' | 'giorni' | 'anni'
}

/**
 * Proposta di campo strutturato legata a una voce. Mai applicata da sola: serve una conferma esplicita
 * (`applyFields` in approve o `applyField`).
 * - plaqueIndex / bleedingIndex: percentuale 0–100;
 * - nextRecall: durata dalla data della visita (il valore 'YYYY-MM' si calcola con la data: fields.ts);
 * - nextTime: testo (gli elementi da monitorare), si calcola sulla bozza intera.
 */
export type ItemFieldProposal =
  | { field: 'plaqueIndex' | 'bleedingIndex'; value: number }
  | { field: 'nextRecall'; duration: RecallDuration }

/** Chi ha prodotto la voce. 'utente' = modificata, spostata, aggiunta o esclusa a mano: la ricomposizione la conserva. */
export type ItemOrigin = 'regola' | 'utente'

/** Una voce della bozza. */
export interface DraftItem {
  /** Voci del motore: id stabile ricavato dalle fonti; voci aggiunte a mano: id generato. */
  id: string
  section: Section
  /**
   * Voci 'regola': ESATTAMENTE gli span originali uniti con uno spazio (il validatore lo verifica).
   * Voci 'utente' modificate: il testo scritto dall'igienista.
   */
  text: string
  /** Forma con normalizzazioni sicure (punteggiatura detta, numeri in cifre, unità). Mai senza `text` originale. */
  display?: string
  /** Fonti originali. Obbligatorie (≥1) per le voci 'regola'; vuote solo per voci aggiunte a mano. */
  sources: SourceRef[]
  flags: Flag[]
  origin: ItemOrigin
  /** 'personale' se e solo se `section === 'personali'`. */
  visibility: Visibility
  /** Testo originale (span uniti) prima della modifica a mano, se la voce è stata modificata. */
  originalText?: string
  /** Contraddizioni/correzioni/ambiguità/da classificare controllate dall'igienista (conferma, modifica o spostamento). */
  reviewed?: boolean
  /** Esclusa a mano dalla nota (resta nella bozza per la tracciabilità e la copertura). */
  excluded?: boolean
  /** Proposta di campo strutturato, se la voce la consente. */
  proposedField?: ItemFieldProposal
}

/** Stato di una versione di bozza. */
export type DraftStatus = 'in_corso' | 'pronta' | 'approvata' | 'scartata'

/** Motore che ha prodotto la bozza. */
export interface EngineInfo {
  level: 'L1'
  name: string
  version: string
}

/** Come è nata una versione di bozza. */
export type DraftChange =
  | 'composta'
  | 'ricomposta'
  | 'voce-spostata'
  | 'voce-modificata'
  | 'voce-aggiunta'
  | 'voce-esclusa'
  | 'voce-ripristinata'
  | 'voce-confermata'
  | 'campo-confermato'
  | 'annulla'
  | 'ripristina'
  | 'approvata'

/**
 * Una versione della bozza (una riga per versione, salvata in locale e cifrata dalla Fase 2; la corrente va anche nella copia, copy.ts).
 * Annulla/ripristina = nuove versioni che riportano il contenuto di una versione precedente/successiva
 * (`parentId` = versione da cui deriva il contenuto, `redoId` = versione da riportare con "ripristina").
 */
export interface ChairDraft {
  id: string
  visitId: string
  patientId: string
  /** 1, 2, 3… crescente per visita: la versione più alta è quella corrente. */
  version: number
  /** Versione il cui contenuto precede questo (per "annulla"). Assente = prima composizione. */
  parentId?: string
  /** Versione da riportare con "ripristina", se c'è. */
  redoId?: string
  change: DraftChange
  engine: EngineInfo
  /** Id degli appunti attivi (clinici e personali) in ordine, alla composizione. */
  segmentIds: string[]
  /** Impronta di tutti gli appunti attivi (testo, versione, visibilità, ordine) alla composizione. */
  inputFingerprint: string
  items: DraftItem[]
  /** Avvisi leggibili (contraddizioni, correzioni, numeri sospetti, voci da classificare…). */
  warnings: string[]
  /** Campi strutturati confermati dall'igienista per questa bozza (scritti nella visita all'approvazione). */
  confirmedFields: ProposableField[]
  status: DraftStatus
  /** ms epoch. */
  createdAt: number
}

/** Esito del validatore. `ok: false` → bozza rifiutata (mai salvata a metà). */
export interface ValidationResult {
  ok: boolean
  errors: string[]
}

/** Codici d'errore stabili del motore di riorganizzazione (oltre a quelli di ChairError della Fase 1). */
export type DraftErrorCode =
  | 'seduta-inesistente'
  | 'paziente-diverso'
  | 'bozza-inesistente'
  | 'bozza-non-corrente'
  | 'bozza-obsoleta'
  | 'voce-inesistente'
  | 'sezione-non-valida'
  | 'voce-personale'
  | 'testo-vuoto'
  | 'validazione-bozza-fallita'
  | 'revisione-incompleta'
  | 'niente-da-approvare'
  | 'niente-da-annullare'
  | 'niente-da-ripristinare'
  | 'nessuna-approvazione'
  | 'campo-non-proposto'
  | 'visita-inesistente'
  | 'motivo-mancante'

export class DraftError extends Error {
  readonly code: DraftErrorCode
  /** Dettagli (es. errori del validatore, voci da controllare). */
  readonly details: string[]
  constructor(code: DraftErrorCode, message?: string, details: string[] = []) {
    super(message ?? code)
    this.name = 'DraftError'
    this.code = code
    this.details = details
  }
}

/** Stato dell'approvazione di una visita, calcolato (mai salvato). */
export interface ApprovalStatus {
  /**
   * - 'non-approvata': nessuna ApprovedNote nella visita;
   * - 'approvata': la nota approvata corrisponde agli appunti clinici attuali;
   * - 'da-riapprovare': un appunto clinico, una visibilità o l'ordine sono cambiati dopo l'approvazione.
   *   `Visit.notes` resta l'ultima approvata finché non si riapprova.
   */
  state: 'non-approvata' | 'approvata' | 'da-riapprovare'
  /** Versione dell'ultima ApprovedNote, se c'è. */
  version?: number
  /** Sezioni interessate dai cambiamenti (solo per 'da-riapprovare'; può essere vuoto se cambia solo l'ordine tra sezioni). */
  sections: ClinicalSection[]
  /** Perché va riapprovata. */
  reasons: ('appunto-modificato' | 'appunto-nuovo' | 'appunto-rimosso' | 'visibilita' | 'ordine' | 'note-modificate')[]
  /** false = la seduta non è su questo dispositivo (nota approvata altrove o seduta cancellata): stato non verificabile. */
  sessionAvailable: boolean
  /** true se la bozza corrente è diversa dalla nota approvata (modifiche non ancora approvate). */
  draftChanged: boolean
  /**
   * true se `Visit.notes` non è più il testo approvato (modificato a mano in VisitForm/"Sistema le note", da un client
   * vecchio o da un conflitto vinto). Motivo 'note-modificate', stato 'da-riapprovare'. Vedi "Testo di riferimento".
   */
  notesDivergent: boolean
}

/** Proposta di campo strutturato calcolata per una visita (con la data della visita per il richiamo). */
export interface FieldProposal {
  field: ProposableField
  value: string | number
  /** Testo originale da mostrare accanto al valore ("diciotto per cento"). */
  original: string
  itemIds: string[]
  /** Già confermata per la bozza corrente. */
  confirmed: boolean
}

/** Una sezione di un output. */
export interface OutputSection {
  section: Section
  title: string
  lines: string[]
}

/** Un output testuale: sezioni + testo semplice pronto da copiare. */
export interface TextOutput {
  sections: OutputSection[]
  /** Testo semplice: "Titolo" su una riga, poi "- voce" per riga; '' se vuoto. */
  text: string
}

/**
 * Output separati per Nordic Clinical (contratto punto 8). Tutti tranne `promemoriaPersonali` vengono SOLO dalla
 * nota approvata (clinica); `promemoriaPersonali` viene dalla bozza approvata locale ed è SOLO per l'igienista.
 */
export interface NordicOutputs {
  /** Testo clinico per la cartella dello studio, sezioni in ordine. */
  notaStudio: TextOutput
  /** Per il paziente: solo indicazioni domiciliari e richiamo, testo approvato. */
  riepilogoPaziente: TextOutput
  /** ⚠️ SOLO per l'igienista, mai esportati, mai stampati per terzi. */
  promemoriaPersonali: TextOutput
  /** Campi strutturati confermati e applicati. */
  campiStrutturati: { field: ProposableField; value: string | number }[]
  /** Elementi da monitorare alla prossima seduta. */
  daMonitorare: TextOutput
  /** Versione e impronta della nota approvata di origine. */
  fromApprovedVersion: number
  hash: string
  /**
   * true se `Visit.notes` è diverso dal testo approvato: gli output qui sopra seguono SEMPRE la nota approvata
   * (testo di riferimento per In poltrona), mentre PDF/AI/MCP leggono `Visit.notes`. La UI DEVE mostrare l'avviso e
   * proporre "Riapprova" o "Importa le modifiche" (le aggiunge come appunto clinico, poi ricompone).
   */
  notesDivergent: boolean
  /** Solo se `notesDivergent`: il testo attuale di `Visit.notes`, per mostrare la differenza o importarlo. */
  visitNotes?: string
}

/** Proprietà comuni a un'ApprovedNote, per i test. */
export type ApprovedNoteLike = Pick<ApprovedNote, 'sections' | 'text'>

/** Campi proponibili, in ordine. */
export const PROPOSABLE_FIELDS: readonly ProposableField[] = ['plaqueIndex', 'bleedingIndex', 'nextRecall', 'nextTime']
