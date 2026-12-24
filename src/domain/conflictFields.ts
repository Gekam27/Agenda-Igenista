/** Versioni da rivedere: che cosa cambia tra la versione scartata e quella attuale, in parole leggibili. */
import type { AppointmentStatus, ConflictView, PerioChart } from '../data/types'
import { displayTime, formatDate, formatMonth, weekdayShort } from './dates'
import { CHART_ORDER, getTooth, innerName, SITE_LABELS } from './perio'

type Rec = Record<string, unknown>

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
  status: 'Stato', notes: 'Note', plaqueIndex: 'Indice di placca (%)', bleedingIndex: 'Indice di sanguinamento (%)', probing: 'Sondaggio',
  perio: 'Cartella parodontale', nextTime: 'Per la prossima volta', nextRecall: 'Prossimo richiamo', approvedNote: 'Nota approvata',
  caption: 'Didascalia', kind: 'Tipo', title: 'Titolo', category: 'Categoria', expires: 'Scadenza',
  fileName: 'File', name: 'Nome', address: 'Indirizzo', color: 'Colore', weekdays: 'Giorni', startTime: 'Inizio', endTime: 'Fine',
  secretaryContact: 'Segreteria', pay: 'Compenso', prepare: 'Da preparare', amount: 'Importo', month: 'Mese', method: 'Metodo',
  reference: 'Riferimento', provider: 'Ente', credits: 'Crediti', due: 'Scade il', repeat: 'Si ripete', done: 'Fatta', lastDoneAt: 'Fatta l’ultima volta', text: 'Testo',
  // Consensi e condivisioni
  choices: 'Scelte', revokedAt: 'Revocato il', signature: 'Firma', signerName: 'Firmato da', signerRole: 'Ruolo di chi firma', controller: 'Titolare dei dati',
  textVersion: 'Versione dell’informativa', recipient: 'Destinatario', recipientRole: 'Ruolo del destinatario', purpose: 'Scopo', fields: 'Parti condivise',
  photoIds: 'Foto incluse', visitCount: 'Visite incluse', linkId: 'Link', linkExpiresAt: 'Link valido fino al', linkRevokedAt: 'Link revocato il',
  linkMaxOpens: 'Aperture massime del link', linkPin: 'PIN del link', source: 'Scritta da', dismissed: 'Scartata', docId: 'Attestato',
  revokes: 'Revoca di', consentElsewhere: 'Consenso raccolto in altro modo', delivery: 'Invio',
  // Dentro gli oggetti
  previous: 'Condizioni di prima', until: 'Fino a', shiftMin: 'Minuti del turno',
  model: 'Modello', byTreatment: 'Per tipo di seduta', payNoShow: 'Paga anche i non presentati', paymentDays: 'Giorni per il pagamento', trackFrom: 'Conteggio da',
  cura: 'Cura', foto: 'Foto', condivisione: 'Condivisione', promemoria: 'Promemoria', at: 'Segnato il',
}
const STATUS: Record<AppointmentStatus, string> = { previsto: 'Previsto', fatto: 'Fatto', annullato: 'Annullato', non_presentato: 'Non presentato' }
/** Cambiano da soli: non sono una differenza per chi sceglie. */
const TECHNICAL = new Set(['id', 'createdAt', 'updatedAt', 'verAt', 'ver', 'anc'])
/** Cambiano davvero, ma il valore non è leggibile: si dice solo che sono diversi. */
const UNSHOWN: Record<string, string> = {
  appointmentId: 'collegamento all’appuntamento', visitId: 'collegamento alla visita', mime: 'formato del file', size: 'dimensione del file',
  follows: 'firme e revoche precedenti', consentsSeen: 'firme e revoche note all’invio',
  notesHistory: 'versioni precedenti delle note',
}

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

export const formatStamp = (iso: string) =>
  new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Un dente in una riga: "16: vestibolare D 3, C 8 sanguina, M 2; palatale …; mobilità 1". */
function toothText(chart: PerioChart | undefined, n: string): string {
  if (!chart?.teeth?.[n]) return `${n}: non registrato`
  const t = getTooth(chart, n)
  if (t.missing) return `${n}: mancante`
  const side = (from: number) =>
    [0, 1, 2]
      .map((i) => from + i)
      .filter((i) => t.pd[i] != null || t.bop[i])
      .map((i) => `${SITE_LABELS[i]} ${t.pd[i] ?? '–'}${t.bop[i] ? ' sanguina' : ''}`)
      .join(', ')
  const parts = [side(0) && `vestibolare ${side(0)}`, side(3) && `${innerName(n)} ${side(3)}`, t.mobility != null && `mobilità ${t.mobility}`].filter(Boolean)
  return `${n}: ${parts.join('; ') || 'nessun valore'}`
}

