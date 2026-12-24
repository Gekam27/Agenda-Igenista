import type { Visit } from '../../data/types'
import { formatMonth } from '../../domain/dates'
import { markRelations, organizeItems } from '../../domain/chair/organize/engine'
import { pendingReview, segmentsForOrganize } from '../../domain/chair/organize/draft'
import { draftFieldProposals, itemLine } from '../../domain/chair/organize/fields'
import { SECTION_TITLES as DRAFT_TITLES, type ChairDraft, type DraftItem, type FieldProposal, type ProposableField } from '../../domain/chair/organize/types'
import { activeSegments, findSegment, isClinical, type ChairSession } from '../../domain/chair/session'
import { parseNotes, SECTION_TITLES as TIDY_TITLES } from '../../domain/tidyNotes'

/**
 * Letture pure della bozza per la schermata. Classificazione, segnalazioni, proposte e requisiti
 * dell'approvazione restano dei motori: qui si decide solo che cosa mostrare e in che ordine.
 */

const sentence = (t: string) => t.charAt(0).toLocaleUpperCase('it') + t.slice(1) + (/[.!?…]$/.test(t) ? '' : '.')

/** Motivi, in parole, per cui una voce va guardata. Vuoto = nessuna segnalazione. */
export function itemIssues(item: DraftItem): string[] {
  const out = new Set<string>()
  for (const f of item.flags) {
    if (f.kind === 'contraddizione' || f.kind === 'ambiguo') out.add(sentence(f.reason))
    else if (f.kind === 'correzione') out.add(`Correzione a voce («${f.token}»). Scrivi solo il valore giusto.`)
    else if (f.kind === 'incertezza') out.add(`Incertezza nel testo («${f.token}»).`)
    else if (f.kind === 'fonte-cambiata') out.add('Originale modificato nel diario. Confronta la bozza.')
  }
  if (item.section === 'da_classificare') out.add('Sezione da scegliere.')
  return [...out]
}

export const isNegative = (item: Pick<DraftItem, 'flags'>) => item.flags.some((f) => f.kind === 'negazione')

const interrupted = (item: DraftItem, session: ChairSession | undefined) =>
  !!session && item.sources.some((s) => findSegment(session, s.segmentId)?.incomplete)

/**
 * Voci cliniche da verificare prima di approvare: quelle che il motore pretende (`pendingReview`) più, per scelta
 * dell'interfaccia, le incertezze dette a voce e le frasi interrotte.
 */
export function itemsToCheck(draft: ChairDraft, session: ChairSession | undefined): DraftItem[] {
  const required = new Set(pendingReview(draft).map((i) => i.id))
  return draft.items.filter(
    (i) =>
      required.has(i.id) ||
      (!i.excluded &&
        i.section !== 'personali' &&
        ((!i.reviewed && i.flags.some((f) => f.kind === 'incertezza')) || interrupted(i, session))),
  )
}

export const isInterrupted = interrupted

/** Numero stabile di ogni voce: quello dell'appunto di origine, con una lettera se l'appunto dà più voci. */
export function itemLabels(draft: ChairDraft): Map<string, string> {
  const order = new Map(draft.segmentIds.map((id, i) => [id, i + 1]))
  const groups = new Map<number, DraftItem[]>()
  const labels = new Map<string, string>()
  for (const i of draft.items) {
    const n = order.get(i.sources[0]?.segmentId ?? '')
    if (n === undefined) labels.set(i.id, '+')
    else groups.set(n, [...(groups.get(n) ?? []), i])
  }
  for (const [n, list] of groups) {
    const sorted = [...list].sort((a, b) => a.sources[0].span[0] - b.sources[0].span[0])
    sorted.forEach((i, k) => labels.set(i.id, sorted.length > 1 ? `${n}${String.fromCharCode(97 + (k % 26))}` : String(n)))
  }
  return labels
}

/** Le voci in contraddizione con `item`, senza ripetizioni. */
export function contradicting(draft: ChairDraft, item: DraftItem): DraftItem[] {
  const ids = new Set(item.flags.flatMap((f) => (f.kind === 'contraddizione' ? [f.withItemId] : [])))
  return draft.items.filter((i) => ids.has(i.id) && !i.excluded)
}

