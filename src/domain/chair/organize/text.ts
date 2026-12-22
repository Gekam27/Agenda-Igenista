/**
 * In poltrona v2, Fase 3 — lettura del testo ORIGINALE degli appunti con le posizioni (offset in caratteri).
 *
 * Tutto qui lavora sul testo così com'è stato dettato o scritto: niente sostituzioni. Le regole sono quelle sicure
 * della Fase 0 (spokenPunctuation.ts, tidyNotes.ts), riusate dove possibile. Usato dal motore (engine.ts) e dal
 * validatore (validate.ts): le due parti devono vedere gli stessi confini, negazioni, numeri e denti.
 * Funzioni pure, niente DOM.
 */
import { foldText, NEW_LINE, NUMBER_WORDS, PUNTO_COMMAND } from '../../spokenPunctuation'
import { startsWithCorrection } from '../../tidyNotes'
import type { NumberUnit } from './types'

export type Range = [number, number]

/** Lettera o cifra: i soli caratteri "significativi" per la copertura. */
export function isSignificant(ch: string): boolean {
  return /[\p{L}\p{N}]/u.test(ch)
}

/** Punteggiatura detta usata come separatore ("punto", "punto e virgola", "a capo"): non va coperta da una voce. */
export function spokenSeparators(text: string): Range[] {
  const out: Range[] = []
  for (const m of text.matchAll(/(?<![\p{L}])punto e virgola(?![\p{L}])/giu)) out.push([m.index ?? 0, (m.index ?? 0) + m[0].length])
  for (const re of [PUNTO_COMMAND, NEW_LINE]) {
    for (const m of text.matchAll(re)) {
      const s = m.index ?? 0
      const e = s + m[0].length
      if (!out.some(([a, b]) => s < b && e > a)) out.push([s, e])
    }
  }
  return out.sort((a, b) => a[0] - b[0])
}

/** true se la posizione cade dentro un separatore detto. */
function inRanges(ranges: Range[], i: number): boolean {
  return ranges.some(([a, b]) => i >= a && i < b)
}

/**
 * Frasi "forti" dell'appunto: si divide solo su a capo, ". " e "; " (non fra cifre: "4.5" resta), "?"/"!" seguiti
 * da spazio (il segno resta nella frase: "?" è un dubbio) e sulla punteggiatura detta. Ogni frase è ristretta al primo
 * e all'ultimo carattere utile: senza spazi, senza punteggiatura iniziale e senza , ; : . finali.
 * Restituisce solo frasi con almeno una lettera o cifra.
 */
export function strongClauses(text: string): Range[] {
  const seps = spokenSeparators(text)
  const cuts: Range[] = [...seps]
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inRanges(seps, i)) continue
    if (c === '\n') cuts.push([i, i + 1])
    else if (c === '.' || c === ';') {
      const next = text[i + 1]
      const prev = text[i - 1]
      if (next === undefined || /\s/.test(next)) cuts.push([i, i + 1])
      else if (c === '.' && /[\p{Ll}%)]/u.test(prev ?? '') && /\p{Lu}/u.test(next)) cuts.push([i, i + 1])
    } else if (c === '?' || c === '!') {
      const next = text[i + 1]
      if (next === undefined || /\s/.test(next)) cuts.push([i + 1, i + 1])
    }
  }
  cuts.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out: Range[] = []
  let last = 0
  const push = (a: number, b: number) => {
    const r = trimRange(text, a, b)
    if (r) out.push(r)
  }
  for (const [a, b] of cuts) {
    if (a < last) continue
    push(last, a)
    last = b
  }
  push(last, text.length)
  return out
}

/** Restringe [a, b) togliendo spazi e punteggiatura iniziale e spazi e , ; : . finali. undefined se resta vuoto. */
export function trimRange(text: string, a: number, b: number): Range | undefined {
  while (a < b && /[\s,;:.\-–—•·*]/u.test(text[a])) a++
  while (b > a && /[\s,;:.]/u.test(text[b - 1])) b--
  if (a >= b) return undefined
  for (let i = a; i < b; i++) if (isSignificant(text[i])) return [a, b]
  return undefined
}

// ---------------------------------------------------------------------------------------------------
// Negazioni, incertezze, correzioni
// ---------------------------------------------------------------------------------------------------

export interface Token {
  token: string
  start: number
  end: number
}

