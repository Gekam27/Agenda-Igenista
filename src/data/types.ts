/**
 * Modello dati dell'Agenda Igienista.
 *
 * Convenzioni:
 * - Le date di calendario sono stringhe ISO 'YYYY-MM-DD' (nessun fuso orario:
 *   un appuntamento del 14 dicembre resta del 14 dicembre ovunque).
 * - Gli orari sono stringhe 'HH:mm' (24h).
 * - Gli id sono UUID generati sul dispositivo, così i dati possono essere
 *   sincronizzati in futuro con un database cloud senza conflitti di chiave.
 * - Ogni record ha createdAt/updatedAt (ISO datetime) per sincronizzazione e audit.
 */

export type ISODate = string // 'YYYY-MM-DD'
export type HHmm = string // 'HH:mm'
export type ISODateTime = string

export interface BaseRecord {
  id: string
  createdAt: ISODateTime
  updatedAt: ISODateTime
}

export interface Studio extends BaseRecord {
  name: string
  address?: string
  /** Colore esadecimale usato in agenda e statistiche. */
  color: string
  /** Giorni fissi della settimana: 0 = domenica … 6 = sabato. */
  weekdays: number[]
  startTime?: HHmm
  endTime?: HHmm
  secretaryContact?: string
  archived?: boolean
  /** Come ti paga (per calcolare quanto hai guadagnato). */
  pay?: StudioPay
}

export interface TreatmentType extends BaseRecord {
  name: string
  durationMin: number
  /** Cosa preparare per questo tipo di seduta (testo libero). */
  prepare?: string
  color: string
  archived?: boolean
}

export interface Patient extends BaseRecord {
  firstName: string
  lastName: string
  birthDate?: ISODate
  taxCode?: string
  phone?: string
  email?: string
  /** Studi in cui la paziente/il paziente è seguito. */
  studioIds: string[]
  allergies?: string
  /** Anamnesi e avvertenze cliniche (farmaci, fumo, patologie…). */
  medicalNotes?: string
  dentist?: string
  orthodontist?: string
  profilePhotoId?: string
  archived?: boolean
  /** Ogni quanti mesi richiamarlo (se manca: valore predefinito delle impostazioni). */
  recallMonths?: number
  /** Stato del contatto per il richiamo in corso (vale solo per quella scadenza). */
  recallContact?: RecallContact
}

export const RECALL_CONTACT_STATUSES = ['contattato', 'prenotato'] as const
export type RecallContactStatus = (typeof RECALL_CONTACT_STATUSES)[number]

export interface RecallContact {
  status: RecallContactStatus
  /** Quando è stato segnato. */
  at: ISODateTime
  /** Scadenza ('YYYY-MM') a cui si riferisce: se la scadenza cambia, lo stato decade. */
  due: string
}

export const APPOINTMENT_STATUSES = ['previsto', 'fatto', 'annullato', 'non_presentato'] as const
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number]

export interface Appointment extends BaseRecord {
  date: ISODate
  time: HHmm
  durationMin: number
  studioId: string
  patientId: string
  treatmentTypeId: string
  status: AppointmentStatus
  notes?: string
}

/**
 * Ciò che serve per calcolare un compenso, e niente di più. È anche tutto quello che resta delle sedute di un
 * paziente eliminato (tabella `worked`): nessun nome, nessun legame con il paziente, nessuna nota, nessun orario.
 */
export type WorkedSession = Pick<Appointment, 'id' | 'date' | 'studioId' | 'treatmentTypeId' | 'durationMin' | 'status'>

