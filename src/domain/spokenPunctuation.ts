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

/**
 * "quattro virgola cinque" → "4,5". Solo fra due numeri, e solo se la parte dopo la virgola è una
 * cifra sola oppure se segue un'unità: "16 virgola 26" (due denti) resta una virgola.
 */
function spokenDecimals(text: string): string {
  return text.replace(DECIMAL, (whole, a: string, b: string, offset: number, str: string) => {
    const x = numberValue(a)
    const y = numberValue(b)
    if (x === undefined || y === undefined || x > 99) return whole
    const after = str.slice(offset + whole.length)
    if (y > 9 && !UNIT_AFTER.test(after)) return whole
    if (/^\d+$/.test(b) && b.length > 1 && !UNIT_AFTER.test(after)) return whole
    return `${x},${/^\d+$/.test(b) ? b : y}`
  })
}

/** "punto" usato come parte della frase, non come comando. */
const PUNTO_COMMAND = /(?<![\p{L}])(?<!(?<![\p{L}])(?:in|a)\s+)punto(?![\p{L}])(?!\s+(?:di(?![\p{L}])|d['’]|bianco(?![\p{L}])|nero(?![\p{L}])|contatto(?![\p{L}])|vista(?![\p{L}])|e\s+virgola(?![\p{L}])))/giu

/**
 * Trasforma i comandi detti in punteggiatura. Lascia gli spazi intorno com'erano
 * (li sistema chi chiama): "placca punto tartaro" → "placca . tartaro".
 */
export function spokenPunctuation(text: string): string {
  let t = text.replace(/\r\n?/g, '\n')
  t = t.replace(/[ \t]*(?<![\p{L}])(?:a capo|nuova riga|nuovo paragrafo)(?![\p{L}])[ \t]*/giu, '\n')
  t = t.replace(/(?<![\p{L}])punto e virgola(?![\p{L}])/giu, ';')
  t = t.replace(/(?<![\p{L}])due punti(?![\p{L}])(?!\s+(?:di(?![\p{L}])|d['’]))/giu, ':')
  t = t.replace(PUNTO_COMMAND, '.')
  t = spokenDecimals(t)
  t = t.replace(/(?<![\p{L}])virgola(?![\p{L}])/giu, ',')
  return t
}