const W = '(?<![\\p{L}\\p{N}])'
const E = '(?![\\p{L}\\p{N}])'
const NEG_RE = new RegExp(`${W}(?:non|nessun|nessuna|nessuno|senza|assente|assenti|assenza|nega|negano|negato|negata|negativ\\p{L}*|mai|né|niente|no)${E}`, 'giu')
/** Negazioni che seguono il termine che negano ("carie assente", "sanguinamento: no"). */
export const POSTFIX_NEG_RE = /^(?:assente|assenti|negativ\p{L}*|no)$/iu
const UNC_RE = new RegExp(`${W}(?:forse|sembra|sembrano|sembrerebbe|sembrerebbero|probabil\\p{L}*|possibil\\p{L}*|sospett\\p{L}*|dubbi\\p{L}*|da confermare|da valutare|da verificare)${E}|\\?`, 'giu')
const CORR_RE = new RegExp(`${W}(?:anzi|no,?\\s+aspetta|aspetta|cioè|cioe|correggo|volevo dire|scusa)${E}`, 'giu')

function tokens(re: RegExp, text: string): Token[] {
  return [...text.matchAll(re)].map((m) => ({ token: m[0], start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }))
}

/** Parole di negazione con posizione. */
export function negationTokens(text: string): Token[] {
  return tokens(NEG_RE, text)
}

/** Parole di incertezza (forse, sembra, da confermare…) e "?" con posizione. */
export function uncertaintyTokens(text: string): Token[] {
  return tokens(UNC_RE, text)
}

/** Parole di correzione (anzi, no aspetta, cioè…). "scusa" conta solo se introduce un valore breve (regola Fase 0). */
export function correctionTokens(text: string): Token[] {
  return tokens(CORR_RE, text).filter((t) => !/^scusa$/iu.test(t.token) || startsWithCorrection(text.slice(t.start)))
}

// ---------------------------------------------------------------------------------------------------
// Numeri e denti
// ---------------------------------------------------------------------------------------------------

export interface NumberToken {
  start: number
  end: number
  /** Testo detto (con l'unità, se c'è). */
  original: string
  value: number
  unit?: NumberUnit
  /** Forma normalizzata: "18%", "5 mm", "4 mesi", "36". */
  normalized: string
  sospetto: boolean
  /** Fine del solo numero (senza unità), per i denti. */
  numberEnd: number
  /** Scritto in cifre (non in lettere). */
  digits: boolean
}

export interface ToothToken {
  start: number
  end: number
  original: string
  fdi: string
  proposto: boolean
  valido: boolean
  dentizione?: 'permanente' | 'decidua'
}

const UNIT_RE =
  /^(\s*)(%|mm(?![\p{L}])|millimetr[io](?![\p{L}])|per\s?cento(?![\p{L}])|mes[ei](?![\p{L}])|settiman[ae](?![\p{L}])|giorn[oi](?![\p{L}])|ann[oi](?![\p{L}]))(\s+e\s+mezzo(?![\p{L}]))?/iu
/** Parole dopo cui un numero è un dente ("sul 36", "dente 4", "tra 36 e 37"). */
const TOOTH_KW = /(?:^|[^\p{L}])(?:dente|denti|elemento|elementi|il|sul|sullo|del|dello|al|dal|zona|tra|fra|sui|dei|ai|dai)\s+$/iu
/** Parole-dente forti: dopo di queste anche "4 7" e "uno sei" sono un dente (proposto). */
const TOOTH_KW_STRONG = /(?:^|[^\p{L}])(?:dente|elemento|il|sul|del|al|dal|zona)\s+$/iu
const LIST_SEP = /^\s*(?:,|e|ed|-|–|\/)\s*$/iu

function unitOf(word: string): NumberUnit {
  const f = foldText(word).replace(/\s+/g, '')
  if (f === '%' || f.startsWith('per')) return '%'
  if (f.startsWith('m') && (f === 'mm' || f.startsWith('millim'))) return 'mm'
  if (f.startsWith('mes')) return 'mesi'
  if (f.startsWith('settim')) return 'settimane'
  if (f.startsWith('giorn')) return 'giorni'
  return 'anni'
}

function fmt(v: number): string {
  return String(v).replace('.', ',')
}

function normalizedOf(value: number, unit: NumberUnit | undefined, unitWord: string): string {
  if (!unit) return fmt(value)
  if (unit === '%') return `${fmt(value)}%`
  if (unit === 'mm') return `${fmt(value)} mm`
  return `${fmt(value)} ${unitWord.toLowerCase()}`
}

/** Valore di un dente FDI se valido, con la dentizione. */
export function fdiInfo(n: number): { valido: boolean; dentizione?: 'permanente' | 'decidua' } {
  const q = Math.floor(n / 10)
  const e = n % 10
  if (n >= 10 && n <= 99) {
    if (q >= 1 && q <= 4 && e >= 1 && e <= 8) return { valido: true, dentizione: 'permanente' }
    if (q >= 5 && q <= 8 && e >= 1 && e <= 5) return { valido: true, dentizione: 'decidua' }
  }
  return { valido: false }
}

