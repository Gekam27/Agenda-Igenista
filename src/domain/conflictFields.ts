/** Versioni da rivedere: che cosa cambia tra la versione scartata e quella attuale, in parole leggibili. */
import type { AppointmentStatus, ConflictView } from '../data/types'
import { displayTime, formatDate } from './dates'

export interface FieldDiff {
  key: string
  label: string
  lost: string
  current: string
}

const TABLE: Record<string, string> = {
  patients: 'Scheda paziente',
  visits: 'Visita',
  appointments: 'Appuntamento',
  photos: 'Foto',
  docs: 'Documento',
  studios: 'Studio',
  treatmentTypes: 'Tipo di seduta',
  consents: 'Consenso',
  shares: 'Condivisione',
  aiNotes: 'Nota della tua AI',
  payments: 'Pagamento',
  ecm: 'Corso ECM',
  deadlines: 'Scadenza',
}
export const tableLabel = (tbl: string) => TABLE[tbl] ?? 'Elemento'

const LABEL: Record<string, string> = {
  firstName: 'Nome', lastName: 'Cognome', birthDate: 'Data di nascita', taxCode: 'Codice fiscale', phone: 'Telefono', email: 'Email',
  studioIds: 'Studi', allergies: 'Allergie', medicalNotes: 'Note mediche', dentist: 'Dentista', orthodontist: 'Ortodontista',
  archived: 'Archiviato', recallMonths: 'Mesi del richiamo', recallContact: 'Contatto per il richiamo', profilePhotoId: 'Foto profilo',
  date: 'Data', time: 'Ora', durationMin: 'Durata (minuti)', studioId: 'Studio', patientId: 'Paziente', treatmentTypeId: 'Tipo di seduta',
  status: 'Stato', notes: 'Note', plaqueIndex: 'Indice di placca', bleedingIndex: 'Indice di sanguinamento', probing: 'Sondaggio',
  perio: 'Cartella parodontale', nextTime: 'Per la prossima volta', nextRecall: 'Prossimo richiamo', approvedNote: 'Nota approvata',
  notesHistory: 'Versioni precedenti delle note', caption: 'Didascalia', kind: 'Tipo', title: 'Titolo', category: 'Categoria', expires: 'Scadenza',
  fileName: 'File', name: 'Nome', address: 'Indirizzo', color: 'Colore', weekdays: 'Giorni', startTime: 'Inizio', endTime: 'Fine',
  secretaryContact: 'Segreteria', pay: 'Compenso', prepare: 'Da preparare', amount: 'Importo', month: 'Mese', method: 'Metodo',
  reference: 'Riferimento', provider: 'Ente', credits: 'Crediti', due: 'Scade il', repeat: 'Si ripete', done: 'Fatta', text: 'Testo',
}
const STATUS: Record<AppointmentStatus, string> = { previsto: 'Previsto', fatto: 'Fatto', annullato: 'Annullato', non_presentato: 'Non presentato' }
/** Cambiano da soli o sono identificativi interni: non aiutano a scegliere. */
const HIDDEN = new Set(['id', 'createdAt', 'updatedAt', 'appointmentId', 'visitId', 'mime', 'size', 'notesHistory'])

export interface Names {
  studio(id: string): string | undefined
  treatment(id: string): string | undefined
  patient(id: string): string | undefined
}

/** Le chiavi in ordine: due oggetti uguali scritti in ordine diverso non sono una differenza. */
function canonical(v: unknown): string {
  return JSON.stringify(v ?? null, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x,
  )
}

function show(key: string, v: unknown, names: Names): string {
  if (v === undefined || v === null || v === '') return '(vuoto)'
  if (typeof v === 'boolean') return v ? 'Sì' : 'No'
  if (key === 'studioId') return names.studio(v as string) ?? 'Studio non trovato'
  if (key === 'treatmentTypeId') return names.treatment(v as string) ?? 'Tipo non trovato'
  if (key === 'patientId') return names.patient(v as string) ?? 'Paziente non trovato'
  if (key === 'studioIds') return (v as string[]).map((id) => names.studio(id) ?? 'Studio non trovato').join(', ') || '(vuoto)'
  if (key === 'status') return STATUS[v as AppointmentStatus] ?? String(v)
  if (key === 'time') return displayTime(v as string)
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return formatDate(v)
  if (key === 'approvedNote') return (v as { text?: string }).text ?? 'Presente'
  if (key === 'perio') return `${Object.keys((v as { teeth?: object }).teeth ?? {}).length} denti registrati`
  if (typeof v === 'object') return 'Valori diversi'
  return String(v)
}

/** Solo i campi diversi. Senza versione attuale (cancellata): tutti i campi della versione scartata. */
export function conflictDiff(lost: Record<string, unknown>, current: Record<string, unknown> | undefined, names: Names): FieldDiff[] {
  return [...new Set([...Object.keys(lost), ...Object.keys(current ?? {})])]
    .filter((k) => !HIDDEN.has(k) && canonical(lost[k]) !== canonical(current?.[k]))
    .map((key) => ({ key, label: LABEL[key] ?? key, lost: show(key, lost[key], names), current: current ? show(key, current[key], names) : '(cancellato)' }))
}

export interface ConflictText {
  what: string
  keep: string
  apply: string
  /** Domanda prima di "apply", che sostituisce o cancella. */
  confirm: string
}

export function conflictText(c: Pick<ConflictView, 'kind' | 'tbl' | 'unsentEdit'>, exists: boolean): ConflictText {
  if (c.kind === 'edit')
    return {
      what: exists
        ? 'È stato modificato in due posti quasi insieme. Ora vale la versione attuale, l’altra è qui sotto.'
        : 'È stato cancellato mentre altrove veniva modificato. La versione modificata è qui sotto.',
      keep: exists ? 'Tieni la versione attuale' : 'Lascia cancellato',
      apply: exists ? 'Usa l’altra versione' : 'Ripristina questa versione',
      confirm: exists ? 'L’altra versione sostituirà per intero quella attuale, su tutti i dispositivi. Continuare?' : 'Questa versione tornerà su tutti i dispositivi. Continuare?',
    }
  if (c.tbl === 'patients')
    return {
      what:
        'Questo paziente è stato cancellato su un dispositivo, ma su un altro c’erano dati nuovi: per questo è ancora qui, solo con i dati nuovi.' +
        (c.unsentEdit ? ' Chi l’ha cancellato aveva anche modificato la scheda poco prima: quella modifica non c’è più, controlla i dati.' : ''),
      keep: 'Tieni il paziente',
      apply: 'Conferma la cancellazione',
      confirm: 'Il paziente e tutti i suoi dati, compresi quelli nuovi, saranno cancellati per sempre su tutti i dispositivi. Continuare?',
    }
  return {
    what: 'È stato cancellato in un posto e modificato in un altro. Ora vale la versione modificata.',
    keep: 'Tieni la versione attuale',
    apply: 'Conferma la cancellazione',
    confirm: 'L’elemento sarà cancellato su tutti i dispositivi. Continuare?',
  }
}
