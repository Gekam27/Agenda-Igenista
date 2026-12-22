/**
 * In poltrona v2, Fase 1 — motore degli appunti: modello e comandi PURI della seduta.
 *
 * Contratto: docs/in-poltrona/FASE1-CONTRATTO.md (sezione "Motore degli appunti").
 *
 * Ogni comando riceve lo stato e restituisce un NUOVO stato: niente mutazioni, niente orologio, niente
 * generatori di id (l'ora `now` e gli `id` li passa il chiamante, di solito ChairSessionManager).
 * Se un comando non ha effetto (doppia pressione, testo identico, stesso ordine…) restituisce
 * ESATTAMENTE lo stesso oggetto ricevuto: `next === prev` significa "nessun cambiamento", e in quel caso
 * niente entra nella pila di annullamento.
 * Gli errori sono sempre `ChairError` con un codice stabile (vedi types.ts).
 *
 * Nessun tipo DOM: questo file compila anche con tsconfig.sw.
 */
import { ChairError, type EngineId, type Processing, type SegmentSource, type Visibility } from './types'

/** Numero massimo di operazioni conservate in ciascuna pila (annulla / ripristina). */
export const UNDO_LIMIT = 200

/**
 * Perché è nata una versione del testo di un appunto.
 * 'annullato' / 'ripristinato': il testo è tornato a una versione precedente (undo) o successiva (redo) di
 * una modifica, ridettatura o riclassificazione; la cronologia non si accorcia mai (revisione finale #4).
 * 'riclassificato': è cambiata solo la visibilità (clinico ⇄ personale), il testo è lo stesso.
 */
export type VersionReason = 'creato' | 'modificato' | 'ridettato' | 'riclassificato' | 'annullato' | 'ripristinato'

/** Una versione del testo di un appunto, con la sua provenienza. La prima è sempre la creazione. */
export interface SegmentVersion {
  text: string
  source: SegmentSource
  engine?: EngineId
  processing: Processing
  /** ms epoch. */
  at: number
  reason: VersionReason
  /** Visibilità dell'appunto DA questa versione in poi: la cronologia mostra ogni riclassificazione. */
  visibility: Visibility
}

/**
 * Un appunto (frammento) della seduta. Appartiene a UNA seduta e a UN paziente per sempre.
 * `source`/`engine`/`processing` descrivono il testo CORRENTE (= l'ultima versione); la cronologia
 * completa è in `versions` (vedi anche {@link segmentUsedServer}).
 */
export interface ChairSegment {
  id: string
  visitId: string
  patientId: string
  /** Posizione tra gli appunti attivi: 0..n-1 contigua dopo ogni comando. Per un cancellato è l'ultima posizione avuta. */
  seq: number
  source: SegmentSource
  engine?: EngineId
  processing: Processing
  /** Testo come è arrivato alla creazione (non ripulito), mai modificato. */
  rawText: string
  /** Testo corrente (senza spazi in testa e in coda). */
  text: string
  /** true = risultato provvisorio salvato all'uscita, da controllare. Si spegne con una modifica o una ridettatura definitiva. */
  incomplete: boolean
  /** Cronologia del testo, la prima è la creazione. Non si accorcia mai. */
  versions: SegmentVersion[]
  createdAt: number
  updatedAt: number
  /** Cestino: l'appunto resta nella seduta e si può ripristinare finché la seduta non è chiusa. */
  deleted: boolean
  /**
   * 'clinico' (predefinito) o 'personale' ("Solo personale"). Un appunto personale NON entra mai in
   * {@link joinedText}, {@link notesForVisit}, {@link forThirdParties}. Modifiche e ridettature la conservano;
   * si cambia solo con {@link setSegmentVisibility} (annullabile).
   */
  visibility: Visibility
}

/** Stato della seduta. */
export type SessionStatus = 'attiva' | 'in-pausa' | 'chiusa'

/**
 * Un'operazione annullabile. Le pile conservano solo ciò che serve a tornare indietro e avanti:
 * l'appunto prima/dopo e, quando cambia la posizione degli attivi, l'ordine prima/dopo.
 */