interface RawNum {
  start: number
  end: number
  value: number
  digits: boolean
  word?: string
}

/** Numeri grezzi: cifre ("18", "4,5", "4.5") e parole-numero 0–99 ("diciotto"), con "X virgola Y" come decimale. */
function rawNumbers(text: string): RawNum[] {
  const out: RawNum[] = []
  const re = /\d+(?:[.,]\d+)?|\p{L}+/gu
  const all = [...text.matchAll(re)]
  for (let k = 0; k < all.length; k++) {
    const m = all[k]
    const start = m.index ?? 0
    const w = m[0]
    if (/^\d/.test(w)) {
      // "1.234"? non serve: le note non hanno migliaia. "4.5" e "4,5" = decimale.
      out.push({ start, end: start + w.length, value: Number(w.replace(',', '.')), digits: true })
      continue
    }
    const v = NUMBER_WORDS.get(foldText(w))
    if (v === undefined) continue
    // "quattro virgola cinque" → 4,5 (solo se la parte dopo è una cifra sola o è seguita da un'unità)
    const n1 = all[k + 1]
    const n2 = all[k + 2]
    if (n1 && n2 && foldText(n1[0]) === 'virgola') {
      const gap1 = text.slice(start + w.length, n1.index ?? 0)
      const gap2 = text.slice((n1.index ?? 0) + n1[0].length, n2.index ?? 0)
      const y = /^\d+$/.test(n2[0]) ? Number(n2[0]) : NUMBER_WORDS.get(foldText(n2[0]))
      if (/^\s+$/.test(gap1) && /^\s+$/.test(gap2) && y !== undefined && v <= 15) {
        const endY = (n2.index ?? 0) + n2[0].length
        if (y <= 9 || UNIT_RE.test(text.slice(endY))) {
          out.push({ start, end: endY, value: Number(`${v}.${y}`), digits: false, word: w })
          k += 2
          continue
        }
      }
    }
    out.push({ start, end: start + w.length, value: v, digits: false, word: w })
  }
  return out
}

/**
 * Numeri del testo con unità e sospetti. Parole-numero accettate solo quando non c'è dubbio (regola 7 della Fase 0):
 * 0–10 solo davanti a un'unità ("cinque millimetri"); "un/una" solo davanti a un'unità di tempo ("tra un mese");
 * composti 11–99 davanti a un'unità, dopo una parola-dente o in un elenco di numeri. Le cifre sempre.
 * Sospetti: cifre singole staccate ("1 8"), percentuali oltre 100, millimetri oltre 15.
 */
export function numberTokens(text: string): NumberToken[] {
  const raw = rawNumbers(text)
  const out: NumberToken[] = []
  for (let k = 0; k < raw.length; k++) {
    const r = raw[k]
    const after = text.slice(r.end, r.end + 40)
    const u = UNIT_RE.exec(after)
    const before = text.slice(Math.max(0, r.start - 40), r.start)
    if (!r.digits) {
      const f = foldText(r.word ?? '')
      const isArticle = f === 'un' || f === 'una'
      if (isArticle) {
        if (!u || !/^(?:mes|settim|giorn|ann)/i.test(foldText(u[2]))) continue
      } else if (r.value <= 10 && r.end - r.start === (r.word ?? '').length) {
        // 0–10 in lettere: solo davanti a un'unità, o (per i denti detti cifra per cifra) dopo una parola-dente
        const nextRaw = raw[k + 1]
        const pairTooth =
          TOOTH_KW_STRONG.test(before) && nextRaw && !nextRaw.digits && /^\s+$/.test(text.slice(r.end, nextRaw.start)) && nextRaw.value <= 8
        const prevRaw = raw[k - 1]
        const pairSecond = prevRaw && !prevRaw.digits && /^\s+$/.test(text.slice(prevRaw.end, r.start)) && out.some((o) => o.start === prevRaw.start)
        if (!u && !pairTooth && !pairSecond) continue
      } else if (!u) {
        const prev = out[out.length - 1]
        const listCont = prev && LIST_SEP.test(text.slice(prev.end, r.start))
        if (!TOOTH_KW.test(before) && !listCont) continue
      }
    }
    let end = r.end
    let unit: NumberUnit | undefined
    let value = r.value
    let unitWord = ''
    if (u) {
      unit = unitOf(u[2])
      unitWord = u[2]
      end = r.end + u[1].length + u[2].length
      if (u[3]) {
        value += 0.5
        end += u[3].length
      }
    }
    const loneDigit = (x: RawNum | undefined) => !!x && x.digits && /^\d$/.test(text.slice(x.start, x.end))
    const prevR = raw[k - 1]
    const nextR = raw[k + 1]
    const lonePair =
      loneDigit(r) &&
      ((loneDigit(prevR) && /^[ \t]+$/.test(text.slice(prevR!.end, r.start))) || (loneDigit(nextR) && /^[ \t]+$/.test(text.slice(r.end, nextR!.start))))
    const outOfScale = (unit === '%' && value > 100) || (unit === 'mm' && value > 15)
    // "sul 1": nessun dente ha un numero a una cifra
    const loneTooth = !u && loneDigit(r) && TOOTH_KW_STRONG.test(before) && !(loneDigit(nextR) && /^[ \t]+$/.test(text.slice(r.end, nextR!.start)))
    const sospetto = lonePair || outOfScale || loneTooth
    out.push({
      start: r.start,
      end,
      original: text.slice(r.start, end),
      value,
      unit,
      normalized: normalizedOf(value, unit, unitWord),
      sospetto,
      numberEnd: r.end,
      digits: r.digits,
    })
  }
  return out
}