export interface Visit extends BaseRecord {
  patientId: string
  appointmentId?: string
  date: ISODate
  studioId?: string
  treatmentTypeId?: string
  /** Note cliniche della seduta. */
  notes: string
  /** Indice di placca, percentuale 0–100. */
  plaqueIndex?: number
  /** Indice di sanguinamento, percentuale 0–100. */
  bleedingIndex?: number
  /** Note libere sul sondaggio parodontale. */
  probing?: string
  /** Sondaggio parodontale disegnato: profondità delle tasche dente per dente. */
  perio?: PerioChart
  /** Promemoria per la prossima seduta (finisce nel "cosa preparare"). */
  nextTime?: string
  /** Prossimo richiamo consigliato, 'YYYY-MM'. */
  nextRecall?: string
  /**
   * Il testo delle note com'era prima di ogni "Sistema le note" (la voce più recente in fondo, al massimo 10).
   * Sta nel payload cifrato come `notes`: non esce mai dall'app (PDF, link, export per l'AI, giornale, MCP).
   */
  notesHistory?: NotesHistoryEntry[]
  /**
   * In poltrona v2, Fase 3: l'ultima nota APPROVATA dall'igienista (src/domain/chair/organize/). Solo sezioni
   * cliniche, MAI i promemoria personali. `notes` contiene il suo `text`. Sta nel payload cifrato come `notes`
   * e si sincronizza con la visita. Assente = nessuna approvazione (note scritte come prima).
   */
  approvedNote?: ApprovedNote
}

export interface NotesHistoryEntry {
  /** Le note prima del riordino (o dell'approvazione), esattamente come erano. */
  text: string
  /** Quando è stato applicato il riordino o l'approvazione (ISO). */
  at: string
  /** 'prima-dell-approvazione': testo sostituito da una nota approvata In poltrona (Fase 3). */
  reason: 'prima-del-riordino' | 'prima-dell-approvazione'
  /** Impronta delle note subito dopo il riordino: "Annulla" vale solo se le note sono ancora quelle. */
  afterHash?: string
}

/**
 * Sezioni CLINICHE di una nota approvata (In poltrona v2, Fase 3). I promemoria personali non ci sono mai.
 * Ordine e titoli: src/domain/chair/organize/types.ts (SECTION_ORDER, SECTION_TITLES).
 */
export type ClinicalSection =
  | 'prestazioni'
  | 'osservazioni'
  | 'riferito'
  | 'indici'
  | 'domiciliari'
  | 'monitorare'
  | 'richiamo'
  | 'da_classificare'

/** Campi strutturati della visita che una nota può proporre (applicati solo con conferma esplicita). */
export type ProposableField = 'plaqueIndex' | 'bleedingIndex' | 'nextRecall' | 'nextTime'

/** Un campo strutturato applicato alla visita da una nota approvata. */
export interface AppliedField {
  field: ProposableField
  value: string | number
  /** ISO. */
  at: string
}

/** Gli appunti CLINICI (id + versione) da cui viene una sezione: servono a capire se la nota va riapprovata. */
export interface ApprovedNoteSources {
  section: ClinicalSection
  segments: { segmentId: string; segmentVersion: number }[]
}

/** Riga approvata in forma normalizzata e la sua forma dettata ("Indice di placca 18%" ← "indice di placca diciotto per cento"). */
export interface ApprovedLineOriginal {
  section: ClinicalSection
  /** La riga come compare in `sections[].lines`. */
  line: string
  /** Il testo dettato (o scritto) da cui viene, prima della normalizzazione. */
  original: string
}

/**
 * Nota approvata (architettura §5.3, contratto Fasi 2–3 punto 6). Immutabile: una rettifica è una nuova
 * versione con `amends`. Contiene SOLO testo clinico approvato; nessun appunto personale, nessuna cronologia.
 */
export interface ApprovedNote {
  /** 1, poi +1 a ogni nuova approvazione o rettifica. */
  version: number
  /** Testo approvato (markdown minimo **Titolo** / - voce, compatibile con parseNotes): = Visit.notes. */
  text: string
  /** Righe approvate per sezione, nell'ordine delle sezioni. Solo sezioni cliniche non vuote. */
  sections: { section: ClinicalSection; lines: string[] }[]
  /** ISO. */
  approvedAt: string
  fromDraftId: string
  fromDraftVersion: number
  /** Impronta (SHA-256) degli appunti clinici attivi, in ordine, con versione e testo, usati per l'approvazione. */
  sourceFingerprint: string
  /** Fonti per sezione (solo appunti clinici). */
  sources: ApprovedNoteSources[]
  /** Id degli appunti clinici attivi, in ordine, al momento dell'approvazione. */
  segmentOrder: string[]
  /** Campi strutturati confermati e scritti nella visita. */
  appliedFields: AppliedField[]
  /**
   * Forma originale delle righe normalizzate (solo quelle che differiscono dal dettato). Decisione di Mario
   * (2026-12-22): l'originale si conserva sempre. Assente nelle note senza normalizzazioni.
   */
  originals?: ApprovedLineOriginal[]
  /** Versione rettificata da questa. */
  amends?: number
  /** Hash della nota rettificata: identifica la precedente anche se due dispositivi hanno usato lo stesso numero. */
  amendsHash?: string
  amendReason?: string
  engine: { level: 'L1'; name: string; version: string }
  /** SHA-256 (hex) di text + sections. */
  hash: string
}

