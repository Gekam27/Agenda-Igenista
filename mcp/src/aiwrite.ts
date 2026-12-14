/**
 * Cosa può scrivere l'AI nell'agenda: SOLO note suggerite (tabella aiNotes).
 * - una nota di preparazione per un appuntamento di quel giorno (paziente indicato col codice);
 * - un riepilogo della giornata.
 * Limiti: giorni da ieri a +14, testo breve, al massimo 40 note per volta.
 * I codici dei pazienti nel testo diventano nomi qui sul PC, prima di cifrare:
 * l'AI non vede mai i nomi, l'igienista sì.
 */
import type { AiNote, ISODate } from '../../src/data/types'
import { addDays, today } from '../../src/domain/dates'
import type { Dataset } from './backup'
import { noteId } from './cloud'
import { patientCode } from './privacy'

export const MAX_NOTE = 1200
export const MAX_SUMMARY = 2500
export const MAX_NOTES = 40

export interface AiWriteInput {
  date: ISODate
  summary?: string
  notes: { patient: string; text: string }[]
  source?: string
}

export function buildAiNotes(d: Dataset, input: AiWriteInput, now: ISODate = today()): Omit<AiNote, 'createdAt' | 'updatedAt'>[] {
  const { date } = input
  if (date < addDays(now, -1) || date > addDays(now, 14)) {
    throw new Error('Si possono scrivere note solo da ieri fino a due settimane avanti.')
  }
  if (input.notes.length > MAX_NOTES) throw new Error(`Troppe note: al massimo ${MAX_NOTES} per volta.`)
  const byCode = new Map(d.patients.map((p) => [patientCode(p.id), p]))
  const codeRe = /P-[0-9A-Z]{5,9}/g
  const local = (s: string) =>
    s.trim().replace(codeRe, (c) => {
      const p = byCode.get(c)
      return p ? `${p.firstName} ${p.lastName}`.trim() : c
    })
  const source = input.source?.slice(0, 40)
  const out: Omit<AiNote, 'createdAt' | 'updatedAt'>[] = []

  if (input.summary?.trim()) {
    if (input.summary.length > MAX_SUMMARY) throw new Error(`Riepilogo troppo lungo (massimo ${MAX_SUMMARY} caratteri).`)
    out.push({ id: noteId('riepilogo', date), date, kind: 'riepilogo', text: local(input.summary), source })
  }

  const dayAppts = d.appointments.filter((a) => a.date === date && a.status !== 'annullato')
  const seen = new Set<string>()
  for (const n of input.notes) {
    const code = n.patient.trim().toUpperCase()
    const p = byCode.get(code)
    if (!p) throw new Error(`Codice paziente sconosciuto: ${n.patient}. Usa i codici dati da agenda_giorno.`)
    const appt = dayAppts.filter((a) => a.patientId === p.id).sort((a, b) => a.time.localeCompare(b.time))[0]
    if (!appt) throw new Error(`${code} non ha appuntamenti il ${date}: le note di preparazione vanno solo sui pazienti di quel giorno.`)
    if (seen.has(appt.id)) throw new Error(`Due note per ${code}: unisci il testo in una sola nota.`)
    seen.add(appt.id)
    if (!n.text.trim()) continue
    if (n.text.length > MAX_NOTE) throw new Error(`Nota per ${code} troppo lunga (massimo ${MAX_NOTE} caratteri).`)
    out.push({
      id: noteId('preparazione', date, appt.id),
      date,
      kind: 'preparazione',
      patientId: p.id,
      appointmentId: appt.id,
      text: local(n.text),
      source,
    })
  }
  return out
}
