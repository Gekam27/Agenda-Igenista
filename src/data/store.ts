import type {
  Appointment,
  AppointmentStatus,
  BackupFile,
  Consent,
  AiNote,
  ShareRecord,
  ISODate,
  Patient,
  Photo,
  PhotoInput,
  Settings,
  Studio,
  TreatmentType,
  Visit,
  Payment,
  EcmCourse,
  Deadline,
  WorkDoc,
  WorkDocInput,
  WorkedSession,
  ConflictView,
} from './types'
import type { ChairLocalStore } from './chairLocal'

/** Dati per creare o aggiornare un record: id/createdAt/updatedAt li gestisce lo store. */
export type Draft<T extends { id: string }> = Omit<T, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string
  /**
   * updatedAt del record da cui è partito il modulo (basta `{ ...record }`). Se intanto il record è
   * cambiato altrove, la versione sovrascritta si conserva come conflitto invece di sparire.
   */
  updatedAt?: string
}

/**
 * Contratto del livello dati. L'interfaccia utente parla SOLO con questo.
 *
 * Oggi l'implementazione è locale (IndexedDB, vedi dexieStore.ts). Una futura
 * implementazione cloud (es. Supabase in UE) o cifrata deve solo rispettare
 * questa interfaccia: nessuna schermata va riscritta.
 */
/** Istantanea locale prima di un ripristino (P4). */
export interface SnapshotInfo {
  id: string
  at: string
  /** import = backup ripristinato; cloud = riscaricato dal cloud; adopt = collegata un'altra agenda; undo = prima di un annullamento. */
  reason: 'import' | 'cloud' | 'adopt' | 'undo'
  rows: number
  /** Quando si cancellerà da sola. */
  expiresAt: string
}

/** Un appuntamento senza le note. */
export type AppointmentSlot = Omit<Appointment, 'notes'>
/** Una visita senza contenuto clinico. */
export type VisitDates = Pick<Visit, 'id' | 'createdAt' | 'updatedAt' | 'patientId' | 'appointmentId' | 'date' | 'studioId' | 'treatmentTypeId'>

