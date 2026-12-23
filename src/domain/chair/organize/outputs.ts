/**
 * In poltrona v2, Fase 3 — output separati per Nordic Clinical (contratto Fase 3 punto 8). Funzioni pure.
 *
 * Tutti gli output per terzi (notaStudio, riepilogoPaziente, campiStrutturati, daMonitorare) vengono SOLO
 * dall'ApprovedNote, che per costruzione non contiene `personali`; in più passano dal filtro clinico qui sotto.
 * `promemoriaPersonali` viene dalla bozza APPROVATA locale ed è solo per l'igienista: mai esportata, stampata,
 * inviata al PC, a MCP o in un link.
 */
import { notesDiverge } from './approve'
import { itemLine } from './fields'
import {
  CLINICAL_SECTIONS,
  SECTION_TITLES,
  type ApprovedNote,
  type ChairDraft,
  type ClinicalSection,
  type NordicOutputs,
  type OutputSection,
  type TextOutput,
} from './types'

/** Testo semplice di un output: "Titolo" e "- voce" per riga. */
export function outputText(sections: readonly OutputSection[]): string {
  const out: string[] = []
  for (const s of sections) {
    if (!s.lines.length) continue
    out.push(s.title)
    for (const l of s.lines) out.push(`- ${l}`)
  }
  return out.join('\n')
}

function textOutput(sections: OutputSection[]): TextOutput {
  const nonEmpty = sections.filter((s) => s.lines.length)
  return { sections: nonEmpty, text: outputText(nonEmpty) }
}

/** Filtro clinico: solo sezioni cliniche note, nell'ordine, nessuna `personali` anche se un dato corrotto la contenesse. */
function clinicalOnly(note: Pick<ApprovedNote, 'sections'>, allow: readonly ClinicalSection[] = CLINICAL_SECTIONS): OutputSection[] {
  const out: OutputSection[] = []
  for (const section of CLINICAL_SECTIONS) {
    if (!allow.includes(section)) continue
    const s = note.sections.find((x) => x.section === section)
    if (s && s.lines.length) out.push({ section, title: SECTION_TITLES[section], lines: [...s.lines] })
  }
  return out
}

/** Testo clinico per la cartella dello studio (tutte le sezioni cliniche approvate, in ordine). */
export function notaStudio(note: Pick<ApprovedNote, 'sections'>): TextOutput {
  return textOutput(clinicalOnly(note))
}

/** Per il paziente: solo indicazioni domiciliari e richiamo, con il testo approvato (nessuna parola aggiunta). */
export function riepilogoPaziente(note: Pick<ApprovedNote, 'sections'>): TextOutput {
  return textOutput(clinicalOnly(note, ['domiciliari', 'richiamo']))
}

/** Elementi da monitorare alla prossima seduta. */
export function daMonitorare(note: Pick<ApprovedNote, 'sections'>): TextOutput {
  return textOutput(clinicalOnly(note, ['monitorare']))
}

/** ⚠️ SOLO per l'igienista: voci `personali` della bozza approvata (mai dalla visita, che non le contiene). */
export function promemoriaPersonali(draft: Pick<ChairDraft, 'items'> | undefined): TextOutput {
  if (!draft) return textOutput([])
  const lines = draft.items.filter((i) => i.section === 'personali' && !i.excluded).map(itemLine).filter(Boolean)
  return textOutput([{ section: 'personali', title: SECTION_TITLES.personali, lines }])
}

/**
 * Tutti gli output di una nota approvata. Testo di riferimento: la nota APPROVATA (mai `Visit.notes`); se
 * `visitNotes` (= Visit.notes) è diverso, `notesDivergent` lo dice e `visitNotes` lo riporta, mai in silenzio. `approvedDraft` = la versione di bozza da cui viene la nota
 * (`note.fromDraftId`), se ancora sul dispositivo: serve solo per i promemoria personali.
 */
export function nordicOutputs(note: ApprovedNote, approvedDraft?: Pick<ChairDraft, 'id' | 'items'>, visitNotes?: string): NordicOutputs {
  const draft = approvedDraft && approvedDraft.id === note.fromDraftId ? approvedDraft : undefined
  const notesDivergent = notesDiverge(note, visitNotes)
  return {
    notesDivergent,
    ...(notesDivergent && visitNotes !== undefined ? { visitNotes } : {}),
    notaStudio: notaStudio(note),
    riepilogoPaziente: riepilogoPaziente(note),
    promemoriaPersonali: promemoriaPersonali(draft),
    campiStrutturati: note.appliedFields.map((f) => ({ field: f.field, value: f.value })),
    daMonitorare: daMonitorare(note),
    fromApprovedVersion: note.version,
    hash: note.hash,
  }
}