/**
 * Denti FDI: numero senza unità dopo una parola-dente ("sul 36", "dente 46", "tra 36 e 37") o in elenco dopo un dente.
 * Detto cifra per cifra ("dente 4 7", "dente uno sei") o in lettere ("sul trentasei") → `proposto`.
 * `valido` secondo FDI (permanenti 11–48, decidui 51–85). Un numero a una cifra dopo una parola-dente ("sul 1")
 * NON è un dente: resta un numero, segnato sospetto dal motore.
 */
export function toothTokens(text: string, nums: NumberToken[] = numberTokens(text)): ToothToken[] {
  const out: ToothToken[] = []
  for (let k = 0; k < nums.length; k++) {
    const n = nums[k]
    if (n.unit) continue
    const before = text.slice(Math.max(0, n.start - 40), n.start)
    const next = nums[k + 1]
    // coppia cifra per cifra dopo una parola-dente forte: "dente 4 7", "dente uno sei"
    if (
      next &&
      !next.unit &&
      TOOTH_KW_STRONG.test(before) &&
      Number.isInteger(n.value) &&
      Number.isInteger(next.value) &&
      n.value >= 1 &&
      n.value <= 8 &&
      next.value >= 1 &&
      next.value <= 8 &&
      /^[ \t]+$/.test(text.slice(n.end, next.start)) &&
      n.end - n.start <= 7 &&
      (n.digits ? /^\d$/.test(n.original) : true)
    ) {
      const fdiN = n.value * 10 + next.value
      out.push({ start: n.start, end: next.end, original: text.slice(n.start, next.end), fdi: String(fdiN), proposto: true, ...fdiInfo(fdiN) })
      k++
      continue
    }
    if (!Number.isInteger(n.value) || n.value < 10 || n.value > 99) continue
    if (n.digits && !/^\d{2}$/.test(n.original)) continue
    const prevTooth = out[out.length - 1]
    const listCont = prevTooth && LIST_SEP.test(text.slice(prevTooth.end, n.start))
    if (!TOOTH_KW.test(before) && !listCont) continue
    out.push({ start: n.start, end: n.end, original: n.original, fdi: String(n.value), proposto: !n.digits, ...fdiInfo(n.value) })
  }
  return out
}

/** Numero a una cifra subito dopo una parola-dente forte ("sanguinamento sul 1"): dente impossibile, numero sospetto. */
export function isLoneToothDigit(text: string, n: NumberToken): boolean {
  return !n.unit && n.digits && /^\d$/.test(n.original) && TOOTH_KW_STRONG.test(text.slice(Math.max(0, n.start - 40), n.start))
}

// ---------------------------------------------------------------------------------------------------
// Termini diagnostici
// ---------------------------------------------------------------------------------------------------

/**
 * Termini diagnostici che il motore non deve MAI aggiungere (validatore): possono comparire in una voce solo se sono
 * nel testo originale delle sue fonti. Forme piegate (senza accenti).
 */
export const DIAGNOSIS_TERMS: readonly string[] = [
  'gengivite',
  'parodontite',
  'periodontite',
  'perimplantite',
  'mucosite',
  'carie',
  'pulpite',
  'ascesso',
  'granuloma',
  'cisti',
  'neoplasia',
  'tumore',
  'malocclusione',
  'bruxismo',
  'candidosi',
  'lichen',
  'leucoplachia',
  'erosione',
  'fluorosi',
  'diagnosi',
  'patologia',
  'patologico',
  'patologica',
  'patologiche',
  'patologici',
]

/** Termini diagnostici presenti nel testo (forma piegata, parola intera). */
export function diagnosisTermsIn(text: string): Set<string> {
  const f = foldText(text)
  const out = new Set<string>()
  for (const t of DIAGNOSIS_TERMS) if (new RegExp(`(?<![a-z])${t}`, 'u').test(f)) out.add(t)
  return out
}