/** Solo i denti che cambiano rispetto all'altra versione (tutti, se l'altra non ha la cartella). */
function perioText(chart: PerioChart | undefined, other: PerioChart | undefined): string {
  if (!chart) return '(vuoto)'
  const all = new Set([...Object.keys(chart.teeth ?? {}), ...Object.keys(other?.teeth ?? {})])
  const lines = [...CHART_ORDER.filter((n) => all.has(n)), ...[...all].filter((n) => !CHART_ORDER.includes(n))]
    .filter((n) => canonical(chart.teeth?.[n]) !== canonical(other?.teeth?.[n]))
    .map((n) => toothText(chart, n))
  return lines.join('\n') || '(vuoto)'
}

function show(key: string, v: unknown, names: Names, other?: unknown): string {
  if (v === undefined || v === null || v === '') return '(vuoto)'
  if (typeof v === 'boolean') return v ? 'Sì' : 'No'
  if (key === 'studioId') return names.studio(v as string) ?? 'Studio non trovato'
  if (key === 'treatmentTypeId') return names.treatment(v as string) ?? 'Tipo non trovato'
  if (key === 'patientId') return names.patient(v as string) ?? 'Paziente non trovato'
  if (key === 'studioIds') return (v as string[]).map((id) => names.studio(id) ?? 'Studio non trovato').join(', ') || '(vuoto)'
  if (key === 'weekdays') return (v as number[]).map(weekdayShort).join(', ') || '(vuoto)'
  if (key === 'photoIds') return `${(v as unknown[]).length}`
  if (key === 'signature' || key === 'profilePhotoId' || key === 'docId' || key === 'linkId') return 'Presente'
  if (key === 'status') return STATUS[v as AppointmentStatus] ?? String(v)
  if (key === 'time' || key === 'startTime' || key === 'endTime') return displayTime(v as string)
  if (key === 'delivery') return v === 'annullato' ? 'Annullato' : 'Non confermato'
  if (key === 'revokes') return v === 'tutto' ? 'Tutto' : (v as string[]).map((x) => LABEL[x] ?? x).join(', ')
  if (key === 'perio') return perioText(v as PerioChart, other as PerioChart | undefined)
  if (key === 'approvedNote') {
    const n = v as { text?: string; version?: number; approvedAt?: string }
    return [n.text, n.approvedAt && `Versione ${n.version ?? 1}, approvata il ${formatStamp(n.approvedAt)}`].filter(Boolean).join('\n\n') || 'Presente'
  }
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return formatDate(v)
    if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v)) return formatStamp(v)
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return formatMonth(v)
    return v
  }
  if (Array.isArray(v)) return v.map((x) => show('', x, names)).join(', ') || '(vuoto)'
  if (typeof v === 'object')
    return (
      Object.entries(v)
        .map(([k, x]) => {
          const text = show(k, x, names)
          const label = key === 'byTreatment' ? (names.treatment(k) ?? 'Tipo non trovato') : (LABEL[k] ?? k)
          return `${label}: ${x && typeof x === 'object' && !Array.isArray(x) ? text.replace(/\n/g, '; ') : text}`
        })
        .join('\n') || '(vuoto)'
    )
  return String(v)
}

const changedKeys = (lost: Rec, current: Rec | undefined) =>
  [...new Set([...Object.keys(lost), ...Object.keys(current ?? {})])].filter((k) => !TECHNICAL.has(k) && canonical(lost[k]) !== canonical(current?.[k]))

/** Solo i campi diversi. Senza versione attuale (cancellata): tutti i campi della versione scartata. */
export function conflictDiff(lost: Rec, current: Rec | undefined, names: Names): FieldDiff[] {
  return changedKeys(lost, current)
    .filter((k) => !(k in UNSHOWN))
    .map((key) => {
      const a = show(key, lost[key], names, current?.[key])
      const b = current ? show(key, current[key], names, lost[key]) : '(cancellato)'
      // Diversi ma scritti uguali (per esempio due firme): va detto, non nascosto.
      return { key, label: LABEL[key] ?? key, lost: a === b ? `${a} (diverso dall’attuale)` : a, current: b }
    })
}

