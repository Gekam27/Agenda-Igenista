/**
 * Strumenti condivisi dai test guidati dalla fixture tidyNotes-cases.json
 * (src/domain/tidyNotes.cases.test.ts e src/ui/tidyDictation.cases.test.ts). Solo per i test.
 */
import fixture from './tidyNotes-cases.json'
import { parseNotes, SECTION_TITLES, type NoteSection } from '../tidyNotes'

export type Kind = 'contraddizione' | 'correzione' | 'numero-sospetto' | 'dente-ambiguo' | 'incertezza'
export type Sections = Partial<Record<NoteSection, string[]>>
export interface Expect {
  sections?: Sections
  sectionsInclude?: Sections
  lines?: string[]
  warnings?: Kind[]
  warningsNot?: Kind[]
  mustContain?: string[]
  mustNotContain?: string[]
  rawMustNotContain?: string[]
  bold?: string[]
  dictation?: string
  dictatedMustContain?: string[]
  raw?: string
  empty?: boolean
}
export interface Case { id: string; input: string; origin: 'misurato' | 'nuovo'; expect: Expect; note?: string }

export const CASES = (fixture as unknown as { cases: Case[] }).cases
export const KINDS: Kind[] = ['contraddizione', 'correzione', 'numero-sospetto', 'dente-ambiguo', 'incertezza']
export const ORDER: NoteSection[] = ['quadro', 'trattamento', 'consigli', 'prossima', 'altro']
export const SECTION_OF = new Map(ORDER.map((s) => [SECTION_TITLES[s], s]))

// ---------------------------------------------------------------- utilità

/** Sezioni del testo ordinato: righe semplici, senza ** né "- ". */
export function sectionsOf(out: string): Sections {
  const res: Sections = {}
  let current: NoteSection | undefined
  for (const b of parseNotes(out)) {
    if (b.kind === 'heading') {
      current = SECTION_OF.get(b.text)
      continue
    }
    const text = b.parts.map((p) => p.text).join('')
    ;(res[current ?? 'altro'] ??= []).push(text)
  }
  return res
}

export const plainOf = (out: string) => out.replace(/\*\*/g, '')
export const allLines = (out: string) => Object.values(sectionsOf(out)).flat()
export const boldSpans = (out: string) => [...out.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]).filter((t) => !SECTION_OF.has(t))

export const fold = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, "'")

// Parole-numero 0–99 (forma senza accenti).
export const NUM = new Map<string, number>()
{
  const units = ['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci', 'undici', 'dodici', 'tredici',
    'quattordici', 'quindici', 'sedici', 'diciassette', 'diciotto', 'diciannove']
  units.forEach((w, i) => NUM.set(w, i))
  NUM.set('un', 1)
  NUM.set('una', 1)
  const tens = ['venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta']
  tens.forEach((t, k) => {
    const base = (k + 2) * 10
    NUM.set(t, base)
    for (let u = 1; u <= 9; u++) {
      const stem = u === 1 || u === 8 ? t.slice(0, -1) : t
      NUM.set(stem + units[u], base + u)
    }
  })
}
export const NUM_RE = new RegExp(`\\b(${[...NUM.keys()].sort((a, b) => b.length - a.length).join('|')})\\b`, 'g')

export const HEADINGS = new Set(Object.values(SECTION_TITLES).map((h) => fold(h)))

/**
 * Forma canonica per i confronti: minuscole senza accenti, niente markdown, comandi detti trasformati
 * (regola sicura del contratto §4), parole-numero in cifre, decimali detti, unità normalizzate,
 * righe-titolo tolte. Si applica uguale a ingresso e uscita.
 */
export function canon(text: string): string {
  let t = fold(text.replace(/\r\n?/g, '\n').replace(/\*\*/g, ''))
  t = t.replace(/\b(a capo|nuova riga|nuovo paragrafo)\b/g, '\n')
  t = t.replace(/\bpunto e virgola\b/g, ';')
  t = t.replace(/\bdue punti\b(?!\s+(di|d')\b)/g, ':')
  t = t.replace(/(?<!\b(?:in|a)\s)\bpunto\b(?!\s+(?:di\b|d'|bianco\b|nero\b|contatto\b|vista\b))/g, '.')
  t = t.replace(NUM_RE, (w) => String(NUM.get(w)))
  t = t.replace(/(\d+)\s+virgola\s+(\d+)/g, '$1,$2')
  t = t.replace(/\bvirgola\b/g, ',')
  t = t.replace(/\bper ?cento\b/g, '%').replace(/\bmillimetr[io]\b/g, 'mm')
  return t
    .split('\n')
    .filter((l) => !HEADINGS.has(l.replace(/[:\s]+$/g, '').replace(/^[\s-]+/, '').trim()))
    .join('\n')
}

export const tokens = (s: string) => s.match(/\d+(?:,\d+)?|%|\p{L}+/gu) ?? []

/** Parole che il contratto §2 permette di togliere (riempitivi iniziali e connettori di divisione). */
export const EXEMPT = new Set(['ehm', 'ehmm', 'ehi', 'allora', 'dunque', 'quindi', 'ok', 'okay', 'vabbe', 'poi', 'inoltre', 'e', 'ecco', 'insomma',
  'cioe', 'dopodiche', 'successivamente'])

export const UNIT_PAIR = /(\d+(?:,\d+)?)\s*(%|(?:mm|mesi|settimane|giorni|anni|volte)\b)/g
export const numberUnits = (c: string) => [...c.matchAll(UNIT_PAIR)].map((m) => `${m[1]} ${m[2]}`)

export const NEG_PRE = /^(non|nessun|nessuna|nessuno|senza|assenza|nega|negativ\w*|mai|no|forse|sembra|sembrerebbe|probabil\w*|possibil\w*|sospett\w*|dubbi\w*)$/
export const NEG_POST = /^(assente|assenti)$/

/** Per ogni frase con una negazione/incertezza: dalla negazione a fine frase deve stare su una sola riga (contratto §3). */
export function negationSpans(input: string): string[][] {
  const spans: string[][] = []
  for (const clause of canon(input).split(/[.;!?\n]/)) {
    const tk = tokens(clause).filter((t) => !EXEMPT.has(t))
    for (let i = 0; i < tk.length; i++) {
      const t = tk[i]
      const da = t === 'da' && /^(confermare|valutare)$/.test(tk[i + 1] ?? '')
      if (NEG_POST.test(t) || (t === 'no' && i === tk.length - 1)) {
        spans.push(tk.slice(Math.max(0, i - 1)))
        break
      }
      if (NEG_PRE.test(t) || da) {
        spans.push(tk.slice(i))
        break
      }
    }
  }
  return spans.filter((s) => s.length > 1)
}

export const containsSeq = (hay: string[], needle: string[]) => {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return true
  }
  return false
}

export const BOLD_TERM = /\b(sanguinamento|suppurazione|mobilita|tasca|tasche|dolore|recessione|recessioni|forcazione|carie|allergia)\b/
export const NEG_BEFORE = /\b(non|nessun|nessuna|nessuno|senza|nega|assenza|niente|no)\b/
export const NEG_START = /^(non|nessun|nessuna|nessuno|senza|nega|assenza|niente|no)\b/