export type ChairOp =
  | { kind: 'aggiunta'; at: number; segment: ChairSegment }
  | { kind: 'modifica' | 'ridettatura'; at: number; before: ChairSegment; after: ChairSegment }
  | { kind: 'riclassificazione'; at: number; before: ChairSegment; after: ChairSegment }
  | {
      kind: 'cancellazione' | 'ripristino'
      at: number
      before: ChairSegment
      after: ChairSegment
      /** id degli appunti attivi in ordine, prima e dopo. */
      orderBefore: string[]
      orderAfter: string[]
    }
  | { kind: 'riordino'; at: number; orderBefore: string[]; orderAfter: string[] }

/** Versione del formato della seduta. 2 = appunti con `visibility` (creata da createSession). */
export const SESSION_SCHEMA = 2

/** La seduta "In poltrona" di una visita. */
export interface ChairSession {
  /** Formato: 2 = ogni appunto e versione ha `visibility`. Assente = seduta della Fase 1 senza visibilità (vedi normalizeSession). */
  schema: typeof SESSION_SCHEMA
  visitId: string
  patientId: string
  status: SessionStatus
  /** Tutti gli appunti, anche i cancellati (deleted=true), in ordine di creazione. L'ordine di lettura è `seq`. */
  segments: ChairSegment[]
  /** Operazioni annullabili, la più recente in fondo. Al massimo {@link UNDO_LIMIT}. */
  undo: ChairOp[]
  /** Operazioni ripristinabili, la più recente in fondo. Al massimo {@link UNDO_LIMIT}. Svuotata da ogni nuovo comando. */
  redo: ChairOp[]
  createdAt: number
  updatedAt: number
}

/**
 * Riferimento obbligatorio di ogni comando: la seduta e il paziente che la UI crede di avere davanti.
 * Se non coincidono con la seduta, il comando fallisce (isolamento rigoroso tra pazienti e sedute).
 */
export interface SessionRef {
  visitId: string
  patientId: string
}

/** Dati di un nuovo appunto. */
export interface NewSegmentInput {
  /** Scelto dal chiamante: ripetere lo stesso id con lo stesso contenuto non ha effetto (doppia pressione). */
  id: string
  /** Testo come arriva (per la voce: già passato da tidyDictation). Vuoto dopo trim → `testo-vuoto`. */
  text: string
  source: SegmentSource
  engine?: EngineId
  /** Predefinito: dedotto da `source` (vedi {@link defaultProcessing}). */
  processing?: Processing
  /** Predefinito false. */
  incomplete?: boolean
  /** Predefinito 'clinico'. 'personale' = "Solo personale", mai nella documentazione per studio e paziente. */
  visibility?: Visibility
}

/** Dati di una modifica a mano. */
export interface EditSegmentInput {
  text: string
  /** Predefinito 'tastiera' (comprende il microfono della tastiera). */
  source?: Extract<SegmentSource, 'tastiera' | 'frase-rapida'>
}

/** Dati di una correzione tramite nuova dettatura. */
export interface RedictateInput {
  text: string
  source: Extract<SegmentSource, 'voce-locale' | 'voce-online'>
  engine?: EngineId
  /** Predefinito: dedotto da `source`. */
  processing?: Processing
  /** Predefinito false. */
  incomplete?: boolean
}

// ---------------------------------------------------------------------------------------------------
// Funzioni di lettura
// ---------------------------------------------------------------------------------------------------

/** true per le sorgenti di dettatura dell'app (non accettate in pausa). */
export function isVoiceSource(source: SegmentSource): boolean {
  return source === 'voce-locale' || source === 'voce-online'
}

/** `processing` predefinito per una sorgente: voce locale = dichiarato dal browser, voce online = server, resto sconosciuto. */
export function defaultProcessing(source: SegmentSource): Processing {
  if (source === 'voce-locale') return 'dichiarato-dal-browser'
  if (source === 'voce-online') return 'server'
  return 'sconosciuto'
}

/** Appunti attivi (non cancellati) ordinati per `seq`. Restituisce un array nuovo. */
export function activeSegments(session: ChairSession): ChairSegment[] {
  return session.segments.filter((s) => !s.deleted).sort((a, b) => a.seq - b.seq)
}

/** true solo per gli appunti esplicitamente clinici. Ogni altro valore (anche mancante) conta come personale. */
export function isClinical(segment: Pick<ChairSegment, 'visibility'>): boolean {
  return segment.visibility === 'clinico'
}

/** Appunti attivi CLINICI ordinati per `seq` (esclusi i personali e i cancellati). */
export function clinicalSegments(session: ChairSession): ChairSegment[] {
  return activeSegments(session).filter(isClinical)
}

