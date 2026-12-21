/**
 * "Sistema le note": riordina le note della seduta (dettatura + frasi rapide)
 * in sezioni con elenchi puntati e valori in grassetto.
 *
 * Tutto avviene sul telefono, con regole fisse: nessuna AI, niente esce dal
 * dispositivo. Il risultato è testo semplice con un markdown minimo:
 *   **Titolo sezione**
 *   - voce con **5 mm** in grassetto
 * Rieseguire la funzione sul suo stesso risultato non cambia niente.
 *
 * Integrità clinica (Fase 0): nessuna parola o numero si perde; si toglie una riga solo se è
 * identica a una precedente; negazioni, incertezze e correzioni restano sulla riga di ciò che
 * riguardano; i trattamenti non eseguiti o rimandati non finiscono in "Trattamento eseguito".
 * I dubbi (contraddizioni, correzioni, numeri strani) diventano avvisi a parte (tidyNotesReport),
 * mai scritti nelle note.
 */
import { foldText as fold, NUMBER_WORDS, spokenPunctuation, UNIT_AFTER } from './spokenPunctuation'

export type NoteSection = 'quadro' | 'trattamento' | 'consigli' | 'prossima' | 'altro'

export const SECTION_TITLES: Record<NoteSection, string> = {
  quadro: 'Quadro clinico',
  trattamento: 'Trattamento eseguito',
  consigli: 'Consigli al paziente',
  prossima: 'Prossima volta',
  altro: 'Altre note',
}

const ORDER: NoteSection[] = ['quadro', 'trattamento', 'consigli', 'prossima', 'altro']

const FUTURE = /\b(prossim[aoie]|richiam|rivaluta|ricontroll|rivedere|da rivedere|controllo tra|tra \d+ (mesi|settimane|giorni)|appuntamento|fissat[oa]|programmat[oa])/

/** Trattamento non fatto, rimandato o rifiutato (C4): mai in "Trattamento eseguito". */
const NOT_DONE =
  /(?<![a-z])(?:non (?:(?:ho|abbiamo|e|sono|viene|vengono) )?(?:(?:stat[oaie]) )?(?:fatt|eseguit|effettuat|applicat|somministrat)|non e stat|non sono stat|rimandat|rinviat|posticipat|sospes|da fare(?![a-z])|rifiut)/

/** Regole in ordine di priorità: vince la prima che riconosce la frase. */
const RULES: [NoteSection, RegExp][] = [
  ['prossima', FUTURE],
  ['consigli', /\b(consigli|raccomandat|rimotiva|motivat|istruit|istruzion|spiegat|mostrat[oa] (la )?tecnica|insegnat|suggerit|evitare|smettere|ridurre)/],
  ['trattamento', /\b(eseguit|effettuat|fatt[oa] |applicat|somministrat|rimoss|ultrasuon|curett|air ?polish|air ?flow|glicina|eritritolo|levigatur|scaling|root planing|lucidatur|spazzolin[oa] professional|detartras|ablazion|profilassi|fluor|sigillatur|sbiancament|anestesi|irrigazion|clorexidina in tasca|gbt|desensibilizzant)/],
  ['quadro', /\b(placca|tartaro|sangu|bop|tasch|tasca|sondaggio|pd\b|gengiv|infiamm|edem|eritem|recession|mobilit|ipersensib|sensibilit|pigment|macchi|discromi|carie|alitosi|forcazion|suppurazion|essudat|riassorbiment|abrasion|erosion|usura|bruxismo|afte|lesion|xerostomia|igiene (scarsa|discreta|buona|ottima|insufficiente|migliorat|peggiorat)|dolore|fastidio|lamenta|riferisce|paziente|presenta|si osserva|osservat|rilev|indice di)/],
  // C8: un'abitudine riferita o negata ("non usa lo scovolino") è un'osservazione, non un consiglio.
  ['quadro', /\b(?:non|mai) (?:(?:lo|la|il|li|le) )?(?:usa|utilizza|usare|utilizzare|adopera)\b/],
  ['consigli', /\b(scovolin|filo|spazzolin|collutori|dentifrici|idropulsor|igiene domiciliare|tecnica di spazzolamento)/],
]