/** Le differenze vere che la pagina non può mostrare, per nome. */
export const hiddenDiff = (lost: Rec, current: Rec | undefined): string[] =>
  current ? changedKeys(lost, current).filter((k) => k in UNSHOWN).map((k) => UNSHOWN[k]) : []

/** Il contenuto di un record da solo, per chi deve decidere se cancellarlo. */
export function recordFields(rec: Rec, names: Names): { key: string; label: string; text: string }[] {
  return Object.keys(rec)
    .filter((k) => !TECHNICAL.has(k) && !(k in UNSHOWN) && rec[k] !== undefined && rec[k] !== null && rec[k] !== '')
    .map((key) => ({ key, label: LABEL[key] ?? key, text: show(key, rec[key], names) }))
}

/** Quello che distingue un record da un altro uguale nel titolo: giorno, ora, data di nascita del paziente. */
export function identityLine(rec: Rec | undefined, birthDate: string | undefined): string {
  const str = (k: string) => (typeof rec?.[k] === 'string' ? (rec[k] as string) : undefined)
  const date = str('date') ?? str('due')
  return [date && `${formatDate(date)}${str('time') ? `, ore ${displayTime(str('time'))}` : ''}`, birthDate && `data di nascita ${formatDate(birthDate)}`].filter(Boolean).join(' · ')
}

export interface ConflictText {
  what: string
  keep: string
  /** Domanda prima di "keep", quando tenere così elimina l'unica copia rimasta. */
  confirmKeep?: string
  /** Assente: non c'è un'altra scelta (l'elemento non esiste già più). */
  apply?: string
  /** Domanda prima di "apply", che sostituisce o cancella. */
  confirm: string
}

export function conflictText(c: Pick<ConflictView, 'kind' | 'tbl' | 'unsentEdit'>, exists: boolean): ConflictText {
  if (c.kind === 'edit')
    return exists
      ? {
          what: 'È stato modificato in due posti quasi insieme. Ora vale la versione attuale, l’altra è qui sotto.',
          keep: 'Tieni la versione attuale',
          apply: 'Usa l’altra versione',
          confirm: 'L’altra versione sostituirà per intero quella attuale, su tutti i dispositivi. Continuare?',
        }
      : {
          what: 'È stato cancellato mentre altrove veniva modificato. La versione modificata è qui sotto ed è l’unica rimasta.',
          keep: 'Lascia cancellato',
          confirmKeep:
            c.tbl === 'patients'
              ? 'La scheda e tutto ciò che resta di questo paziente, compresi appuntamenti e visite, saranno cancellati per sempre su tutti i dispositivi. Continuare?'
              : 'La versione qui sotto è l’unica rimasta: sarà cancellata per sempre su tutti i dispositivi. Continuare?',
          apply: 'Ripristina questa versione',
          confirm: 'Questa versione tornerà su tutti i dispositivi. Continuare?',
        }
  if (!exists) return { what: 'Nel frattempo è stato cancellato: non c’è più niente da scegliere.', keep: 'Togli dall’elenco', confirm: '' }
  if (c.tbl === 'patients')
    return {
      what:
        'Questo paziente è stato cancellato su un dispositivo, ma su un altro c’erano dati nuovi: per questo è ancora qui, solo con i dati nuovi.' +
        (c.unsentEdit ? ' Chi l’ha cancellato aveva anche modificato la scheda poco prima: quella modifica non c’è più, controlla i dati.' : ''),
      keep: 'Tieni il paziente',
      apply: 'Conferma la cancellazione',
      confirm: 'Il paziente e tutti i suoi dati, compresi quelli nuovi, saranno cancellati per sempre su tutti i dispositivi. Continuare?',
    }
  if (c.tbl === 'visits')
    return {
      what: 'Questa visita è stata cancellata su un dispositivo, ma su un altro era stata modificata o aveva appunti di In poltrona non ancora arrivati: per questo è ancora qui.',
      keep: 'Tieni la visita',
      apply: 'Conferma la cancellazione',
      confirm: 'La visita e i suoi appunti di In poltrona saranno cancellati su tutti i dispositivi. Continuare?',
    }
  return {
    what: 'È stato cancellato in un posto e modificato in un altro. Ora vale la versione modificata.',
    keep: 'Tieni la versione attuale',
    apply: 'Conferma la cancellazione',
    confirm: 'L’elemento sarà cancellato su tutti i dispositivi. Continuare?',
  }
}