/** Appunti attivi PERSONALI ("Solo personale") ordinati per `seq`. Solo per la UI locale: mai verso terzi. */
export function personalSegments(session: ChairSession): ChairSegment[] {
  return activeSegments(session).filter((s) => !isClinical(s))
}

/**
 * ⚠️ SOLO APPUNTI CLINICI. Testo degli appunti attivi **clinici** in ordine, uno per riga (`\n`).
 * Gli appunti "Solo personale" sono SEMPRE esclusi (decisione di Mario), come i cancellati.
 * Non mostra la provenienza. Equivale a `forThirdParties(session).text` e a {@link notesForVisit}.
 */
export function joinedText(session: ChairSession): string {
  return clinicalSegments(session)
    .map((s) => s.text)
    .join('\n')
}

/**
 * Testo degli appunti attivi PERSONALI, uno per riga. Solo per mostrarli separati nella seduta locale
 * (in futuro "Promemoria personali"). NON passarlo MAI a Visit.notes, riepiloghi, PDF, AI, MCP, link, PC.
 */
export function personalText(session: ChairSession): string {
  return personalSegments(session)
    .map((s) => s.text)
    .join('\n')
}

/** Un appunto come può uscire verso terzi: solo testo corrente, nessuna cronologia né provenienza. */
export interface ThirdPartySegment {
  readonly id: string
  /** Posizione tra gli appunti CLINICI (0..n-1), non il `seq` della seduta. */
  readonly seq: number
  readonly text: string
}

/** Vista della seduta destinata a studio e paziente: contiene SOLO appunti clinici attivi. */
export interface ThirdPartyView {
  readonly visitId: string
  readonly patientId: string
  readonly segments: readonly ThirdPartySegment[]
  /** Testo clinico, uno per riga (= {@link joinedText}). */
  readonly text: string
}

/**
 * GUARDIA UNICA verso terzi. Ogni uscita della seduta destinata allo studio o al paziente — `Visit.notes`,
 * riepilogo paziente, PDF e stampa, esportazioni AI, MCP, trasferimento telefono-PC, link condivisi — DEVE
 * essere alimentata soltanto da qui (o da {@link notesForVisit}, che la usa).
 * Contiene solo appunti attivi con visibilità 'clinico'; niente `versions`/`rawText` (la cronologia di un appunto
 * può contenere testo scritto quando era personale) e niente provenienza. Il risultato è congelato.
 */
export function forThirdParties(session: ChairSession): ThirdPartyView {
  // seq rinumerato 0..n-1: le posizioni originali rivelerebbero quanti appunti personali ci sono e dove.
  const segments = clinicalSegments(session).map((s, i) => Object.freeze({ id: s.id, seq: i, text: s.text }))
  return Object.freeze({
    visitId: session.visitId,
    patientId: session.patientId,
    segments: Object.freeze(segments),
    text: segments.map((s) => s.text).join('\n'),
  })
}

/** Il testo da scrivere in `Visit.notes` partendo dalla seduta: solo clinico (= `forThirdParties(session).text`). */
export function notesForVisit(session: ChairSession): string {
  return forThirdParties(session).text
}

/** true se almeno una versione del testo dell'appunto è passata da un server (invariante UI 8 del §9.2). */
export function segmentUsedServer(segment: ChairSegment): boolean {
  return segment.processing === 'server' || segment.versions.some((v) => v.processing === 'server')
}

/** Trova un appunto (anche cancellato) per id. */
export function findSegment(session: ChairSession, id: string): ChairSegment | undefined {
  return session.segments.find((s) => s.id === id)
}

/** true se c'è qualcosa da annullare. */
export function canUndo(session: ChairSession): boolean {
  return session.status !== 'chiusa' && session.undo.length > 0
}

/** true se c'è qualcosa da ripristinare. */
export function canRedo(session: ChairSession): boolean {
  return session.status !== 'chiusa' && session.redo.length > 0
}

// ---------------------------------------------------------------------------------------------------
// Aiuti interni
// ---------------------------------------------------------------------------------------------------

function assertRef(session: ChairSession, ref: SessionRef): void {
  if (ref.visitId !== session.visitId) {
    throw new ChairError('seduta-inesistente', `La seduta ${ref.visitId} non è questa (${session.visitId}).`)
  }
  if (ref.patientId !== session.patientId) {
    throw new ChairError('paziente-diverso', 'Il paziente non coincide con quello della seduta.')
  }
}