/**
 * Sondaggio parodontale. Numerazione FDI dei denti ('11'…'48').
 * Ogni dente ha 6 siti, sempre in quest'ordine:
 * vestibolari distale, centrale, mesiale, poi linguali/palatali distale, centrale, mesiale.
 */
export interface PerioTooth {
  /** Profondità di sondaggio in mm per i 6 siti (null = non misurato). */
  pd: (number | null)[]
  /** Sanguinamento al sondaggio per i 6 siti. */
  bop: boolean[]
  missing?: boolean
  /** Mobilità 0–3. */
  mobility?: number
}

export interface PerioChart {
  teeth: Record<string, PerioTooth>
}

export const PHOTO_KINDS = ['profilo', 'intraorale', 'radiografia', 'documento'] as const
export type PhotoKind = (typeof PHOTO_KINDS)[number]

/** Dati di una foto (senza i byte dell'immagine, che si leggono a parte). */
export interface Photo extends BaseRecord {
  patientId: string
  visitId?: string
  kind: PhotoKind
  date: ISODate
  caption?: string
  mime: string
}

/** Per salvare una foto nuova: i metadati più l'immagine e la miniatura. */
export interface PhotoInput {
  patientId: string
  visitId?: string
  kind: PhotoKind
  date: ISODate
  caption?: string
  /** Immagine ridimensionata (lato lungo max 1600 px, senza EXIF). */
  image: Blob
  /** Miniatura (lato lungo max 320 px). */
  thumb: Blob
}

export interface Settings {
  id: 'app'
  morningEnabled: boolean
  morningTime: HHmm
  eveningEnabled: boolean
  eveningTime: HHmm
  weeklyEnabled: boolean
  /** Giorno e ora del recap settimanale: domenica sera. */
  weeklyTime: HHmm
  /** Ultima data in cui ogni notifica è stata mostrata (evita doppioni). */
  lastShown: Partial<Record<NotificationKind, ISODate>>
  /** Ultimo backup esportato (ISO datetime). */
  lastBackupAt?: ISODateTime
  /** Blocco automatico dopo N minuti di inattività. */
  autoLockMinutes: number
  /** Titolare del trattamento dati, scritto nell'informativa (es. nome dell'igienista o dello studio). */
  privacyController?: string
  /** Richiamo predefinito in mesi (se il paziente non ne ha uno suo). */
  recallMonthsDefault?: number
  /** Testo del messaggio di richiamo: {nome}, {cognome}, {studio}, {mesi}. */
  recallMessage?: string
  /** Frasi rapide della modalità poltrona (se assente: quelle predefinite). */
  chairTemplates?: string[]
  /** Nome con cui il giornale parlato ti saluta ("Buongiorno Lucrezia!"). */
  userName?: string
  /** Voce scelta per il giornale (voiceURI della Web Speech API); assente = la prima voce italiana locale. */
  voiceURI?: string
  /** Velocità della voce, 0.8–1.3 (1 = normale). */
  voiceRate?: number
  /** Notifica del mattino anche ad app chiusa (Web Push dal cloud) attiva su questo telefono. */
  pushMorning?: boolean
  /** Obiettivo crediti ECM del triennio (predefinito 150). */
  ecmTarget?: number
  /** Primo anno del triennio ECM in corso (predefinito 2026). */
  ecmTrienniumStart?: number
}