export function classify(line: string): NoteSection {
  const t = fold(line)
  if (NOT_DONE.test(t)) return FUTURE.test(t) ? 'prossima' : 'altro'
  for (const [section, re] of RULES) if (re.test(t)) return section
  return 'altro'
}

// ---------------------------------------------------------------- numeri (C7)

/** Parole dopo cui un composto 11–99 è un dente ("sul trentasei"). */
const TOOTH_KW = /(?:^|[^\p{L}])(?:dente|denti|elemento|elementi|il|sul|del|al|dal|zona)\s+$/iu
/** Seguito di un elenco di numeri: "31 e quarantuno", "31, quarantuno". */
const LIST_CONT = /\d\s*(?:,\s*|\s+e\s+)$/u

/**
 * Parole-numero → cifre solo quando non c'è dubbio: 0–10 solo davanti a un'unità
 * ("cinque millimetri"); composti 11–99 davanti a un'unità, dopo una parola-dente o nel seguito
 * di un elenco di numeri. "un/una" non si toccano mai (articoli). "uno sei" resta com'è.
 */
function spokenNumbers(line: string): string {
  const parts = line.split(/(\p{L}+)/u)
  let out = ''
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i]
    if (i % 2 === 0) { out += w; continue }
    const f = fold(w)
    const n = NUMBER_WORDS.get(f)
    if (n === undefined || f === 'un' || f === 'una') { out += w; continue }
    const after = parts.slice(i + 1).join('')
    const unit = UNIT_AFTER.test(after)
    const convert = n <= 10 ? unit : unit || TOOTH_KW.test(out) || LIST_CONT.test(out)
    out += convert ? String(n) : w
  }
  return out
}

/** Cifra singola preceduta da un'altra cifra singola ("1 8"): numero sospetto, non si tocca. */
const NOT_AFTER_LONE_DIGIT = '(?<![\\d.,])(?<!(?<![\\d.,])\\d\\s+)'

const UNIT_MM = new RegExp(`${NOT_AFTER_LONE_DIGIT}(\\d+(?:[.,]\\d+)?)\\s*(?:millimetri|millimetro)(?![\\p{L}])`, 'giu')
const UNIT_PCT = new RegExp(`${NOT_AFTER_LONE_DIGIT}(\\d+(?:[.,]\\d+)?)\\s*(?:per ?cento)(?![\\p{L}])`, 'giu')

/** Sistema parole dettate in una riga: numeri in lettere e unità di misura. */
function normalizeLine(line: string): string {
  return spokenNumbers(line).replace(/[ \t]+([.,;:])/g, '$1').replace(UNIT_MM, '$1 mm').replace(UNIT_PCT, '$1%')
}

// ---------------------------------------------------------------- divisione in righe

const FILLER = /^(ehm+|ehi|allora|dunque|quindi|ok(ay)?|va bene|vabbè|vabbe|poi|e poi|inoltre|e|ecco|cioè|insomma)(?![\p{L}])[\s,:]*/iu

/** Toglie i riempitivi iniziali ("ehm allora …"), come fa la pulizia della riga. */
function stripFillers(s: string): string {
  let t = s.replace(/^[\s,;:.]+/, '')
  for (let i = 0; i < 3; i++) t = t.replace(FILLER, '').replace(/^[\s,;:.]+/, '')
  return t
}

/** Negazioni e incertezze (C2) e correzioni (C5): dopo una di queste parole la frase non si spezza più. */
const GUARD =
  /(?<![\p{L}])(?:non|nessun|nessuna|nessuno|senza|assente|assenti|assenza|nega|negativ\p{L}*|mai|né|no|niente|forse|sembra|sembrerebbe|probabil\p{L}*|possibil\p{L}*|sospett\p{L}*|dubbi\p{L}*|da confermare|da valutare|anzi|aspetta|cioè|cioe|correggo|scusa|volevo dire)(?![\p{L}])/iu