function assertWritable(session: ChairSession): void {
  if (session.status === 'chiusa') throw new ChairError('seduta-chiusa', 'La seduta è chiusa: solo lettura.')
}

function assertDictationAccepted(session: ChairSession): void {
  if (session.status === 'in-pausa') {
    throw new ChairError('seduta-in-pausa', 'Seduta in pausa: la dettatura non è accettata.')
  }
}

function requireSegment(session: ChairSession, id: string): ChairSegment {
  const s = findSegment(session, id)
  if (!s) throw new ChairError('appunto-inesistente', `Appunto ${id} inesistente in questa seduta.`)
  return s
}

function cleanText(text: string): string {
  const t = typeof text === 'string' ? text.trim() : ''
  if (!t) throw new ChairError('testo-vuoto', 'Un appunto non può essere vuoto.')
  return t
}

/** Visibilità richiesta → valore valido. Mancante = 'clinico'; valore sconosciuto = errore di programmazione. */
function visibilityOf(v: Visibility | undefined): Visibility {
  if (v === undefined || v === 'clinico') return 'clinico'
  if (v === 'personale') return 'personale'
  throw new Error(`Visibilità non valida: ${String(v)}`)
}

/** L'orologio del telefono può tornare indietro: i tempi della seduta non scendono mai. */
function clock(session: ChairSession, now: number): number {
  return Math.max(now, session.updatedAt)
}

function activeOrder(segments: ChairSegment[]): string[] {
  return segments
    .filter((s) => !s.deleted)
    .sort((a, b) => a.seq - b.seq)
    .map((s) => s.id)
}

/** Assegna seq = indice nell'ordine dato agli appunti attivi elencati; gli altri restano com'erano. */
function applyOrder(segments: ChairSegment[], order: string[]): ChairSegment[] {
  const pos = new Map(order.map((id, i) => [id, i]))
  return segments.map((s) => {
    const p = pos.get(s.id)
    return p === undefined || p === s.seq ? s : { ...s, seq: p }
  })
}

function replaceSegment(segments: ChairSegment[], next: ChairSegment): ChairSegment[] {
  return segments.map((s) => (s.id === next.id ? next : s))
}

function pushBounded(stack: ChairOp[], op: ChairOp): ChairOp[] {
  const next = [...stack, op]
  return next.length > UNDO_LIMIT ? next.slice(next.length - UNDO_LIMIT) : next
}

/** Applica un nuovo comando: nuovi appunti, operazione in cima a `undo`, `redo` svuotata. */
function commit(session: ChairSession, segments: ChairSegment[], op: ChairOp, at: number): ChairSession {
  return { ...session, segments, undo: pushBounded(session.undo, op), redo: [], updatedAt: at }
}

// ---------------------------------------------------------------------------------------------------
// Comandi
// ---------------------------------------------------------------------------------------------------

/**
 * Crea una seduta vuota e attiva per la visita `visitId` del paziente `patientId`.
 * @throws Error se un id è vuoto (errore di programmazione, non un caso d'uso).
 */
export function createSession(visitId: string, patientId: string, now: number): ChairSession {
  if (!visitId || !patientId) throw new Error('createSession: visitId e patientId sono obbligatori')
  return { schema: SESSION_SCHEMA, visitId, patientId, status: 'attiva', segments: [], undo: [], redo: [], createdAt: now, updatedAt: now }
}

/**
 * Normalizza una seduta letta da un archivio (Fase 2, caricamento da Dexie / ripristino).
 * - `schema === 2`: restituita così com'è (stesso oggetto). Un appunto senza `visibility` NON viene corretto:
 *   resta trattato come personale (escluso verso terzi) — un dato rotto non diventa mai clinico.
 * - `schema` assente: seduta della Fase 1, quando la visibilità non esisteva e ogni appunto era clinico. Gli
 *   appunti (anche nelle pile annulla/ripristina) e le versioni senza `visibility` diventano 'clinico'; `schema: 2`.
 * - Qualsiasi altra cosa (schema sconosciuto, campi obbligatori mancanti) → Error: meglio non caricare che indovinare.
 */
