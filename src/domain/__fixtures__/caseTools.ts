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
  /** risultati finali della dettatura, uniti come fa la pagina (spazio): tidyNotes(parti tidyDictation unite) */
  parts?: string[]
  partsSections?: Sections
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

/** "né" piegato diventerebbe "ne" (pronome): lo si tiene distinto come "nee" su entrambi i lati. */
const markNe = (s: string) => s.replace(/(?<![\p{L}])[nN][éè](?![\p{L}])/gu, 'nee')
const dropHeadings = (t: string) =>
  t.split('\n').filter((l) => !HEADINGS.has(l.replace(/[:\s]+$/g, '').replace(/^[\s-]+/, '').trim())).join('\n')
const units = (t: string) => t.replace(/\bper ?cento\b/g, '%').replace(/\bmillimetr[io]\b/g, 'mm')

const TOOTH_BEFORE = /(?:^|[^a-z])(?:dente|denti|elemento|elementi|il|sul|del|al|dal|zona)[ \t]+$/
const UNIT_NEXT = /^[ \t]*(?:%|(?:mm|millimetri|millimetro|per ?cento|mesi|settimane|giorni|anni|volte)\b)/
const MM_NEXT = /^[ \t]*(?:mm|millimetri|millimetro)\b/
const numVal = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUM.get(w))

/**
 * Forma canonica dell'INGRESSO: solo le conversioni che il contratto permette o chiede.
 * Comandi detti secondo la regola sicura (§4); "X virgola Y" decimale solo fra due numeri, non dopo una
 * parola-dente con parte intera oltre 10, non in mm con parte intera oltre 15 (revisione R01–R03), non in un elenco
 * "4 virgola 5 virgola 6" (revisione 2); parole-numero in cifre solo
 * dove il contratto lo chiede (§7: 0–10 davanti a un'unità, 11–99 davanti a un'unità o dopo una parola-dente).
 * "un/una" non si convertono mai. Le altre parole-numero possono comparire in uscita come parola o come cifra
 * (vedi missingTokens), mai come articolo.
 */