/** Una correzione detta ("anzi 4", "no aspetta, il 46") resta sulla riga del valore che corregge. */
const CORRECTION_START = /^[\s,;:.]*(?:anzi|no,?\s+aspetta|aspetta|cioè|cioe|correggo|scusa|volevo dire)(?![\p{L}])/iu

/** "ultrasuoni eseguiti, …": il participio dopo il nome si riferisce a quel nome, non apre una frase. */
const TRAILING_PARTICIPLE = /^\s*(?:eseguit|effettuat|applicat|consigliat|raccomandat|fatt)\p{L}*\s*(?:[,.;:]|$)/iu

function startsWithCorrection(s: string): boolean {
  return CORRECTION_START.test(s) || CORRECTION_START.test(stripFillers(s))
}

/** "… e poi assente": la negazione dopo il nome riguarda il nome prima, non si separa. */
const POSTFIX_NEG = /^[\s,]*(?:(?:assente|assenti)(?![\p{L}])|no\s*[.,;!?]?\s*$)/iu

/** "… e poi non sul 26": la negazione senza un nome suo riguarda quello di prima. */
const ELLIPTIC_NEG = /^[\s,]*(?:non|no|né|mai)\s+(?:sul|sulla|sui|sugli|al|alla|ai|agli|a|in|nel|nella|nei|del|della|dal|dalla|per|su|\d)/iu

const CONNECTOR_SPLIT = /\s*(?:,\s*)?(?<![\p{L}])(?:e poi|poi|inoltre|dopodich[eé]|dopo di che|successivamente)(?![\p{L}])\s*/giu
/** Dopo "e" o una virgola, una parola che apre una frase nuova va su una riga sua. */
const CUE_SPLIT = /(?:,\s*|\s+e\s+)(?=(?:consigliat|raccomandat|applicat|eseguit|effettuat|rimotivat|istruit|spiegat|prossim|richiam|fissat|sanguinament|placca|tartaro|tasch)\p{L}*)/giu

/**
 * Dettatura senza punteggiatura ("abbondante allora la paziente riferisce… consigliato scovolino prossimo richiamo"):
 * si va a capo prima delle parole che aprono di solito una frase nuova, se la parola prima non le lega
 * ("presenza di placca", "ho fatto", "è stato applicato" restano interi).
 */
const SOFT_SPLIT = new RegExp(
  "(?<!(?<![\\p{L}])(?:di|del|della|dello|dei|delle|il|la|lo|le|gli|i|un|una|uno|al|alla|ai|da|dal|per|con|su|non|e|ed|è|ha|ho|hanno|viene|vengono|stato|stata|stati|molto|poco|senza|nessun|nessuna|ridotto|ridotta|prossimo|prossima|il|nel|nella))" +
    "\\s+(?=(?:allora|ehm|ho\\s+(?:fatto|eseguito|applicato|consigliato|spiegato)|(?:è|sono)\\s+stat[oaie]\\s|rimotivazion|(?:presenza|assenza)\\s+di\\s|consigliat|raccomandat|applicat|eseguit|effettuat|rimotivat|istruit|spiegat|prossim[oa]\\s+(?:richiamo|seduta|volta|controllo|appuntamento)|richiamo\\s+tra|fatt[oa]\\s+(?!di\\b)|(?:la|il)\\s+paziente|sanguinament|placca|tartaro|tasch[ae])[\\p{L}]*)",
  'giu',
)

type Cut = { start: number; end: number; connector: boolean }

/**
 * Divide una frase sui connettori e sulle parole che aprono una frase nuova, ma non:
 * dopo una negazione/incertezza/correzione nella stessa frase (C2, C5), prima di una correzione,
 * prima di una negazione ellittica ("e poi non sul 26"), fra "poi" e un numero.
 */