export function normalizeSession(raw: unknown): ChairSession {
  const r = raw as Partial<ChairSession> & { schema?: unknown }
  if (!r || typeof r !== 'object' || typeof r.visitId !== 'string' || typeof r.patientId !== 'string' || !Array.isArray(r.segments)) {
    throw new Error('normalizeSession: seduta non valida')
  }
  if (r.schema === SESSION_SCHEMA) return r as ChairSession
  if (r.schema !== undefined) throw new Error(`normalizeSession: schema sconosciuto ${String(r.schema)}`)
  const seg = (s: ChairSegment): ChairSegment => ({
    ...s,
    visibility: s.visibility ?? 'clinico',
    versions: (s.versions ?? []).map((v) => ({ ...v, visibility: v.visibility ?? 'clinico' })),
  })
  const op = (o: ChairOp): ChairOp => {
    if (o.kind === 'aggiunta') return { ...o, segment: seg(o.segment) }
    if (o.kind === 'riordino') return o
    return { ...o, before: seg(o.before), after: seg(o.after) }
  }
  return {
    ...(r as ChairSession),
    schema: SESSION_SCHEMA,
    segments: r.segments.map(seg),
    undo: (r.undo ?? []).map(op),
    redo: (r.redo ?? []).map(op),
  }
}

/**
 * Aggiunge un appunto in fondo agli attivi.
 * - Voce (`voce-locale`/`voce-online`) in pausa → `seduta-in-pausa`; a mano si può scrivere anche in pausa.
 * - Id già presente con lo stesso contenuto (rawText, source, engine) → nessun effetto (doppia pressione),
 *   anche se nel frattempo l'appunto è stato modificato o cancellato. Con contenuto diverso → `id-duplicato`
 *   (mai sovrascrivere un appunto).
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | seduta-in-pausa | testo-vuoto | id-duplicato
 */
export function addSegment(session: ChairSession, ref: SessionRef, input: NewSegmentInput, now: number): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  if (isVoiceSource(input.source)) assertDictationAccepted(session)
  if (!input.id) throw new Error('addSegment: id obbligatorio')
  const existing = findSegment(session, input.id)
  if (existing) {
    const same =
      existing.rawText === input.text &&
      existing.versions[0].source === input.source &&
      existing.versions[0].engine === input.engine &&
      existing.versions[0].visibility === visibilityOf(input.visibility)
    if (same) return session
    throw new ChairError('id-duplicato', `Esiste già un appunto ${input.id} con un altro contenuto.`)
  }
  const text = cleanText(input.text)
  const at = clock(session, now)
  const processing = input.processing ?? defaultProcessing(input.source)
  const visibility = visibilityOf(input.visibility)
  const segment: ChairSegment = {
    id: input.id,
    visitId: session.visitId,
    patientId: session.patientId,
    seq: session.segments.filter((s) => !s.deleted).length,
    source: input.source,
    ...(input.engine ? { engine: input.engine } : {}),
    processing,
    rawText: input.text,
    text,
    incomplete: input.incomplete === true,
    versions: [
      { text, source: input.source, ...(input.engine ? { engine: input.engine } : {}), processing, at, reason: 'creato', visibility },
    ],
    createdAt: at,
    updatedAt: at,
    deleted: false,
    visibility,
  }
  return commit(session, [...session.segments, segment], { kind: 'aggiunta', at, segment }, at)
}

/**
 * Modifica a mano il testo di un appunto (attivo o nel cestino). Conserva la versione precedente in `versions`
 * e spegne `incomplete` (l'igienista l'ha controllato).
 * Testo identico all'attuale: nessun effetto, salvo che l'appunto sia `incomplete` — allora la modifica vale come
 * conferma e spegne il segno (operazione annullabile, nessuna nuova versione).
 * Consentita anche in pausa.
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | appunto-inesistente | testo-vuoto
 */
export function editSegment(
  session: ChairSession,
  ref: SessionRef,
  id: string,
  input: EditSegmentInput,
  now: number,
): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  const before = requireSegment(session, id)
  const text = cleanText(input.text)
  const at = clock(session, now)
  if (text === before.text) {
    if (!before.incomplete) return session
    const after: ChairSegment = { ...before, incomplete: false, updatedAt: at }
    return commit(session, replaceSegment(session.segments, after), { kind: 'modifica', at, before, after }, at)
  }
  const source = input.source ?? 'tastiera'
  const processing: Processing = 'sconosciuto'
  const after: ChairSegment = {
    ...before,
    text,
    source,
    processing,
    incomplete: false,
    versions: [...before.versions, { text, source, processing, at, reason: 'modificato', visibility: before.visibility }],
    updatedAt: at,
  }
  delete after.engine
  return commit(session, replaceSegment(session.segments, after), { kind: 'modifica', at, before, after }, at)
}

