/**
 * In poltrona v2, Fase 3 — proposte di campi strutturati (plaqueIndex, bleedingIndex, nextRecall, nextTime).
 *
 * Una proposta nasce SOLO da un numero detto e senza dubbi: niente proposta se la voce ha una correzione, una
 * contraddizione, un numero sospetto, un'incertezza, una negazione o più valori. Mai applicata da sola.
 * Numerazione dentale e sondaggi restano testo con flag: niente scrittura nella cartella parodontale.
 */
import { foldText } from '../../spokenPunctuation'
import type { ChairDraft, DraftItem, Flag, ItemFieldProposal, ProposableField, RecallDuration } from './types'

type NumFlag = Extract<Flag, { kind: 'numero' }>

const BLOCKING: Flag['kind'][] = ['correzione', 'contraddizione', 'incertezza', 'negazione', 'fonte-cambiata', 'duplicato']

/** true se la voce ha un dubbio che impedisce qualsiasi proposta. */
function doubtful(flags: Flag[]): boolean {
  return flags.some((f) => BLOCKING.includes(f.kind) || (f.kind === 'numero' && f.sospetto) || (f.kind === 'ambiguo'))
}

/**
 * Proposta di campo per una voce (o undefined). `section` è la sezione assegnata dal motore.
 * - indici: "indice di placca 18%" / "placca 18 per cento" → plaqueIndex 18; sanguinamento/BOP → bleedingIndex;
 * - richiamo: "richiamo tra quattro mesi" → nextRecall { 4 mesi }.
 */
export function proposeField(text: string, section: string, flags: Flag[]): ItemFieldProposal | undefined {
  if (doubtful(flags)) return undefined
  const nums = flags.filter((f): f is NumFlag => f.kind === 'numero')
  const teeth = flags.some((f) => f.kind === 'dente')
  const t = foldText(text)
  if (section === 'indici') {
    if (nums.length !== 1 || teeth) return undefined
    const n = nums[0]
    const percentish = n.unit === '%' || (!n.unit && /(?<![a-z])indice/.test(t))
    if (!percentish || n.value < 0 || n.value > 100) return undefined
    const plaque = /(?<![a-z])(?:placca|plaque|fmps|pi)(?![a-z])/.test(t)
    const bleeding = /(?<![a-z])(?:sanguinamento|bleeding|bop|fmbs)(?![a-z])/.test(t)
    if (plaque === bleeding) return undefined
    return { field: plaque ? 'plaqueIndex' : 'bleedingIndex', value: n.value }
  }
  if (section === 'richiamo') {
    const durations = nums.filter((f) => f.unit === 'mesi' || f.unit === 'settimane' || f.unit === 'giorni' || f.unit === 'anni')
    if (durations.length !== 1 || nums.length !== 1) return undefined
    const d = durations[0]
    if (!Number.isInteger(d.value) || d.value <= 0 || d.value > 60) return undefined
    return { field: 'nextRecall', duration: { amount: d.value, unit: d.unit as RecallDuration['unit'] } }
  }
  return undefined
}

/** 'YYYY-MM' della data `isoDate` ('YYYY-MM-DD') più la durata. Settimane e giorni contano a giorni. */
export function recallMonth(isoDate: string, d: RecallDuration): string {
  const [y, m, day] = isoDate.split('-').map(Number)
  const date = new Date(Date.UTC(y, (m || 1) - 1, day || 1))
  if (d.unit === 'mesi' || d.unit === 'anni') {
    const months = d.unit === 'anni' ? d.amount * 12 : d.amount
    const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + months
    return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
  }
  const days = d.unit === 'settimane' ? d.amount * 7 : d.amount
  const t = new Date(date.getTime() + days * 86_400_000)
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Testo con cui una voce entra nella nota (testo modificato, forma normalizzata o originale). */
export function itemLine(item: DraftItem): string {
  const base = item.origin === 'utente' && item.originalText !== undefined ? item.text : (item.display ?? item.text)
  const one = base.replace(/\s*\n+\s*/g, ' ').replace(/\*\*+/g, '*').trim()
  return one.charAt(0).toLocaleUpperCase('it') + one.slice(1)
}

/**
 * Proposte di campi della bozza, con la data della visita (per il richiamo). Un campo con proposte diverse in voci
 * diverse non viene proposto (contraddizione). nextTime = elementi da monitorare (clinici, non esclusi), uniti da "; ".
 */
export function draftFieldProposals(
  draft: Pick<ChairDraft, 'items' | 'confirmedFields'>,
  visitDate: string,
): { field: ProposableField; value: string | number; original: string; itemIds: string[]; confirmed: boolean }[] {
  const out: { field: ProposableField; value: string | number; original: string; itemIds: string[]; confirmed: boolean }[] = []
  const live = draft.items.filter((i) => !i.excluded && i.section !== 'personali')
  const byField = new Map<ProposableField, { value: string | number; original: string; id: string }[]>()
  for (const it of live) {
    const p = it.proposedField
    if (!p) continue
    const value = p.field === 'nextRecall' ? recallMonth(visitDate, p.duration) : p.value
    const list = byField.get(p.field) ?? []
    list.push({ value, original: it.text, id: it.id })
    byField.set(p.field, list)
  }
  for (const [field, list] of byField) {
    if (new Set(list.map((x) => String(x.value))).size !== 1) continue
    out.push({ field, value: list[0].value, original: list.map((x) => x.original).join(' · '), itemIds: list.map((x) => x.id), confirmed: draft.confirmedFields.includes(field) })
  }
  const monitor = live.filter((i) => i.section === 'monitorare')
  if (monitor.length) {
    out.push({
      field: 'nextTime',
      value: monitor.map(itemLine).join('; '),
      original: monitor.map((i) => i.text).join(' · '),
      itemIds: monitor.map((i) => i.id),
      confirmed: draft.confirmedFields.includes('nextTime'),
    })
  }
  const order: ProposableField[] = ['plaqueIndex', 'bleedingIndex', 'nextRecall', 'nextTime']
  return out.sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field))
}
