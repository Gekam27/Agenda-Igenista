/**
 * Punteggiatura detta a voce ("punto", "virgola", "due punti", "a capo"), condivisa da
 * "Sistema le note" (tidyNotes) e dalla dettatura (tidyDictation): le due strade devono
 * decidere allo stesso modo quando una parola è un comando e quando fa parte della frase.
 *
 * Regola sicura (Fase 0, C3): "punto" è un punto fermo solo se non è legato alla parola dopo
 * ("punto di contatto", "punto di sanguinamento", "punto bianco/nero", "punto d'…", "punto di vista")
 * né a quella prima ("in punto", "a punto"). "due punti" è un comando solo se non segue "di"
 * ("due punti di sanguinamento"). "X virgola Y" fra due numeri è un decimale ("4,5").
 * Solo testo: niente DOM, niente stato.
 */

/** Parole-numero 0–99, senza accenti (ventitré → ventitre). */
export const NUMBER_WORDS: ReadonlyMap<string, number> = (() => {
  const m = new Map<string, number>()
  const units = ['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci', 'undici', 'dodici', 'tredici',
    'quattordici', 'quindici', 'sedici', 'diciassette', 'diciotto', 'diciannove']
  units.forEach((w, i) => m.set(w, i))
  m.set('un', 1)
  m.set('una', 1)
  const tens = ['venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta']
  tens.forEach((t, k) => {
    const base = (k + 2) * 10
    m.set(t, base)
    for (let u = 1; u <= 9; u++) m.set((u === 1 || u === 8 ? t.slice(0, -1) : t) + units[u], base + u)
  })
  return m
})()

/** Minuscole senza accenti, apostrofi uniformi. */
export function foldText(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, "'")
}

/** Valore di una parola-numero o di cifre, altrimenti undefined. */
export function numberValue(word: string): number | undefined {
  if (/^\d+$/.test(word)) return Number(word)
  return NUMBER_WORDS.get(foldText(word))
}

const L = '\\p{L}'
/** Unità che possono seguire un numero (per i decimali e per le parole-numero). */
export const UNIT_AFTER = /^\s*(?:%|(?:mm|millimetri|millimetro|per ?cento|mesi|settimane|giorni|anni|volte)(?![\p{L}]))/iu

const NUM_TOKEN = `(?:\\d+|${L}+)`
const DECIMAL = new RegExp(`(?<![${L}\\d,.])(${NUM_TOKEN})\\s+virgola\\s+(${NUM_TOKEN})(?![${L}\\d])`, 'giu')

/** Parole dopo cui un numero è un dente ("sul 36", "dente 4"). */
export const TOOTH_BEFORE = /(?:^|[^\p{L}])(?:dente|denti|elemento|elementi|il|sul|del|al|dal|zona)\s+$/iu
/** Parte intera massima di una misura in mm: oltre, "16 virgola 5 mm" è un dente e una misura. */
export const MAX_MM_INTEGER = 15
const MM_AFTER = /^\s*(?:mm|millimetri|millimetro)(?![\p{L}])/iu

const LIST_NEXT = new RegExp(`^\\s+virgola\\s+(${NUM_TOKEN})(?![${L}\\d])`, 'iu')
const LIST_PREV = new RegExp(`(?<![${L}\\d])(${NUM_TOKEN})\\s+virgola\\s+$`, 'iu')
const chainedNumber = (m: RegExpExecArray | null) => !!m && numberValue(m[1]) !== undefined

/**
 * "quattro virgola cinque" → "4,5". Solo fra due numeri, e solo se la parte dopo la virgola è una
 * cifra sola oppure se segue un'unità: "16 virgola 26" (due denti) resta una virgola.
 * Dopo una parola-dente solo se la parte intera va da 0 a 10, perché nessun dente ha quel numero
 * ("il quattro virgola cinque millimetri" = 4,5 mm; "sul trentasei virgola cinque millimetri" = dente 36, misura 5 mm);
 * mai in mm con parte intera oltre 15 ("tasca 16 virgola 5 mm"); mai in un elenco ("4 virgola 5 virgola 6 mm"
 * resta "4, 5, 6 mm"): nel dubbio restano separati e "Sistema le note" avvisa.
 */
function spokenDecimals(text: string): string {
  return text.replace(DECIMAL, (whole, a: string, b: string, offset: number, str: string) => {
    const x = numberValue(a)
    const y = numberValue(b)
    if (x === undefined || y === undefined || x > 99) return whole
    const after = str.slice(offset + whole.length, offset + whole.length + 40)
    const before = str.slice(Math.max(0, offset - 40), offset)
    // "quattro virgola cinque virgola sei millimetri": due "virgola" di fila fra numeri sono un elenco, non decimali
    if (chainedNumber(LIST_NEXT.exec(after)) || chainedNumber(LIST_PREV.exec(before))) return whole
    // nessun dente (FDI, permanente o da latte) ha un numero da 0 a 10: "il quattro virgola cinque mm" è una misura
    if (x > 10 && TOOTH_BEFORE.test(before)) return whole
    if (x > MAX_MM_INTEGER && MM_AFTER.test(after)) return whole
    if (y > 9 && !UNIT_AFTER.test(after)) return whole
    if (/^\d+$/.test(b) && b.length > 1 && !UNIT_AFTER.test(after)) return whole
    return `${x},${/^\d+$/.test(b) ? b : y}`
  })
}

/** "punto" usato come parte della frase, non come comando. */
export const PUNTO_COMMAND = /(?<![\p{L}])(?<!(?<![\p{L}])(?:in|a)\s+)punto(?![\p{L}])(?!\s+(?:di(?![\p{L}])|d['’]|bianco(?![\p{L}])|nero(?![\p{L}])|contatto(?![\p{L}])|vista(?![\p{L}])|e\s+virgola(?![\p{L}])))/giu

export const NEW_LINE = /(?<![\p{L}])(?:a capo|nuova riga|nuovo paragrafo)(?![\p{L}])/giu
const isBlank = (c: string) => c === ' ' || c === '\t'

/**
 * "a capo" → riga nuova, togliendo spazi e tab intorno. Senza regex con [ \t]* davanti: su lunghe file di
 * spazi diventerebbero lente (tempo quadratico). Qui si scorre il testo una volta sola.
 */
function newLines(text: string): string {
  let out = ''
  let last = 0
  for (const m of text.matchAll(NEW_LINE)) {
    const at = m.index ?? 0
    let end = at
    while (end > last && isBlank(text[end - 1])) end--
    out += text.slice(last, end) + '\n'
    last = at + m[0].length
    while (last < text.length && isBlank(text[last])) last++
  }
  return last === 0 ? text : out + text.slice(last)
}

/**
 * Trasforma i comandi detti in punteggiatura. Lascia gli spazi intorno com'erano
 * (li sistema chi chiama): "placca punto tartaro" → "placca . tartaro".
 */
export function spokenPunctuation(text: string): string {
  let t = text.replace(/\r\n?/g, '\n')
  t = newLines(t)
  t = t.replace(/(?<![\p{L}])punto e virgola(?![\p{L}])/giu, ';')
  t = t.replace(/(?<![\p{L}])due punti(?![\p{L}])(?!\s+(?:di(?![\p{L}])|d['’]))/giu, ':')
  t = t.replace(PUNTO_COMMAND, '.')
  t = spokenDecimals(t)
  t = t.replace(/(?<![\p{L}])virgola(?![\p{L}])/giu, ',')
  return t
}