export const DEFAULT_CHAIR_TEMPLATES: string[] = [
  'Placca interprossimale abbondante',
  'Tartaro sopragengivale linguale inferiori',
  'Sanguinamento al sondaggio',
  'Ipersensibilità dentinale',
  'Pigmentazioni da fumo/caffè',
  'Rimotivazione all’igiene domiciliare',
  'Consigliato scovolino',
  'Consigliato spazzolino elettrico',
  'Consigliato filo interdentale',
  'Applicato fluoro',
  'Air polishing',
  'Ultrasuoni e curette',
]

export type NotificationKind = 'morning' | 'evening' | 'weekly'

export const DEFAULT_SETTINGS: Settings = {
  id: 'app',
  morningEnabled: true,
  morningTime: '07:00',
  eveningEnabled: true,
  eveningTime: '21:00',
  weeklyEnabled: true,
  weeklyTime: '20:00',
  lastShown: {},
  autoLockMinutes: 5,
}

/**
 * File di backup ".agenda": sempre cifrato. Contiene la DEK incartata
 * (si apre con la frase segreta o la chiave di recupero di quando è stato fatto)
 * e tutti i dati cifrati con la DEK.
 */
export interface BackupFile {
  app: 'agenda-igienista'
  format: 'agenda-backup'
  version: 1
  exportedAt: ISODateTime
  /** Record della cassaforte (DEK incartata, parametri KDF). Nessun segreto in chiaro. */
  vault: unknown
  /** Tutte le tabelle, cifrate con la DEK: "v1.<base64url>". */
  data: string
}

// ---- Condivisione della scheda e strumenti GDPR ----

/** Parti della scheda che si possono mettere nel PDF per il dentista. */
export const SHARE_FIELDS = ['anagrafica', 'contatti', 'avvertenze', 'visite', 'indici', 'sondaggio', 'richiamo'] as const
export type ShareField = (typeof SHARE_FIELDS)[number]

export const RECIPIENT_ROLES = ['dentista', 'ortodontista', 'altro'] as const
export type RecipientRole = (typeof RECIPIENT_ROLES)[number]

/** Una riga del registro delle condivisioni: cosa è uscito dal telefono, a chi e quando. */
export interface ShareRecord extends BaseRecord {
  patientId: string
  date: ISODate
  recipient: string
  recipientRole: RecipientRole
  purpose?: string
  fields: ShareField[]
  /** Foto incluse nel PDF. */
  photoIds: string[]
  /** Quante visite sono finite nel PDF. */
  visitCount: number
  /** pdf = file mandato dal telefono; link = link cifrato con scadenza. */
  method: 'pdf' | 'link'
  fileName: string
  /** Solo per i link: id sul server, scadenza e revoca. */
  linkId?: string
  linkExpiresAt?: ISODateTime
  linkRevokedAt?: ISODateTime
  /** Aperture massime del link. */
  linkMaxOpens?: number
  /** PIN del link (da dire a voce): resta qui, cifrato, se serve ripeterlo. */
  linkPin?: string
  /** Non c'era un consenso firmato nell'app che copra questo invio: l'igienista ha dichiarato di averlo in altro modo. */
  consentElsewhere?: boolean
  /** `in-corso` = annotato prima di mandarlo e mai confermato (l'app può essersi chiusa nel mezzo); `annullato` = non è uscito. */
  delivery?: 'in-corso' | 'annullato'
  /** Firme e revoche del paziente note qui al momento dell'invio. */
  consentsSeen?: string[]
}

export const SIGNER_ROLES = ['paziente', 'genitore', 'tutore'] as const
export type SignerRole = (typeof SIGNER_ROLES)[number]