/**
 * Corregge un appunto con una nuova dettatura: il testo è sostituito, la versione precedente resta in `versions`
 * con la sua provenienza. Non accettata in pausa (è dettatura).
 * Testo e provenienza identici all'attuale (e non incompleto): nessun effetto.
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | seduta-in-pausa | appunto-inesistente | testo-vuoto
 */
export function redictateSegment(
  session: ChairSession,
  ref: SessionRef,
  id: string,
  input: RedictateInput,
  now: number,
): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  assertDictationAccepted(session)
  const before = requireSegment(session, id)
  const text = cleanText(input.text)
  const processing = input.processing ?? defaultProcessing(input.source)
  const incomplete = input.incomplete === true
  if (
    text === before.text &&
    input.source === before.source &&
    input.engine === before.engine &&
    processing === before.processing &&
    incomplete === before.incomplete
  ) {
    return session
  }
  const at = clock(session, now)
  const after: ChairSegment = {
    ...before,
    text,
    source: input.source,
    processing,
    incomplete,
    versions: [
      ...before.versions,
      {
        text,
        source: input.source,
        ...(input.engine ? { engine: input.engine } : {}),
        processing,
        at,
        reason: 'ridettato',
        visibility: before.visibility,
      },
    ],
    updatedAt: at,
  }
  if (input.engine) after.engine = input.engine
  else delete after.engine
  return commit(session, replaceSegment(session.segments, after), { kind: 'ridettatura', at, before, after }, at)
}

/**
 * Riclassifica un appunto: 'clinico' ⇄ 'personale' ("Solo personale"). Il testo non cambia; la cronologia riceve
 * una versione 'riclassificato' con la nuova visibilità. Annullabile. Stessa visibilità: nessun effetto.
 * Consentita anche in pausa e sugli appunti nel cestino (è un comando manuale).
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | appunto-inesistente
 * @throws Error se `visibility` non è 'clinico' | 'personale'
 */
export function setSegmentVisibility(
  session: ChairSession,
  ref: SessionRef,
  id: string,
  visibility: Visibility,
  now: number,
): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  const before = requireSegment(session, id)
  visibilityOf(visibility) // valida: un valore sconosciuto è un errore di programmazione
  if (before.visibility === visibility) return session
  const at = clock(session, now)
  const after: ChairSegment = {
    ...before,
    visibility,
    versions: [...before.versions, versionOf(before, 'riclassificato', at, visibility)],
    updatedAt: at,
  }
  return commit(session, replaceSegment(session.segments, after), { kind: 'riclassificazione', at, before, after }, at)
}

/** Nuova versione con il testo/provenienza correnti di `seg`. */
function versionOf(seg: ChairSegment, reason: VersionReason, at: number, visibility: Visibility): SegmentVersion {
  return {
    text: seg.text,
    source: seg.source,
    ...(seg.engine ? { engine: seg.engine } : {}),
    processing: seg.processing,
    at,
    reason,
    visibility,
  }
}

/**
 * Sposta un appunto nel cestino (deleted=true) e ricompatta le posizioni degli attivi.
 * Già cancellato: nessun effetto. Consentita anche in pausa.
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | appunto-inesistente
 */
export function removeSegment(session: ChairSession, ref: SessionRef, id: string, now: number): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  const before = requireSegment(session, id)
  if (before.deleted) return session
  const at = clock(session, now)
  const orderBefore = activeOrder(session.segments)
  const orderAfter = orderBefore.filter((x) => x !== id)
  const after: ChairSegment = { ...before, deleted: true, updatedAt: at }
  const segments = applyOrder(replaceSegment(session.segments, after), orderAfter)
  return commit(session, segments, { kind: 'cancellazione', at, before, after, orderBefore, orderAfter }, at)
}

/**
 * Riporta un appunto dal cestino tra gli attivi, nella posizione che aveva (o in fondo se ora ce ne sono meno).
 * Già attivo: nessun effetto. Consentita anche in pausa.
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | appunto-inesistente
 */