/**
 * Campi confermati il cui valore è cambiato passando da `before` a `after`: la conferma valeva per il valore di
 * prima, quindi va tolta e richiesta di nuovo.
 */
export function staleConfirmations(before: ChairDraft | undefined, after: ChairDraft, visitDate: string): ProposableField[] {
  if (!after.confirmedFields.length) return []
  const value = (d: ChairDraft | undefined, f: ProposableField) =>
    d && draftFieldProposals(d, visitDate).find((p) => p.field === f)?.value
  return after.confirmedFields.filter((f) => {
    const now = value(after, f)
    return now === undefined || (!!before && String(value(before, f)) !== String(now))
  })
}

const FIELD_LABEL: Record<ProposableField, string> = {
  plaqueIndex: 'Indice di placca',
  bleedingIndex: 'Indice di sanguinamento',
  nextRecall: 'Prossimo richiamo',
  nextTime: 'Da ricordare la prossima volta',
}

export function fieldText(field: ProposableField, value: string | number | undefined): string {
  if (value === undefined || value === '') return ''
  if (field === 'plaqueIndex' || field === 'bleedingIndex') return `${value}%`
  return field === 'nextRecall' ? formatMonth(String(value)) : String(value)
}

export const fieldLabel = (f: ProposableField) => FIELD_LABEL[f]
export const proposalKey = (p: Pick<FieldProposal, 'field' | 'value'>) => `${p.field}=${p.value}`

/** Segnalazioni e negazioni del motore per ogni appunto attivo, per mostrarle già nel diario. */
export function diaryFlags(session: ChairSession): Map<string, { issues: string[]; negative: boolean }> {
  const out = new Map(activeSegments(session).map((s) => [s.id, { issues: [] as string[], negative: false }]))
  for (const item of markRelations(organizeItems(segmentsForOrganize(session)))) {
    for (const id of new Set(item.sources.map((s) => s.segmentId))) {
      const f = out.get(id)
      if (!f) continue
      f.negative ||= isNegative(item)
      if (item.section === 'personali') continue
      // La sezione si sceglie in revisione: nel diario sarebbe solo rumore.
      for (const t of itemIssues({ ...item, section: 'osservazioni', flags: item.flags.filter((x) => !(x.kind === 'ambiguo' && x.candidates)) }))
        if (!f.issues.includes(t)) f.issues.push(t)
    }
  }
  return out
}

const norm = (t: string) => t.toLocaleLowerCase('it').replace(/\s+/g, ' ').replace(/[\s.,;:]+$/, '').trim()
const TITLES = new Set([...Object.values(DRAFT_TITLES), ...Object.values(TIDY_TITLES)].map(norm))

/**
 * Righe di `Visit.notes` che questa seduta non conosce: note scritte dal modulo della visita, da un altro
 * dispositivo o prima di "In poltrona". Approvare le sostituirebbe, quindi vanno mostrate e aggiunte a scelta.
 */
export function notesFromElsewhere(visit: Pick<Visit, 'notes' | 'approvedNote'> | undefined, session: ChairSession | undefined, draft?: ChairDraft): string[] {
  if (!visit?.notes?.trim()) return []
  const known = new Set<string>()
  const learn = (t: string | undefined) => t?.split('\n').forEach((l) => known.add(norm(l)))
  for (const s of session?.segments ?? []) if (isClinical(s)) for (const v of s.versions) learn(v.text)
  for (const i of draft?.items ?? []) {
    if (i.section === 'personali') continue
    learn(i.text)
    learn(i.originalText)
    learn(itemLine(i))
  }
  const note = visit.approvedNote
  if (note && session?.segments.some((s) => note.segmentOrder.includes(s.id))) for (const s of note.sections) s.lines.forEach(learn)
  const out: string[] = []
  for (const b of parseNotes(visit.notes)) {
    const line = (b.kind === 'heading' ? b.text : b.parts.map((p) => p.text).join('')).trim()
    if (!line || (b.kind === 'heading' && TITLES.has(norm(line))) || known.has(norm(line))) continue
    out.push(line)
  }
  return out
}