function splitClause(s: string): string[] {
  const cuts: Cut[] = []
  for (const [re, connector] of [[CONNECTOR_SPLIT, true], [CUE_SPLIT, false], [SOFT_SPLIT, false]] as const) {
    for (const m of s.matchAll(re)) {
      const start = m.index ?? 0
      if (m[0].length) cuts.push({ start, end: start + m[0].length, connector })
    }
  }
  cuts.sort((a, b) => a.start - b.start || b.end - a.end)
  const out: string[] = []
  let last = 0
  let prevEnd = -1
  for (const c of cuts) {
    if (c.start < prevEnd) continue
    prevEnd = c.end
    const after = s.slice(c.end)
    const left = stripFillers(s.slice(last, c.start))
    if (GUARD.test(left)) continue
    // "36 tasche 5 mm", "1. placca": un numero da solo non si stacca dalla frase che segue.
    if (!/\p{L}/u.test(left) && /\d/.test(left)) continue
    if (!/[\p{L}\d]/u.test(after)) continue
    if (startsWithCorrection(after) || ELLIPTIC_NEG.test(after) || POSTFIX_NEG.test(after) || TRAILING_PARTICIPLE.test(after)) continue
    if (c.connector && /^\s*\d/.test(after)) continue
    out.push(s.slice(last, c.start))
    last = c.end
  }
  out.push(s.slice(last))
  return out
}

const SENTENCE_END = /(?<=[.;!?])\s+|(?<=[a-zàèéìòù%)])\.(?=[A-ZÀÈÉÌÒÙ])/g
/** Segni di elenco ("- ", "• "). Un numero all'inizio ("1. …", "36. …") non si toglie mai: potrebbe essere un dente. */
const BULLET = /^\s*(?:[-–—•·*]\s+)+/
/** "1. Placca …": il numero d'elenco resta attaccato alla sua frase invece di finire da solo su una riga. */
const LIST_NUMBER = /^\s*\d{1,3}[.)]$/

/**
 * Frasi della nota: si va a capo, si divide sui punti; una frase che comincia con una correzione
 * si riattacca alla precedente lasciando il testo in mezzo com'era. Fra due righe si riattacca solo
 * nel testo libero, non fra voci di un elenco ("- …"): così rifare il riordino non cambia niente.
 */
function sentences(text: string): string[] {
  const out: string[] = []
  let prevBullet = true
  for (const rawLine of spokenPunctuation(text).split('\n')) {
    if (isHeading(rawLine)) continue
    if (!rawLine.trim()) continue
    const bullet = BULLET.test(rawLine)
    const line = normalizeLine(rawLine.replace(/\*\*/g, '').replace(BULLET, ''))
    let last = 0
    let sep = '\n'
    const crossLineOk = !bullet && !prevBullet
    prevBullet = bullet
    const push = (piece: string, before: string) => {
      const canJoin = before !== '\n' || crossLineOk
      if (out.length && canJoin && startsWithCorrection(piece) && /[\p{L}\d]/u.test(stripFillers(out[out.length - 1]))) {
        out[out.length - 1] = out[out.length - 1].trimEnd() + (before === '\n' ? ' ' : before) + piece.trimStart()
      } else out.push(piece)
    }
    for (const m of line.matchAll(SENTENCE_END)) {
      const at = m.index ?? 0
      if (last === 0 && LIST_NUMBER.test(line.slice(0, at))) continue
      push(line.slice(last, at), sep)
      sep = m[0]
      last = at + m[0].length
    }
    push(line.slice(last), sep)
  }
  return out
}

function cleanFragment(raw: string): string {
  let s = raw
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,;:])/g, '$1')
    .trim()
  for (let i = 0, prev = ''; i < 8 && prev !== s; i++) {
    prev = s
    s = s.replace(BULLET, '').replace(FILLER, '').replace(/^[,;:.\s]+/, '')
  }
  s = s.replace(/[,;:.\s]+$/g, '').trim()
  if (!s) return ''
  return s.charAt(0).toLocaleUpperCase('it') + s.slice(1)
}

function isHeading(line: string): boolean {
  const t = fold(line.trim().replace(/\*\*/g, '').trim().replace(/:$/, '').trim())
  return Object.values(SECTION_TITLES).some((h) => fold(h) === t)
}