export function restoreSegment(session: ChairSession, ref: SessionRef, id: string, now: number): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  const before = requireSegment(session, id)
  if (!before.deleted) return session
  const at = clock(session, now)
  const orderBefore = activeOrder(session.segments)
  const pos = Math.min(Math.max(0, before.seq), orderBefore.length)
  const orderAfter = [...orderBefore.slice(0, pos), id, ...orderBefore.slice(pos)]
  const after: ChairSegment = { ...before, deleted: false, seq: pos, updatedAt: at }
  const segments = applyOrder(replaceSegment(session.segments, after), orderAfter)
  return commit(session, segments, { kind: 'ripristino', at, before, after, orderBefore, orderAfter }, at)
}

/**
 * Riordina gli appunti attivi. `ids` deve essere una permutazione COMPLETA degli id attivi (niente mancanti,
 * doppi, cancellati o estranei), altrimenti `ordine-non-valido`. Stesso ordine: nessun effetto.
 * Consentita anche in pausa.
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | ordine-non-valido
 */
export function reorderSegments(session: ChairSession, ref: SessionRef, ids: readonly string[], now: number): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  const orderBefore = activeOrder(session.segments)
  const set = new Set(ids)
  if (ids.length !== orderBefore.length || set.size !== ids.length || orderBefore.some((id) => !set.has(id))) {
    throw new ChairError('ordine-non-valido', 'Il nuovo ordine deve contenere tutti e soli gli appunti attivi.')
  }
  if (ids.every((id, i) => orderBefore[i] === id)) return session
  const at = clock(session, now)
  const orderAfter = [...ids]
  return commit(session, applyOrder(session.segments, orderAfter), { kind: 'riordino', at, orderBefore, orderAfter }, at)
}

/**
 * Mette in pausa la seduta (la dettatura non è più accettata). Già in pausa: nessun effetto. Non annullabile.
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa
 */
export function pauseSession(session: ChairSession, ref: SessionRef, now: number): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  if (session.status === 'in-pausa') return session
  return { ...session, status: 'in-pausa', updatedAt: clock(session, now) }
}

/**
 * Riprende una seduta in pausa. Già attiva: nessun effetto. Non annullabile.
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa
 */
export function resumeSession(session: ChairSession, ref: SessionRef, now: number): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  if (session.status === 'attiva') return session
  return { ...session, status: 'attiva', updatedAt: clock(session, now) }
}

/**
 * Chiude la seduta: da qui solo lettura. Le pile annulla/ripristina vengono svuotate (non servono più).
 * Gli appunti nel cestino restano nella seduta (deleted=true), ma non sono più ripristinabili; la loro
 * eliminazione definitiva è una decisione della Fase 2/3. Già chiusa: nessun effetto.
 * @throws ChairError seduta-inesistente | paziente-diverso
 */
export function closeSession(session: ChairSession, ref: SessionRef, now: number): ChairSession {
  assertRef(session, ref)
  if (session.status === 'chiusa') return session
  return { ...session, status: 'chiusa', undo: [], redo: [], updatedAt: clock(session, now) }
}

/**
 * Riporta il TESTO corrente di un appunto a quello di `target` (undo/redo di modifica o ridettatura) partendo
 * dall'appunto com'è ORA: la cronologia `versions` si allunga (voce 'annullato'/'ripristinato'), mai si accorcia.
 * La visibilità NON cambia (è dell'appunto, non del testo): la riporta indietro solo l'annullamento di una
 * riclassificazione ({@link revertVisibility}).
 */
function revertText(cur: ChairSegment, target: ChairSegment, reason: 'annullato' | 'ripristinato', at: number): ChairSegment {
  const changed =
    cur.text !== target.text || cur.source !== target.source || cur.engine !== target.engine || cur.processing !== target.processing
  const next: ChairSegment = {
    ...cur,
    text: target.text,
    source: target.source,
    processing: target.processing,
    incomplete: target.incomplete,
    versions: changed
      ? [
          ...cur.versions,
          {
            text: target.text,
            source: target.source,
            ...(target.engine ? { engine: target.engine } : {}),
            processing: target.processing,
            at,
            reason,
            visibility: cur.visibility,
          },
        ]
      : cur.versions,
    updatedAt: at,
  }
  if (target.engine) next.engine = target.engine
  else delete next.engine
  return next
}