export interface DataStore {
  studios: {
    list(opts?: { includeArchived?: boolean }): Promise<Studio[]>
    get(id: string): Promise<Studio | undefined>
    save(draft: Draft<Studio>): Promise<Studio>
  }
  treatmentTypes: {
    list(opts?: { includeArchived?: boolean }): Promise<TreatmentType[]>
    get(id: string): Promise<TreatmentType | undefined>
    save(draft: Draft<TreatmentType>): Promise<TreatmentType>
  }
  patients: {
    list(opts?: { studioId?: string; includeArchived?: boolean }): Promise<Patient[]>
    get(id: string): Promise<Patient | undefined>
    getMany(ids: string[]): Promise<Patient[]>
    search(query: string, opts?: { studioId?: string; limit?: number }): Promise<Patient[]>
    save(draft: Draft<Patient>): Promise<Patient>
    /**
     * Cancella per sempre il paziente e tutto ciò che lo riguarda
     * (appuntamenti, visite, foto, consensi, registro delle condivisioni). Delle sedute fatte o
     * non presentate resta solo la riga contabile anonima (WorkedSession): i compensi non cambiano.
     * Con `known` (versioni della scheda viste e scartate, vedi conflicts.resolve) toglie ciò che resta di un
     * paziente la cui scheda è già stata cancellata: se intanto la scheda è tornata non fa niente e dà errore.
     */
    remove(id: string, known?: string[]): Promise<void>
  }
  appointments: {
    get(id: string): Promise<Appointment | undefined>
    /** Appuntamenti tra due date incluse, ordinati per data e ora. */
    range(from: ISODate, to: ISODate, opts?: { studioId?: string }): Promise<Appointment[]>
    byPatient(patientId: string): Promise<Appointment[]>
    /** Come range, senza le note: solo i dati in chiaro, quindi veloce anche su tutto lo storico. */
    slots(from: ISODate, to: ISODate): Promise<AppointmentSlot[]>
    /**
     * Sedute per i compensi, date incluse: gli appuntamenti più le righe contabili dei pazienti eliminati,
     * ognuna una volta sola.
     */
    worked(from: ISODate, to: ISODate): Promise<WorkedSession[]>
    save(draft: Draft<Appointment>): Promise<Appointment>
    setStatus(id: string, status: AppointmentStatus): Promise<void>
    remove(id: string): Promise<void>
  }
  visits: {
    get(id: string): Promise<Visit | undefined>
    /** Visite di un paziente, dalla più recente. */
    byPatient(patientId: string): Promise<Visit[]>
    /** Ultima visita di un paziente prima di una data (esclusa). */
    lastBefore(patientId: string, date: ISODate): Promise<Visit | undefined>
    /** La visita dell'appuntamento, solo se è del paziente attuale dell'appuntamento. */
    byAppointment(appointmentId: string): Promise<Visit | undefined>
    /** Date e collegamenti delle visite fino a `to`, senza contenuto clinico: veloce anche su tutto lo storico. */
    dates(to: ISODate): Promise<VisitDates[]>
    getMany(ids: string[]): Promise<Visit[]>
    range(from: ISODate, to: ISODate): Promise<Visit[]>
    save(draft: Draft<Visit>): Promise<Visit>
    remove(id: string): Promise<void>
  }
  photos: {
    get(id: string): Promise<Photo | undefined>
    /** Foto di un paziente, dalla più recente (solo metadati). */
    byPatient(patientId: string): Promise<Photo[]>
    /** Immagine a piena risoluzione. */
    image(id: string): Promise<Blob | undefined>
    thumb(id: string): Promise<Blob | undefined>
    add(input: PhotoInput): Promise<Photo>
    update(photo: Photo): Promise<Photo>
    remove(id: string): Promise<void>
  }
  shares: {
    /** Registro delle condivisioni, dalla più recente. */
    list(): Promise<ShareRecord[]>
    byPatient(patientId: string): Promise<ShareRecord[]>
    add(draft: Draft<ShareRecord>): Promise<ShareRecord>
  }
  consents: {
    list(): Promise<Consent[]>
    /** Consensi di un paziente, dal più recente. */
    byPatient(patientId: string): Promise<Consent[]>
    save(draft: Draft<Consent>): Promise<Consent>
  }
  aiNotes: {
    /** Note dell'AI di un giorno (anche quelle scartate: filtra con `dismissed`). */
    byDate(date: ISODate): Promise<AiNote[]>
    save(draft: Draft<AiNote>): Promise<AiNote>
  }
  /** Pagamenti ricevuti dagli studi. */
  payments: {
    /** Dal più recente; con from/to filtra per data di arrivo (incluse). */
    list(opts?: { from?: ISODate; to?: ISODate; studioId?: string }): Promise<Payment[]>
    save(draft: Draft<Payment>): Promise<Payment>
    remove(id: string): Promise<void>
  }
  /** Corsi ECM. */
  ecm: {
    /** Dal più recente. */
    list(): Promise<EcmCourse[]>
    save(draft: Draft<EcmCourse>): Promise<EcmCourse>
    remove(id: string): Promise<void>
  }
  /** Scadenze professionali. */
  deadlines: {
    /** Dalla più vicina. */
    list(): Promise<Deadline[]>
    save(draft: Draft<Deadline>): Promise<Deadline>
    remove(id: string): Promise<void>
  }
  /** Documenti personali (file cifrati). */
  docs: {
    /** Dal più recente (solo metadati). */
    list(): Promise<WorkDoc[]>
    get(id: string): Promise<WorkDoc | undefined>
    file(id: string): Promise<Blob | undefined>
    thumb(id: string): Promise<Blob | undefined>
    save(input: WorkDocInput): Promise<WorkDoc>
    remove(id: string): Promise<void>
  }
  /**
   * Versioni parallele conservate dalla sincronizzazione (nessuna modifica persa in
   * silenzio). Da mostrare all'utente finché ce ne sono di aperte.
   */
  conflicts: {
    /** Conflitti aperti (con includeResolved anche quelli già risolti), dal più recente. */
    list(opts?: { includeResolved?: boolean }): Promise<ConflictView[]>
    /** Quanti conflitti aperti ci sono. */
    count(): Promise<number>
    /**
     * - 'keep-current': si tiene la versione attuale, il conflitto si chiude;
     * - 'apply-lost': per `edit` la versione persa diventa la nuova versione attuale;
     *   per `deleted-here`/`deleted-elsewhere` si conferma la cancellazione.
     * `seen`: l'updatedAt della versione attuale mostrata a chi sceglie (null = non c'era). Se intanto è
     * cambiata non si fa niente e si dà un errore: la scelta riguardava un'altra versione.
     */
    resolve(id: string, choice: 'keep-current' | 'apply-lost', seen?: string | null): Promise<void>
  }
  settings: {
    get(): Promise<Settings>
    save(settings: Settings): Promise<void>
  }
  backup: {
    /** Backup completo, cifrato, come oggetto. Per salvarlo su file usa exportFile (molta meno memoria). */
    exportAll(): Promise<BackupFile>
    /** Il file .agenda pronto da consegnare: stesso formato di exportAll, scritto a pezzi. */
    exportFile(): Promise<{ blob: Blob; exportedAt: string }>
    /** Il file è stato consegnato (condiviso o scaricato): solo da qui conta come ultimo backup. */
    markExported(exportedAt: string): Promise<void>
    /**
     * Sostituisce TUTTI i dati (e la cassaforte) con quelli del backup.
     * Serve la frase segreta o la chiave di recupero valida quando è stato fatto.
     */
    importAll(
      /** Il file scelto dall'utente (consigliato: si legge a pezzi) o un backup già aperto. */
      file: BackupFile | Blob,
      secret: { passphrase: string } | { recoveryKey: string; newPassphrase: string },
      opts?: { withoutSnapshot?: boolean },
    ): Promise<void>
    /**
     * Cancella tutto. Con `snapshot` (operazioni automatiche, es. collegare un'altra agenda)
     * prima conserva un'istantanea; senza (l'utente chiede di cancellare tutto) cancella
     * anche le istantanee.
     */
    wipe(opts?: { snapshot?: 'adopt'; keepSnapshots?: boolean }): Promise<void>
    /** Istantanee locali fatte prima dei ripristini, dalla più recente (scadute tolte). */
    snapshots(): Promise<SnapshotInfo[]>
    /**
     * Annulla un ripristino: rimette lo stato dell'istantanea (dopo averne fatta una dello
     * stato attuale, così anche l'annullamento si può annullare). La cassaforte si blocca:
     * serve la frase segreta di allora. Se il ripristino era già arrivato nel cloud, la
     * sincronizzazione resta ferma finché si sceglie di nuovo (vedi P4).
     */
    undoRestore(id: string): Promise<void>
    isEmpty(): Promise<boolean>
  }
  /**
   * In poltrona v2, Fase 2: archivio locale e cifrato delle sedute e delle bozze, con la loro copia per backup e sync.
   * La UI non lo usa direttamente: passa da `createChairPersistence(store)` (src/domain/chair/persistence.ts).
   */
  chairLocal: ChairLocalStore
  /** Notifica ogni modifica ai dati; ritorna la funzione per smettere di ascoltare. */
  subscribe(listener: () => void): () => void
}