// ---------------------------------------------------------------- grassetto

/** Negazione che, nella stessa frase, entra nel grassetto del termine clinico ("**Nessun sanguinamento**"). */
const BOLD_NEG = /(?<![\p{L}])(?:non|nessun|nessuna|nessuno|senza|nega|assenza|niente|no)(?![\p{L}])/iu

/** Le parole e i valori che saltano all'occhio vanno in grassetto. */
function embolden(line: string): string {
  const marks: [number, number][] = []
  const free = (start: number, end: number) => !marks.some(([a, b]) => start < b && end > a)
  // segnali clinici importanti; se negati nella stessa frase, il grassetto parte dalla negazione
  for (const m of line.matchAll(/\b(?:sanguinamento|suppurazione|mobilità|tasche?|allergi[ae]\w*|dolore|recessione|recessioni|forcazione|carie)\b/giu)) {
    let start = m.index ?? 0
    const end = start + m[0].length
    const clauseStart = Math.max(...[',', ';', ':', '.', '?', '!'].map((p) => line.lastIndexOf(p, start - 1))) + 1
    const neg = BOLD_NEG.exec(line.slice(clauseStart, start))
    if (neg) start = clauseStart + neg.index
    if (free(start, end)) marks.push([start, end])
  }
  const add = (re: RegExp) => {
    for (const m of line.matchAll(re)) {
      const start = m.index ?? 0
      const end = start + m[0].length
      if (free(start, end)) marks.push([start, end])
    }
  }
  // valori: 5 mm, 30%, 6 mesi, 3-4 mm (non "1 8%": cifre staccate restano senza grassetto)
  add(new RegExp(`${NOT_AFTER_LONE_DIGIT}\\d+(?:[.,]\\d+)?(?:\\s*[-–/]\\s*\\d+(?:[.,]\\d+)?)?\\s*(?:mm|%|mesi|mese|settimane|settimana|giorni)(?![\\p{L}])`, 'giu'))
  // denti: "dente 36", "zona 46-47", "elementi 31 e 41" (non "dente 4 7")
  add(/\b(?:dente|denti|zona|elemento|elementi|sestante|quadrante)\s+\d{1,2}(?:\s*(?:[-–,]|e)\s*\d{1,2})*(?!\d|\s+\d)\b/giu)
  marks.sort((a, b) => b[0] - a[0])
  let out = line
  for (const [a, b] of marks) out = `${out.slice(0, a)}**${out.slice(a, b)}**${out.slice(b)}`
  return out
}

// ---------------------------------------------------------------- avvisi

export type TidyWarningKind = 'contraddizione' | 'correzione' | 'numero-sospetto' | 'dente-ambiguo' | 'incertezza'
/** Un dubbio da far controllare a chi scrive. Mai scritto nelle note. */
export type TidyWarning = { kind: TidyWarningKind; lines: string[]; message: string }

const W_CORRECTION = /(?<![a-z])(?:anzi|no,? aspetta|cioe|correggo|scusa|volevo dire)(?![a-z])/
const W_UNCERTAIN = /(?<![a-z])(?:forse|sembra|sembrerebbe|probabil[a-z]*|possibil[a-z]*|sospett[a-z]*|dubbi[a-z]*|da confermare|da valutare)(?![a-z])/
const W_LONE_DIGITS = /(?<![\d.,])\d\s+\d(?![\d.,])/
const SMALL = '(?:uno|due|tre|quattro|cinque|sei|sette|otto|[1-8])'
const W_TOOTH = new RegExp(`(?<![a-z])(?:dente|denti|elemento|elementi|il|sul|al|del|dal|zona)\\s+${SMALL}\\s+${SMALL}(?![a-z\\d])`)
const C_NEG_BEFORE = /(?<![a-z])(?:non|nessun|nessuna|nessuno|senza|assenza|nega|niente|mai|no)(?![a-z])/
const C_NEG_AFTER = /(?<![a-z])(?:assente|assenti|no|negativ[a-z]*)(?![a-z])/
const TERMS: [string, RegExp][] = [
  ['sanguinamento', /(?<![a-z])sanguin[a-z]*/g],
  ['placca', /(?<![a-z])placca/g],
  ['tartaro', /(?<![a-z])tartar[a-z]*/g],
  ['carie', /(?<![a-z])carie/g],
  ['dolore', /(?<![a-z])dolor[a-z]*/g],
  ['tasca', /(?<![a-z])tasc(?:a|he)(?![a-z])/g],
  ['mobilità', /(?<![a-z])mobilita/g],
  ['suppurazione', /(?<![a-z])suppura[a-z]*/g],
  ['sensibilità', /(?<![a-z])sensibilit[a-z]*/g],
]
const INDEX_AFTER = /(?<![a-z])(?:indice (?:di )?)?(placca|sanguinamento|bop)\s+(?:di\s+)?(\d+(?:,\d+)?)(?![\d,])/g
const INDEX_BEFORE = /(?<![\d,])(\d+(?:,\d+)?)\s*%\s+indice (?:di )?(placca|sanguinamento|bop)/g