/** Undo/redo di una riclassificazione: riporta la visibilità a quella di `target`, aggiungendo una versione. */
function revertVisibility(cur: ChairSegment, target: ChairSegment, reason: 'annullato' | 'ripristinato', at: number): ChairSegment {
  if (cur.visibility === target.visibility) return cur
  return {
    ...cur,
    visibility: target.visibility,
    versions: [...cur.versions, versionOf(cur, reason, at, target.visibility)],
    updatedAt: at,
  }
}

/** Cambia solo cestino/posizione dell'appunto corrente (la cronologia resta quella attuale). */
function setDeleted(segments: ChairSegment[], id: string, deleted: boolean, order: string[], at: number): ChairSegment[] {
  const cur = segments.find((s) => s.id === id)
  if (!cur) return segments
  return applyOrder(replaceSegment(segments, { ...cur, deleted, updatedAt: at }), order)
}

/**
 * Applica l'operazione all'indietro (`dir = 'undo'`) o in avanti (`dir = 'redo'`) sugli appunti ATTUALI.
 * Niente testo distrutto (revisione finale #4): annullare un'aggiunta sposta l'appunto nel cestino, annullare
 * una modifica aggiunge una versione. Quello che torna esattamente com'era è lo stato visibile (appunti attivi,
 * ordine, testo e provenienza correnti).
 */
function applyOp(segments: ChairSegment[], op: ChairOp, dir: 'undo' | 'redo', at: number): ChairSegment[] {
  switch (op.kind) {
    case 'aggiunta': {
      const id = op.segment.id
      const order = activeOrder(segments).filter((x) => x !== id)
      if (dir === 'redo') order.splice(Math.min(op.segment.seq, order.length), 0, id)
      return setDeleted(segments, id, dir === 'undo', order, at)
    }
    case 'modifica':
    case 'ridettatura': {
      const cur = segments.find((s) => s.id === op.before.id)
      if (!cur) return segments
      return replaceSegment(
        segments,
        dir === 'undo' ? revertText(cur, op.before, 'annullato', at) : revertText(cur, op.after, 'ripristinato', at),
      )
    }
    case 'riclassificazione': {
      const cur = segments.find((s) => s.id === op.before.id)
      if (!cur) return segments
      return replaceSegment(
        segments,
        dir === 'undo' ? revertVisibility(cur, op.before, 'annullato', at) : revertVisibility(cur, op.after, 'ripristinato', at),
      )
    }
    case 'cancellazione':
    case 'ripristino': {
      const target = dir === 'undo' ? op.before : op.after
      return setDeleted(segments, target.id, target.deleted, dir === 'undo' ? op.orderBefore : op.orderAfter, at)
    }
    case 'riordino':
      return applyOrder(segments, dir === 'undo' ? op.orderBefore : op.orderAfter)
  }
}

/**
 * Annulla l'ultima operazione sugli appunti (aggiunta, modifica, ridettatura, riclassificazione, cancellazione,
 * ripristino, riordino).
 * Consentito anche in pausa. Nessun testo viene distrutto (revisione finale #4): annullare un'aggiunta sposta
 * l'appunto nel cestino (ripristinabile con {@link restoreSegment} o con redo); annullare una modifica o una
 * ridettatura riporta il testo precedente aggiungendo una versione 'annullato' (`versions` non si accorcia).
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | niente-da-annullare
 */
export function undo(session: ChairSession, ref: SessionRef, now: number): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  const op = session.undo[session.undo.length - 1]
  if (!op) throw new ChairError('niente-da-annullare', 'Niente da annullare.')
  return {
    ...session,
    segments: applyOp(session.segments, op, 'undo', clock(session, now)),
    undo: session.undo.slice(0, -1),
    redo: pushBounded(session.redo, op),
    updatedAt: clock(session, now),
  }
}

/**
 * Ripristina l'ultima operazione annullata. Consentito anche in pausa.
 * @throws ChairError seduta-inesistente | paziente-diverso | seduta-chiusa | niente-da-ripristinare
 */
export function redo(session: ChairSession, ref: SessionRef, now: number): ChairSession {
  assertRef(session, ref)
  assertWritable(session)
  const op = session.redo[session.redo.length - 1]
  if (!op) throw new ChairError('niente-da-ripristinare', 'Niente da ripristinare.')
  return {
    ...session,
    segments: applyOp(session.segments, op, 'redo', clock(session, now)),
    undo: pushBounded(session.undo, op),
    redo: session.redo.slice(0, -1),
    updatedAt: clock(session, now),
  }
}