export function canonIn(text: string): string {
  let t = fold(markNe(text.replace(/\r\n?/g, '\n').replace(/\*\*/g, '')))
  t = t.replace(/\b(a capo|nuova riga|nuovo paragrafo)\b/g, '\n')
  t = t.replace(/\bpunto e virgola\b/g, ';')
  t = t.replace(/\bdue punti\b(?!\s+(di|d')\b)/g, ':')
  t = t.replace(/(?<!\b(?:in|a)\s)\bpunto\b(?!\s+(?:di\b|d'|bianco\b|nero\b|contatto\b|vista\b))/g, '.')
  t = t.replace(/(?<![a-z\d,.])(\d+|[a-z]+)\s+virgola\s+(\d+|[a-z]+)(?![a-z\d])/g, (whole, a: string, b: string, off: number, str: string) => {
    const x = numVal(a)
    const y = numVal(b)
    if (x === undefined || y === undefined || x > 99) return whole
    const after = str.slice(off + whole.length)
    // due "virgola" di fila fra numeri: un elenco, non decimali (revisione 2, S10–S12)
    const chained = (m: RegExpExecArray | null) => !!m && numVal(m[1]) !== undefined
    if (chained(/^\s+virgola\s+(\d+|[a-z]+)(?![a-z\d])/.exec(after)) || chained(/(?<![a-z\d])(\d+|[a-z]+)\s+virgola\s+$/.exec(str.slice(0, off)))) return whole
    // nessun dente ha un numero da 0 a 10: dopo una parola-dente il decimale si forma solo con parte intera 0–10 (revisione 2, S08)
    if (x > 10 && TOOTH_BEFORE.test(str.slice(0, off))) return whole
    if (MM_NEXT.test(after) && x > 15) return whole
    if ((y > 9 || (/^\d+$/.test(b) && b.length > 1)) && !UNIT_NEXT.test(after)) return whole
    return `${x},${/^\d+$/.test(b) ? b : y}`
  })
  t = t.replace(/\b[a-z]+\b/g, (w, off: number, str: string) => {
    const n = NUM.get(w)
    if (n === undefined || w === 'un' || w === 'una') return w
    const unit = UNIT_NEXT.test(str.slice(off + w.length))
    return (n <= 10 ? unit : unit || TOOTH_BEFORE.test(str.slice(0, off))) ? String(n) : w
  })
  t = t.replace(/\bvirgola\b/g, ',')
  return dropHeadings(units(t))
}

/** Forma canonica dell'USCITA: niente conversioni di parole (né numeri, né "punto"), solo markdown, titoli e unità. */
export function canonOut(text: string): string {
  return dropHeadings(units(fold(markNe(text.replace(/\r\n?/g, '\n').replace(/\*\*/g, '')))))
}

export const tokens = (s: string) => s.match(/\d+(?:,\d+)?|%|\p{L}+/gu) ?? []

/** Parole che il contratto §2 permette di togliere (riempitivi iniziali e connettori di divisione). Mai correzioni né negazioni. */
export const EXEMPT = new Set(['ehm', 'ehmm', 'ehi', 'allora', 'dunque', 'quindi', 'ok', 'okay', 'vabbe', 'poi', 'inoltre', 'e', 'ecco', 'insomma',
  'dopodiche', 'successivamente'])

const countOf = (list: string[]) => {
  const m = new Map<string, number>()
  for (const t of list) m.set(t, (m.get(t) ?? 0) + 1)
  return m
}

/**
 * Parole di contenuto dell'ingresso che mancano nell'uscita, contate (multinsieme, non insieme).
 * Una parola-numero non convertita dal contratto vale anche come cifra ("trentuno" o "31"), mai "un/una".
 * Le sole mancanze ammesse sono righe identiche tolte (contratto §1): devono comporsi con copie intere
 * di righe dell'uscita.
 */
export function missingTokens(input: string, output: string): string[] {
  const need = tokens(canonIn(input)).filter((t) => !EXEMPT.has(t))
  const have = countOf(tokens(canonOut(output)))
  const take = (t: string) => {
    const c = have.get(t) ?? 0
    if (c > 0) have.set(t, c - 1)
    return c > 0
  }
  const rest = need.filter((t) => !take(t))
  const deficit = countOf(rest.filter((t) => {
    const n = NUM.get(t)
    return t === 'un' || t === 'una' || n === undefined || !take(String(n))
  }))
  const lines = output.split('\n').map((l) => tokens(canonOut(l)).filter((t) => !EXEMPT.has(t))).filter((l) => l.length)
  lines.sort((a, b) => b.length - a.length)
  for (const l of lines) {
    const lc = countOf(l)
    while ([...lc].every(([t, c]) => (deficit.get(t) ?? 0) >= c)) for (const [t, c] of lc) deficit.set(t, deficit.get(t)! - c)
  }
  return [...deficit].flatMap(([t, c]) => Array<string>(c).fill(t))
}

export const UNIT_PAIR = /(\d+(?:,\d+)?)\s*(%|(?:mm|mesi|settimane|giorni|anni|volte)\b)/g
export const numberUnits = (c: string) => [...c.matchAll(UNIT_PAIR)].map((m) => `${m[1]} ${m[2]}`)

export const NEG_PRE = /^(non|nessun|nessuna|nessuno|senza|assenza|nega|mai|no|nee|niente|forse|sembra|sembrerebbe|probabil\w*|possibil\w*|sospett\w*|dubbi\w*)$/
export const NEG_POST = /^(assente|assenti|negativ\w*)$/
const ANSWER = String.raw`(?:no|si|assente|assenti|presente|presenti|negativ[a-z]*|positiv[a-z]*|da verificare|da confermare|da valutare)`
const ONE_WORD_NEG = /^(no|assente|assenti|negativ\w*)$/
/**
 * "dolore? no, consigliato spazzolino" / "allergie? no ha fatto air flow": la risposta breve governa solo la domanda;
 * dopo, una frase nuova (verbo o parola che apre una frase; dopo la virgola anche un termine clinico) è un'altra frase
 * (revisione 2). Scritto qui a parte, sul testo piegato.
 */
const NEW_CLAUSE_V = String.raw`(?:(?:ho|ha|hanno|abbiamo|e|sono|viene|vengono)\s+(?:fatt|eseguit|effettuat|applicat|consigliat|spiegat|stat)|consigliat|raccomandat|applicat|eseguit|effettuat|rimotivat|istruit|spiegat|prossim[oa]\s|richiam|fissat|(?:la|il)\s+paziente|presenta|riferisce|lamenta)`
const AFTER_ANSWER = new RegExp(String.raw`(?<=\?\s*${ANSWER})(?:\s*[,;]\s*(?=${NEW_CLAUSE_V}|sanguinament|placca|tartaro|tasch[ae]|tasca|recession|carie|gengiv|igiene)|\s+(?=${NEW_CLAUSE_V}))`)

/**
 * Per ogni negazione/incertezza: dalla negazione a fine frase deve stare su una sola riga (contratto §3).
 * Più negazioni nella stessa frase danno più tratti; una negazione dopo il termine ("assente", "negativo",
 * ": no" in fondo) prende anche la parola prima. Una risposta breve dopo "?" resta nella frase della domanda;
 * una frase di una sola parola negativa ("No.") va con l'ultima parola della frase prima, se non è una voce "- ".
 */
export function negationSpans(input: string): string[][] {
  const spans: string[][] = []
  let prev: string[] = []
  for (const rawLine of input.replace(/\r\n?/g, '\n').split('\n')) {
    const bullet = /^\s*(?:[-–—•·*]\s+)+/.test(rawLine)
    const canon = canonIn(rawLine)
    if (!canon.trim()) continue
    const clauses = canon.split(new RegExp(String.raw`(?<=[.;!])\s*|\?(?!\s*${ANSWER}\b)`)).flatMap((c) => c.split('\n'))
      .flatMap((c) => c.split(AFTER_ANSWER))
    clauses.forEach((clause, k) => {
      const tk = tokens(clause).filter((t) => !EXEMPT.has(t))
      if (!tk.length) return
      if (tk.length === 1 && ONE_WORD_NEG.test(tk[0]) && prev.length && !(bullet && k === 0)) spans.push([prev[prev.length - 1], tk[0]])
      for (let i = 0; i < tk.length; i++) {
        const t = tk[i]
        const da = t === 'da' && /^(confermare|valutare|verificare)$/.test(tk[i + 1] ?? '')
        if (NEG_POST.test(t) || (t === 'no' && i === tk.length - 1)) spans.push(tk.slice(Math.max(0, i - 1)))
        else if (NEG_PRE.test(t) || da) spans.push(tk.slice(i))
      }
      prev = tk
    })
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
export const NEG_BEFORE = /\b(non|nessun|nessuna|nessuno|senza|nega|assenza|niente|no|nee)\b/
export const NEG_START = /^(non|nessun|nessuna|nessuno|senza|nega|assenza|niente|no|nee|ne)\b/
/** Negazione subito dopo il termine in grassetto: "sanguinamento: no", "carie assente". */
export const NEG_AFTER_TERM = /^\s*[:?]?\s*(no|assente|assenti|negativ[oaie]|non presenti?)\b(?!\s*,?\s*aspetta)/