/** Consenso informato al trattamento dei dati, firmato sul telefono. */
export interface Consent extends BaseRecord {
  patientId: string
  date: ISODate
  /** Versione del testo dell'informativa mostrata. */
  textVersion: string
  /** Testo esatto mostrato al momento della firma (prova di cosa è stato firmato). */
  text: string
  controller: string
  signerName: string
  signerRole: SignerRole
  choices: {
    /** Dati sanitari per la cura: obbligatorio per usare la scheda. */
    cura: true
    foto: boolean
    condivisione: boolean
    promemoria: boolean
  }
  /** Firma disegnata, immagine PNG come data URL. */
  signature: string
  /** Revoca di tutto, come la scrivevano le versioni prima di `revokes`. */
  revokedAt?: ISODateTime
  /**
   * Questa riga non è una firma ma una REVOCA, di alcune finalità o di tutto. È una riga a parte, mai una modifica
   * del consenso firmato: due revoche fatte insieme su due dispositivi così restano entrambe.
   */
  revokes?: ConsentPurpose[] | 'tutto'
  /** Firme e revoche già note qui quando è nata questa riga: dice cosa viene dopo cosa anche con un orologio sbagliato. */
  follows?: string[]
}
/** Finalità facoltative: ognuna si dà, si nega e si revoca per conto suo. */
export const CONSENT_PURPOSES = ['foto', 'condivisione', 'promemoria'] as const
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number]

/**
 * Nota scritta dalla tua AI (Claude, ChatGPT…) tramite il collegamento sul PC.
 * È solo un suggerimento: non cambia schede, sedute o appuntamenti.
 * kind 'preparazione' = per un appuntamento; 'riepilogo' = per la giornata.
 */
export interface AiNote extends BaseRecord {
  /** Giorno a cui si riferisce. */
  date: ISODate
  kind: 'preparazione' | 'riepilogo'
  patientId?: string
  appointmentId?: string
  text: string
  /** Nome del programma che l'ha scritta (es. "Claude"). */
  source?: string
  /** Scartata dall'igienista: non si mostra più. */
  dismissed?: boolean
}

// ---- Lavoro: studi e compensi, incassi, ECM, scadenze, documenti ----

/**
 * Come ti paga uno studio.
 * - seduta: una cifra fissa per seduta fatta (con eventuali cifre diverse per tipo di seduta)
 * - percentuale: una percentuale di quanto paga il paziente (serve il listino per tipo di seduta)
 * - ora: una cifra all'ora (ore del turno se lo studio ha orari, altrimenti durata delle sedute)
 * - giornata: una cifra per ogni giorno in cui hai lavorato lì
 * - mensile: una cifra fissa al mese
 */
export const PAY_MODELS = ['seduta', 'percentuale', 'ora', 'giornata', 'mensile'] as const
export type PayModel = (typeof PAY_MODELS)[number]

export interface StudioPay {
  model: PayModel
  /** € per seduta / € all'ora / € al giorno / € al mese, o la percentuale (0–100). */
  amount: number
  /** Per tipo di seduta: € per seduta (modello seduta) o prezzo al paziente (modello percentuale). */
  byTreatment?: Record<string, number>
  /** Le sedute "non presentato" si pagano lo stesso? */
  payNoShow?: boolean
  /** Entro quanti giorni dalla fine del mese di solito paga. */
  paymentDays?: number
  /** Da quale mese ('YYYY-MM') tieni il conto di cosa ti deve: i mesi prima non risultano "da incassare". */
  trackFrom?: string
  notes?: string
  /** Condizioni di prima, dalla più vecchia: i mesi già lavorati si calcolano con quelle di allora. */
  previous?: PastPay[]
}

/** Condizioni di pagamento valide fino a un certo mese compreso ('YYYY-MM'). */
export interface PastPay extends Pick<StudioPay, 'model' | 'amount' | 'byTreatment' | 'payNoShow'> {
  until: string
  /** Minuti del turno di allora (modello "ora"; 0 = si contavano le sedute). */
  shiftMin?: number
}

/** Un pagamento ricevuto da uno studio. */
export interface Payment extends BaseRecord {
  studioId: string
  /** Giorno in cui è arrivato. */
  date: ISODate
  /** Mese di lavoro a cui si riferisce, 'YYYY-MM'. */
  month: string
  /** Importo lordo in euro. */
  amount: number
  method?: 'bonifico' | 'contanti' | 'assegno' | 'altro'
  /** Numero della fattura o della ricevuta (se c'è). */
  reference?: string
  notes?: string
}

