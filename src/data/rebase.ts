/**
 * Salvare un modulo (scheda paziente, visita) rimasto aperto mentre lo stesso record cambiava altrove: un altro
 * dispositivo tramite la sincronizzazione, un'altra scheda del browser, un'altra schermata.
 *
 * Il modulo tiene in memoria il record intero, quindi un `save({...form})` riscrive anche i campi che l'utente non
 * ha toccato e riporta indietro in silenzio la modifica dell'altro (es. un'allergia appena aggiunta).
 * Qui si confrontano tre versioni, campo per campo: `base` (letta all'apertura), `draft` (il modulo) e quella salvata.
 * - campo non toccato nel modulo → resta quello salvato;
 * - campo toccato solo nel modulo → vale il modulo;
 * - campo toccato da entrambi in modo diverso → non si scrive niente e si lancia ChangedElsewhereError: decide l'utente.
 * Il testo di un campo non viene mai fuso.
 *
 * La finestra tra rilettura e scrittura è coperta dal livello dati, che riceve nella bozza l'updatedAt riletto.
 */
import { mergeHistory } from '../domain/approvedNoteMerge'
import type { DataStore, Draft } from './store'
import type { BaseRecord, Patient, Visit } from './types'

/** Lo stesso campo è cambiato qui e altrove. Niente è stato scritto. */
export class ChangedElsewhereError<T = Record<string, unknown>> extends Error {
  /** Campi contesi. */
  readonly fields: string[]
  /** La versione salvata adesso: diventa la base del prossimo tentativo. */
  readonly current: T
  /** La bozza aggiornata: valori del modulo sui campi contesi, tutto il resto già unito. */
  readonly merged: T
  constructor(fields: string[], current: T, merged: T) {
    super('Questa scheda è stata modificata altrove mentre la modificavi: controlla e salva di nuovo.')
    this.name = 'ChangedElsewhereError'
    this.fields = fields
    this.current = current
    this.merged = merged
  }
}

/** Il record è stato cancellato mentre il modulo era aperto. Niente è stato scritto. */
export class GoneElsewhereError extends Error {
  /** Che cosa non c'è più. */
  readonly what: 'patient' | 'visit'
  constructor(what: 'patient' | 'visit', message: string) {
    super(message)
    this.name = 'GoneElsewhereError'
    this.what = what
  }
}

const META = ['id', 'createdAt', 'updatedAt']

/** Uguaglianza per valori JSON; assente, undefined e chiavi in ordine diverso non contano. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a == null || b == null) return a == null && b == null
  if (typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]))
}

/**
 * Unione a tre vie. `groups`: campi che hanno senso solo insieme (il primo è quello che si mostra all'utente):
 * se uno del gruppo è cambiato, il gruppo si prende tutto dalla stessa versione.
 */
export function rebase<T extends BaseRecord>(
  base: T,
  draft: T,
  current: T,
  groups: readonly (readonly string[])[] = [],
): { merged: T; fields: string[] } {
  const b = base as unknown as Record<string, unknown>
  const d = draft as unknown as Record<string, unknown>
  const c = current as unknown as Record<string, unknown>
  const grouped = new Set(groups.flat())
  const keys = [...new Set([...Object.keys(b), ...Object.keys(d), ...Object.keys(c)])]
  const units = [...groups, ...keys.filter((k) => !META.includes(k) && !grouped.has(k)).map((k) => [k])]
  const merged: Record<string, unknown> = { ...c }
  const fields: string[] = []
  for (const unit of units) {
    const differ = (x: Record<string, unknown>, y: Record<string, unknown>) => unit.some((k) => !same(x[k], y[k]))
    if (!differ(d, b)) continue
    for (const k of unit) merged[k] = d[k]
    if (differ(c, b) && differ(c, d)) fields.push(unit[0])
  }
  return { merged: merged as unknown as T, fields }
}

/**
 * La bozza ripulita (spazi tolti, maiuscole), ma con i campi non toccati identici alla versione di partenza:
 * togliere uno spazio finale non è una modifica dell'utente e non deve sembrare un conflitto.
 */
export function onlyEdits<T extends object>(form: T, tidy: T, base: Partial<T>): T {
  const out = { ...tidy }
  for (const k of Object.keys(base) as (keyof T)[]) if (same(form[k], base[k])) out[k] = base[k] as T[keyof T]
  return out
}

/** Salva la scheda di un paziente già esistente, partita dalla versione `base`. */
export async function savePatientEdit(store: Pick<DataStore, 'patients'>, draft: Patient, base: Patient): Promise<Patient> {
  const current = await store.patients.get(base.id)
  if (!current) throw new GoneElsewhereError('patient', 'Questo paziente è stato cancellato mentre lo modificavi: niente è stato salvato.')
  const { merged, fields } = rebase(base, draft, current)
  if (fields.length) throw new ChangedElsewhereError(fields, current, merged)
  return store.patients.save(merged)
}

/** Note, cronologia dei riordini e nota approvata descrivono lo stesso testo: mai mescolate tra versioni diverse. */
export const VISIT_GROUPS = [['notes', 'notesHistory', 'approvedNote']] as const

/**
 * Salva una visita. `base` senza id = visita nuova, con i valori proposti all'apertura: se nel frattempo lo stesso
 * appuntamento ha già una visita (in poltrona, un'altra scheda), si aggiorna quella e non se ne crea una seconda.
 */
export async function saveVisitEdit(
  store: Pick<DataStore, 'patients' | 'visits'>,
  draft: Draft<Visit>,
  base?: Partial<Visit>,
): Promise<Visit> {
  if (!(await store.patients.get(draft.patientId)))
    throw new GoneElsewhereError('patient', 'Questo paziente è stato cancellato: la visita non si può salvare.')
  const found = base?.id
    ? await store.visits.get(base.id)
    : draft.appointmentId
      ? await store.visits.byAppointment(draft.appointmentId)
      : undefined
  // L'appuntamento può essere passato a un omonimo mentre si scriveva: mai dentro la visita dell'altro.
  const current = found?.patientId === draft.patientId ? found : undefined
  if (!base?.id && (!base || !current)) return store.visits.save(draft)
  if (!current) throw new GoneElsewhereError('visit', 'Questa visita è stata eliminata mentre la modificavi. Salva di nuovo solo se vuoi ricrearla.')
  const { merged, fields } = rebase(base as Visit, draft as Visit, current, VISIT_GROUPS)
  if (fields.length) {
    // La nota approvata salvata resta la nota approvata: del modulo si tengono il testo e gli originali dei riordini.
    const history = mergeHistory(current.notesHistory, draft.notesHistory)
    const kept = fields.includes('notes') ? { ...merged, notesHistory: history.length ? history : undefined, approvedNote: current.approvedNote } : merged
    throw new ChangedElsewhereError(fields, current, kept)
  }
  return store.visits.save(merged)
}