function warningsFor(lines: string[]): TidyWarning[] {
  const out: TidyWarning[] = []
  const folded = lines.map(fold)
  const each = (kind: TidyWarningKind, re: RegExp, message: string) => {
    lines.forEach((l, i) => { if (re.test(folded[i])) out.push({ kind, lines: [l], message }) })
  }
  each('correzione', W_CORRECTION, 'Qui c’è una correzione detta a voce: controlla quale valore è quello giusto e sistema il testo a mano.')
  each('incertezza', W_UNCERTAIN, 'Qui c’è un dubbio (forse, sembra, da confermare…): resta scritto così com’è.')
  each('numero-sospetto', W_LONE_DIGITS, 'Ci sono cifre staccate (per esempio “1 8”): controlla se il numero è giusto.')
  each('dente-ambiguo', W_TOOTH, 'Il numero del dente è detto cifra per cifra: controlla quale dente è.')

  for (const [name, re] of TERMS) {
    const neg: number[] = []
    const pos: number[] = []
    folded.forEach((l, i) => {
      for (const m of l.matchAll(re)) {
        const at = m.index ?? 0
        const from = Math.max(...[',', ';', ':', '.', '?', '!'].map((p) => l.lastIndexOf(p, at - 1))) + 1
        const rest = l.slice(at + m[0].length)
        const to = rest.search(/[,;:.?!]/)
        const negated = C_NEG_BEFORE.test(l.slice(from, at)) || C_NEG_AFTER.test(to < 0 ? rest : rest.slice(0, to))
        ;(negated ? neg : pos).push(i)
      }
    })
    const a = pos.find((p) => neg.some((n) => n !== p))
    if (a === undefined) continue
    const b = neg.find((n) => n !== a)!
    out.push({
      kind: 'contraddizione',
      lines: [lines[Math.min(a, b)], lines[Math.max(a, b)]],
      message: `“${name}” compare sia presente sia assente: controlla quale delle due righe è giusta.`,
    })
  }

  const values = new Map<string, Map<string, number>>()
  folded.forEach((l, i) => {
    const found: [string, string][] = [
      ...[...l.matchAll(INDEX_AFTER)].map((m) => [m[1], m[2]] as [string, string]),
      ...[...l.matchAll(INDEX_BEFORE)].map((m) => [m[2], m[1]] as [string, string]),
    ]
    for (const [name, v] of found) {
      const byValue = values.get(name) ?? new Map<string, number>()
      if (!byValue.has(v)) byValue.set(v, i)
      values.set(name, byValue)
    }
  })
  for (const [name, byValue] of values) {
    const idx = [...new Set(byValue.values())]
    if (byValue.size < 2 || idx.length < 2) continue
    out.push({
      kind: 'contraddizione',
      lines: idx.sort((x, y) => x - y).map((i) => lines[i]),
      message: `Ci sono valori diversi per “${name}”: controlla quale è giusto.`,
    })
  }
  return out
}

// ---------------------------------------------------------------- riordino