export const ECM_KINDS = ['FAD', 'RES', 'FSC', 'altro'] as const
export type EcmKind = (typeof ECM_KINDS)[number]

/** Un corso o un evento ECM. */
export interface EcmCourse extends BaseRecord {
  title: string
  provider?: string
  /** Data di conseguimento dei crediti. */
  date: ISODate
  credits: number
  kind: EcmKind
  /** Documento con l'attestato. */
  docId?: string
  notes?: string
}

export const DEADLINE_CATEGORIES = ['albo', 'assicurazione', 'ecm', 'pec', 'firma', 'contratto', 'salute', 'altro'] as const
export type DeadlineCategory = (typeof DEADLINE_CATEGORIES)[number]

/** Una scadenza professionale (quota dell'albo, polizza, PEC…). */
export interface Deadline extends BaseRecord {
  title: string
  category: DeadlineCategory
  due: ISODate
  repeat: 'nessuna' | 'annuale'
  /** Importo da pagare, se c'è. */
  amount?: number
  notes?: string
  /** Fatta (solo per le scadenze che non si ripetono). */
  done?: boolean
  /** Ultima volta che è stata segnata come fatta. */
  lastDoneAt?: ISODate
}

export const DOC_CATEGORIES = ['identita', 'titoli', 'albo', 'assicurazione', 'ecm', 'contratto', 'fiscale', 'altro'] as const
export type DocCategory = (typeof DOC_CATEGORIES)[number]

/** Un tuo documento personale (senza i byte del file, che si leggono a parte). */
export interface WorkDoc extends BaseRecord {
  title: string
  category: DocCategory
  /** Data del documento. */
  date: ISODate
  /** Scadenza del documento (carta d'identità, polizza…). */
  expires?: ISODate
  notes?: string
  mime: string
  fileName: string
  size: number
}

export interface WorkDocInput {
  id?: string
  /** La versione da cui è partito il modulo: se intanto ne è arrivata un'altra, quella si conserva come conflitto. */
  updatedAt?: ISODateTime
  title: string
  category: DocCategory
  date: ISODate
  expires?: ISODate
  notes?: string
  /** Il file; assente = si tiene quello già salvato (solo modifica). */
  file?: Blob
  fileName?: string
  /** Miniatura JPEG per le immagini. */
  thumb?: Blob
}

/**
 * Due versioni dello stesso record scritte in parallelo (di solito offline su due
 * dispositivi): la sincronizzazione ne tiene una, l'altra si conserva qui, cifrata,
 * finché l'utente non sceglie. Il testo clinico non viene MAI fuso automaticamente.
 *
 * - `edit`: una modifica è stata superata da un'altra parallela; `lost` è la versione superata.
 * - `deleted-here`: questo record era stato cancellato, ma un'altra modifica parallela lo ha
 *   fatto tornare; scegliere `apply-lost` conferma la cancellazione.
 * - `deleted-elsewhere`: un altro dispositivo lo ha cancellato in parallelo a una modifica che
 *   ha vinto; scegliere `apply-lost` conferma la cancellazione.
 */
export interface ConflictView {
  id: string
  /** Tabella del record (es. 'visits', 'patients'). */
  tbl: string
  recordId: string
  kind: 'edit' | 'deleted-here' | 'deleted-elsewhere'
  status: 'open' | 'resolved'
  /** Quando è avvenuta la versione persa (o la cancellazione persa). */
  lostAt: string
  /** La versione superata, decifrata (solo per `edit`; per foto/documenti solo i dati: il file c'è se `hasFile`). */
  lost?: Record<string, unknown>
  /** La versione attuale dello stesso record, se esiste (solo conflitti aperti). */
  current?: Record<string, unknown>
  /** Foto/documenti: anche il file della versione persa è conservato e torna con "applica". */
  hasFile?: boolean
  /** Come è stato risolto. */
  resolution?: 'keep-current' | 'apply-lost'
  /**
   * Solo `deleted-elsewhere` su un paziente: chi l'ha cancellato aveva anche modificato la scheda senza
   * mai inviarla. Quella modifica non c'è più (la lapide non porta dati, GDPR): va detto all'utente.
   */
  unsentEdit?: boolean
}
