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
  revokedAt?: ISODateTime
}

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