/** Riordina le note e segnala i dubbi. text è '' se non c'è niente da sistemare. */
export function tidyNotesReport(text: string): { text: string; warnings: TidyWarning[] } {
  if (!text.trim()) return { text: '', warnings: [] }
  const seen: { key: string; line: string; section: NoteSection }[] = []
  for (const sentence of sentences(text)) {
    for (const frag of splitClause(sentence)) {
      if (isHeading(frag)) continue
      const line = cleanFragment(frag)
      if (!line || !/[\p{L}\d]/u.test(line)) continue
      // Si toglie solo un doppione identico (C1): stesse parole, stessi numeri, stessa domanda.
      const key = fold(line).replace(/(\d)[.,](?=\d)/g, '$1d').replace(/[^a-z0-9%?]+/g, ' ').trim()
      if (seen.some((s) => s.key === key)) continue
      seen.push({ key, line, section: classify(line) })
    }
  }
  if (!seen.length) return { text: '', warnings: [] }
  const blocks: string[] = []
  const ordered: string[] = []
  for (const section of ORDER) {
    const lines = seen.filter((s) => s.section === section)
    if (!lines.length) continue
    ordered.push(...lines.map((s) => s.line))
    blocks.push([`**${SECTION_TITLES[section]}**`, ...lines.map((s) => `- ${embolden(s.line)}`)].join('\n'))
  }
  return { text: blocks.join('\n\n'), warnings: warningsFor(ordered) }
}

/** Riordina le note. Restituisce '' se non c'è niente da sistemare. */
export function tidyNotes(text: string): string {
  return tidyNotesReport(text).text
}


/** Note senza i segni del grassetto/elenco, per PDF, voce e testi semplici. */
export function plainNotes(text: string): string {
  return text
    .split('\n')
    .map((l) => l.replace(/\*\*/g, '').replace(/^\s*-\s+/, '• '))
    .join('\n')
}

export type NoteBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'item'; parts: NoteSpan[] }
  | { kind: 'text'; parts: NoteSpan[] }
export type NoteSpan = { text: string; bold: boolean }

/** Spezza il testo nelle parti da mostrare (titoli, voci, righe), senza HTML. */
export function parseNotes(text: string): NoteBlock[] {
  const out: NoteBlock[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim()) continue
    const h = /^\s*\*\*([^*]+)\*\*:?\s*$/.exec(line)
    if (h) { out.push({ kind: 'heading', text: h[1].trim() }); continue }
    const item = /^\s*[-•]\s+(.*)$/.exec(line)
    out.push(item ? { kind: 'item', parts: spans(item[1]) } : { kind: 'text', parts: spans(line) })
  }
  return out
}

function spans(s: string): NoteSpan[] {
  const parts: NoteSpan[] = []
  s.split(/(\*\*[^*]+\*\*)/).forEach((p) => {
    if (!p) return
    const b = /^\*\*([^*]+)\*\*$/.exec(p)
    parts.push(b ? { text: b[1], bold: true } : { text: p, bold: false })
  })
  return parts
}

/** Il testo è già nel formato ordinato (titoli/voci)? */
export function looksTidy(text: string): boolean {
  return parseNotes(text).some((b) => b.kind === 'heading' || b.kind === 'item')
}

/**
 * Note su una sola riga scorrevole, per la voce del giornale e l'export per l'AI:
 * "Quadro clinico: placca abbondante; tasche 5 mm. Consigli al paziente: scovolino."
 * Il testo libero (non ordinato) resta com'è.
 */
export function notesAsText(text: string): string {
  if (!looksTidy(text)) return text
  const out: string[] = []
  let current: string[] = []
  let title = ''
  const flush = () => {
    if (current.length) out.push(`${title ? `${title}: ` : ''}${current.join('; ')}.`)
    current = []
  }
  for (const b of parseNotes(text)) {
    if (b.kind === 'heading') {
      flush()
      title = b.text
    } else {
      current.push(b.parts.map((p) => p.text).join('').replace(/[.;]+$/, ''))
    }
  }
  flush()
  return out.join(' ')
}
