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

export const FUTURE = /\b(prossim[aoie]|richiam|rivaluta|ricontroll|rivedere|da rivedere|controllo tra|tra \d+ (mesi|settimane|giorni)|appuntamento|fissat[oa]|programmat[oa])/

/** Trattamento non fatto, rimandato o rifiutato (C4): mai in "Trattamento eseguito". */
const NOT_DONE_AUX = "(?:ho|hai|ha|abbiamo|hanno|e|sono|siamo|si|ci|viene|vengono|stat[oaie]|mai|ancora|l'|lo|la|li|le|gli|il|i)"
export const NOT_DONE = new RegExp(
  '(?<![a-z])(?:' +
    // "non ho fatto", "non si è fatta la levigatura", "non è stato applicato", "air flow non tollerato"
    `non (?:${NOT_DONE_AUX} ){0,3}(?:fatt|eseguit|effettuat|applicat|somministrat|completat|terminat|tollerat)` +
    // "non sono riuscita a fare air flow", "non ho potuto eseguire"
    `|non (?:${NOT_DONE_AUX} ){0,3}(?:riuscit[oaie] a|potut[oaie]|stato possibile) (?:fare|eseguire|effettuare|applicare|completare|terminare|somministrare)(?![a-z])` +
    '|non e stat|non sono stat|rimandat|rinviat|posticipat|sospes|saltat|omess|interrott|da fare(?![a-z])|rifiut)',
)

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
    // solo un pezzo vicino prima e dopo: niente tempo quadratico sulle note lunghe
    const after = parts.slice(i + 1, i + 8).join('').slice(0, 40)
    const before = out.slice(-40)
    const unit = UNIT_AFTER.test(after)
    const convert = n <= 10 ? unit : unit || TOOTH_KW.test(before) || LIST_CONT.test(before)
    out += convert ? String(n) : w
  }
  return out
}

/** Cifra singola preceduta da un'altra cifra singola ("1 8"): numero sospetto, non si tocca. */
const NOT_AFTER_LONE_DIGIT = '(?<![\\d.,])(?<!(?<![\\d.,])\\d\\s+)'

const UNIT_MM = new RegExp(`${NOT_AFTER_LONE_DIGIT}(\\d+(?:[.,]\\d+)?)\\s*(?:millimetri|millimetro)(?![\\p{L}])`, 'giu')
const UNIT_PCT = new RegExp(`${NOT_AFTER_LONE_DIGIT}(\\d+(?:[.,]\\d+)?)\\s*(?:per ?cento)(?![\\p{L}])`, 'giu')

/** Sistema parole dettate in una riga: numeri in lettere e unità di misura. */
export function normalizeLine(line: string): string {
  return spokenNumbers(line).replace(/(?<![ \t])[ \t]+([.,;:])/g, '$1').replace(UNIT_MM, '$1 mm').replace(UNIT_PCT, '$1%')
}

// ---------------------------------------------------------------- divisione in righe

/** Riempitivi iniziali. Mai le parole di correzione ("cioè", "anzi"…): quelle restano sempre (C5). */
const FILLER = /^(ehm+|ehi|allora|dunque|quindi|ok(ay)?|va bene|vabbè|vabbe|poi|e poi|inoltre|e|ecco|insomma)(?![\p{L}])[\s,:]*/iu

/** Toglie i riempitivi iniziali ("ehm allora …"), come fa la pulizia della riga. */
export function stripFillers(s: string): string {
  let t = s.replace(/^[\s,;:.]+/, '')
  for (let i = 0; i < 3; i++) t = t.replace(FILLER, '').replace(/^[\s,;:.]+/, '')
  return t
}

/** Parole-numero (non articoli), per riconoscere un valore detto a voce. */
const NUM_WORD = [...NUMBER_WORDS.keys()].filter((w) => w !== 'un' && w !== 'una').sort((a, b) => b.length - a.length)
  .map((w) => w.replace(/tre$/, 'tr[eé]')).join('|')
/**
 * "scusa" è una correzione solo se segue un valore breve ("scusa sul 26", "scusa, 4 mm", "scusa no", "scusa volevo dire"),
 * non una frase intera ("Scusa, la paziente riferisce dolore al 26": resta una frase normale, parole comprese).
 */
const SCUSA = `scusa(?![\\p{L}])(?=[\\s,:]*(?:\\d|(?:${NUM_WORD}|no|volevo|anzi|cioè|cioe)(?![\\p{L}])|(?:dente|denti|elemento|elementi|il|sul|al|del|dal|zona|sulla|alla)\\s+(?:\\d|(?:${NUM_WORD})(?![\\p{L}]))|[\\p{L}\\d]+(?:[\\s,]+[\\p{L}\\d]+){0,1}\\s*(?:[.;!?\\n]|$)))`

/** Negazioni e incertezze (C2) e correzioni (C5): dopo una di queste parole la frase non si spezza più. */
const GUARD_WORDS =
  /(?<![\p{L}])(?:non|nessun|nessuna|nessuno|senza|assente|assenti|assenza|nega|negativ\p{L}*|mai|né|no|niente|forse|sembra|sembrerebbe|probabil\p{L}*|possibil\p{L}*|sospett\p{L}*|dubbi\p{L}*|da confermare|da valutare|da verificare|anzi|aspetta|cioè|cioe|correggo|volevo dire)(?![\p{L}])/iu

const GUARD_SCUSA = new RegExp(`(?<![\\p{L}])${SCUSA}`, 'iu')
export const GUARD = { test: (s: string) => GUARD_WORDS.test(s) || GUARD_SCUSA.test(s) }

/** Una correzione detta ("anzi 4", "no aspetta, il 46") resta sulla riga del valore che corregge. */
const CORRECTION_START = new RegExp(`^[\\s,;:.]*(?:(?:anzi|no,?\\s+aspetta|aspetta|cioè|cioe|correggo|volevo dire)(?![\\p{L}])|${SCUSA})`, 'iu')

/** "ultrasuoni eseguiti, …": il participio dopo il nome si riferisce a quel nome, non apre una frase. */
const TRAILING_PARTICIPLE = /^\s*(?:eseguit|effettuat|applicat|consigliat|raccomandat|fatt)\p{L}*\s*(?:[,.;:]|$)/iu

export function startsWithCorrection(s: string): boolean {
  return CORRECTION_START.test(s) || CORRECTION_START.test(stripFillers(s))
}

/** "… e poi assente": la negazione dopo il nome riguarda il nome prima, non si separa. */
const POSTFIX_NEG = /^[\s,?:]*(?:(?:assente|assenti|negativ\p{L}*)(?![\p{L}])|no\s*[.,;!?]?\s*$)/iu

/** "… e poi non sul 26": la negazione senza un nome suo riguarda quello di prima. */
const ELLIPTIC_NEG = /^[\s,]*(?:non|no|né|mai)\s+(?:sul|sulla|sui|sugli|al|alla|ai|agli|a|in|nel|nella|nei|del|della|dal|dalla|per|su|\d)/iu

const CONNECTOR_SPLIT = /(?<!\s)\s*(?:,\s*)?(?<![\p{L}])(?:e poi|poi|inoltre|dopodich[eé]|dopo di che|successivamente)(?![\p{L}])\s*/giu
/** Dopo "e" o una virgola, una parola che apre una frase nuova va su una riga sua. */
const CUE_SPLIT = /(?:,\s*|(?<!\s)\s+e\s+)(?=(?:consigliat|raccomandat|applicat|eseguit|effettuat|rimotivat|istruit|spiegat|prossim|richiam|fissat|sanguinament|placca|tartaro|tasch)\p{L}*)/giu

/**
 * Dettatura senza punteggiatura ("abbondante allora la paziente riferisce… consigliato scovolino prossimo richiamo"):
 * si va a capo prima delle parole che aprono di solito una frase nuova, se la parola prima non le lega
 * ("presenza di placca", "ho fatto", "è stato applicato" restano interi).
 */
const SOFT_SPLIT = new RegExp(
  "(?<!(?<![\\p{L}])(?:di|del|della|dello|dei|delle|il|la|lo|le|gli|i|un|una|uno|al|alla|ai|da|dal|per|con|su|non|e|ed|è|ha|ho|hanno|viene|vengono|stato|stata|stati|molto|poco|senza|nessun|nessuna|ridotto|ridotta|prossimo|prossima|il|nel|nella))" +
    "(?<!\\s)\\s+(?=(?:allora|ehm|ho\\s+(?:fatto|eseguito|applicato|consigliato|spiegato)|(?:è|sono)\\s+stat[oaie]\\s|rimotivazion|(?:presenza|assenza)\\s+di\\s|consigliat|raccomandat|applicat|eseguit|effettuat|rimotivat|istruit|spiegat|prossim[oa]\\s+(?:richiamo|seduta|volta|controllo|appuntamento)|richiamo\\s+tra|fatt[oa]\\s+(?!di\\b)|(?:la|il)\\s+paziente|sanguinament|placca|tartaro|tasch[ae])[\\p{L}]*)",
  'giu',
)

type Cut = { start: number; end: number; connector: boolean }

/**
 * Divide una frase sui connettori e sulle parole che aprono una frase nuova, ma non:
 * dopo una negazione/incertezza/correzione nella stessa frase (C2, C5), prima di una correzione,
 * prima di una negazione ellittica ("e poi non sul 26"), fra "poi" e un numero.
 */
export function splitClause(s: string): string[] {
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
    // basta l'inizio di ciò che segue per i controlli sotto: niente tempo quadratico sulle note lunghe
    const after = s.slice(c.end, c.end + 200)
    const left = stripFillers(s.slice(last, c.start))
    // il pezzo a sinistra cresce finché non si taglia: con una negazione dentro, nessun taglio dopo è possibile
    if (GUARD.test(left)) break
    // "Sì, eseguita levigatura": una risposta breve all'inizio resta con la frase che segue
    if (ANSWER_ONLY.test(left) || /^scusa[\s,;:.!]*$/iu.test(left)) continue
    // "36 tasche 5 mm", "1. placca": un numero da solo non si stacca dalla frase che segue.
    if (!/\p{L}/u.test(left) && /\d/.test(left)) continue
    if (!/[\p{L}\d]/u.test(s.slice(c.end))) continue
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

/** Risposta breve dopo una domanda o un termine ("dolore? no", "allergia? da verificare", "sanguinamento: sì"). */
const ANSWER =
  '(?:no(?![\\p{L}])(?!\\s*,?\\s*aspetta)|sì(?![\\p{L}])|si(?=\\s*(?:[.,;:!?]|$))|assent[ei](?![\\p{L}])|present[ei](?![\\p{L}])|negativ\\p{L}*|positiv\\p{L}*|da (?:verificare|confermare|valutare)(?![\\p{L}]))'
export const ANSWER_START = new RegExp(`^\\s*${ANSWER}`, 'iu')
/** Un pezzo fatto solo di una risposta ("No.", "Assente"): non sta in piedi da solo, va con la frase prima. */
export const ANSWER_ONLY = new RegExp(`^[\\s,;:.?!]*${ANSWER}[\\s.,;:!?]*$`, 'iu')

/** Dopo una risposta breve senza virgola, una frase nuova: un verbo o una parola che apre di solito una frase. */
const CLAUSE_AFTER_ANSWER =
  /^\s+(?:(?:ho|ha|hanno|abbiamo|è|sono|viene|vengono)\s+(?:fatt|eseguit|effettuat|applicat|consigliat|spiegat|stat)|consigliat|raccomandat|applicat|eseguit|effettuat|rimotivat|istruit|spiegat|prossim[oa]\s|richiam|fissat|(?:la|il)\s+paziente|presenta|riferisce|lamenta)/iu

/** Dopo "risposta," anche un termine clinico apre una frase nuova ("allergie? no, placca abbondante"); "sì, al 16" no. */
const CLAUSE_AFTER_COMMA = new RegExp(`${CLAUSE_AFTER_ANSWER.source}|^\\s+(?:sanguinament|placca|tartaro|tasch[ae]|tasca|recession|carie|gengiv|igiene)`, 'iu')

/** "1) placca 2) tartaro": con almeno due segni "N)" nella riga, ogni voce va su una riga sua. */
const INLINE_MARK = /(?<![\p{L}\d])\d{1,2}\)/gu
const INLINE_LIST = /(?<=\S)\s+(?=\d{1,2}\)\s*\p{L})/gu

/**
 * Frasi della nota: si va a capo, si divide sui punti; una frase che comincia con una correzione, o che è
 * solo una risposta breve ("No."), si riattacca alla precedente lasciando il testo in mezzo com'era.
 * Una riga di testo libero si riattacca anche a una voce "- " di prima (riordino, poi altra dettatura, poi
 * riordino di nuovo: "anzi 6 mm" resta sulla voce "Tasca 5 mm"). Una voce "- " invece non si riattacca mai:
 * così rifare il riordino non cambia niente. Dopo "?" una risposta breve resta sulla riga della domanda.
 */
function sentences(text: string): string[] {
  const out: string[] = []
  for (const rawLine of spokenPunctuation(text).split('\n')) {
    if (isHeading(rawLine)) continue
    if (!rawLine.trim()) continue
    const bullet = BULLET.test(rawLine)
    const line = normalizeLine(rawLine.replace(/\*\*/g, '').replace(BULLET, ''))
    let last = 0
    let sep = '\n'
    const push = (piece: string, before: string) => {
      const canJoin = before !== '\n' || !bullet
      const bare = stripFillers(piece).replace(/^[\s?!]+/, '')
      const answer = ANSWER_START.exec(bare)
      // "No.", "e poi negativo", e anche "assente anzi placca" (risposta seguita da una correzione già riattaccata)
      const attach = startsWithCorrection(piece) || ANSWER_ONLY.test(bare) || (!!answer && startsWithCorrection(bare.slice(answer[0].length)))
      if (out.length && canJoin && attach && /[\p{L}\d]/u.test(stripFillers(out[out.length - 1]))) {
        out[out.length - 1] = out[out.length - 1].trimEnd() + (before === '\n' ? ' ' : before) + piece.trimStart()
      } else out.push(piece)
    }
    const breaks = [...line.matchAll(SENTENCE_END)].map((m) => ({ at: m.index ?? 0, text: m[0], list: false }))
    if ((line.match(INLINE_MARK) ?? []).length >= 2) {
      for (const m of line.matchAll(INLINE_LIST)) breaks.push({ at: m.index ?? 0, text: m[0], list: true })
    }
    breaks.sort((x, y) => x.at - y.at)
    for (const { at, text: brk, list } of breaks) {
      if (at < last) continue
      // una voce "N)" non si stacca dopo una negazione, un'incertezza o una correzione (C2, C5)
      if (list && GUARD.test(stripFillers(line.slice(last, at)))) continue
      if (last === 0 && LIST_NUMBER.test(line.slice(0, at))) continue
      const punct = brk.trim() || line[at - 1]
      const answer = punct === '?' ? ANSWER_START.exec(line.slice(at + brk.length, at + brk.length + 40)) : null
      if (answer) {
        // "dolore? no" resta insieme; quello che segue la risposta, se è una frase sua, va su una riga sua
        // ("dolore? no, consigliato spazzolino morbido", "allergie? no ha fatto air flow")
        const end = at + brk.length + answer[0].length
        const rest = line.slice(end, end + 200)
        const comma = /^\s*[,;]\s*/.exec(rest)
        const next = comma && CLAUSE_AFTER_COMMA.test(` ${rest.slice(comma[0].length)}`) ? comma : CLAUSE_AFTER_ANSWER.test(rest) ? /^\s*/.exec(rest) : null
        const tail = next ? rest.slice(next[0].length) : ''
        if (!next || !/[\p{L}\d]/u.test(tail) || startsWithCorrection(tail) || GUARD.test(tail.slice(0, 30).split(/[\s,]+/)[0] ?? '')) continue
        push(line.slice(last, end), sep)
        sep = next[0] || ' '
        last = end + next[0].length
        continue
      }
      push(line.slice(last, at), sep)
      sep = brk
      last = at + brk.length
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
  s = s.replace(/(?<![,;:.\s])[,;:.\s]+$/g, '').trim()
  if (!s) return ''
  return s.charAt(0).toLocaleUpperCase('it') + s.slice(1)
}

function isHeading(line: string): boolean {
  const t = fold(line.trim().replace(/\*\*/g, '').trim().replace(/:$/, '').trim())
  return Object.values(SECTION_TITLES).some((h) => fold(h) === t)
}

// ---------------------------------------------------------------- grassetto

/** Negazione che, nella stessa frase, entra nel grassetto del termine clinico ("**Nessun sanguinamento**"). */
const NEG_WORD = /^(?:non|nessun|nessuna|nessuno|senza|nega|assenza|niente|no|né)$/u
/**
 * Parole che possono stare fra la negazione e il termine senza cambiarne il soggetto: "non c'è", "non si osserva",
 * "assenza di", "non ci sono segni di", "non riferisce". Qualsiasi altra parola ("ma", "e", "con", "invece",
 * un altro nome o verbo) chiude la negazione: "non riferisce fastidio ma sanguinamento" → solo "sanguinamento".
 */
const NEG_BRIDGE = new Set(("di d' del della dello dei degli delle il lo la l' i gli le un una uno alcun alcuna alcuno al alla ai sul sulla " +
  "c'è ci vi è sono si stato stata stati state sembra sembrano sembrerebbe sembrerebbero esserci essere appare appaiono risulta risultano segno segni traccia tracce evidenza evidenze " +
  "osserva osservano osservo osservato osservata osservati osservate rileva rilevano rilevo rilevato rilevata rilevati rilevate " +
  "presenta presentano presente presenti evidenzia evidenziano evidente evidenti riferisce riferiscono riferito riferita lamenta lamentano").split(' '))
const NEG_WINDOW = 4
const COORD_PREP = new Set(['di', "d'", 'del', 'della', 'dello', 'dei', 'degli', 'delle'])
const NEG_STOP = new Set(['ma', 'però', 'pero', 'con', 'invece', 'mentre', 'anche', 'e', 'ed', 'o', 'oppure'])

/**
 * Dove comincia la negazione che governa il termine che inizia in `end`, cercando all'indietro fino a `from`:
 * al massimo NEG_WINDOW parole-ponte fra negazione e termine. -1 se il termine non è negato.
 */
export function negationStart(line: string, from: number, end: number, neg: RegExp = NEG_WORD): number {
  // bastano le ultime parole prima del termine (al massimo NEG_WINDOW parole-ponte, tutte corte): niente tempo
  // quadratico sulle righe lunghe. Una parola tagliata all'inizio del pezzo è oltre la finestra.
  from = Math.max(from, end - 160)
  const words = [...line.slice(from, end).matchAll(/[\p{L}]+(?:['’][\p{L}]*)?/gu)]
  const low = (k: number) => words[k][0].toLowerCase().replace(/’/g, "'")
  let bridges = 0
  let coordinated = false
  for (let k = words.length - 1; k >= 0; k--) {
    const w = low(k)
    if (neg.test(w)) return from + (words[k].index ?? 0)
    // "assenza di placca e di sanguinamento": "e" + preposizione ripetuta coordina sotto la stessa negazione
    // (una volta sola, al massimo tre parole in mezzo). "niente tartaro e sanguinamento" invece no.
    if ((w === 'e' || w === 'ed') && !coordinated && k + 1 < words.length && COORD_PREP.has(low(k + 1))) {
      coordinated = true
      let skipped = 0
      while (k - 1 >= 0 && skipped < 3 && !neg.test(low(k - 1)) && !NEG_BRIDGE.has(low(k - 1))) {
        if (NEG_STOP.has(low(k - 1))) return -1
        k--
        skipped++
      }
      if (skipped === 0) return -1
      continue
    }
    if (!NEG_BRIDGE.has(w) || ++bridges > NEG_WINDOW) return -1
  }
  return -1
}

/** Per ogni posizione, l'indice del primo carattere dopo l'ultima punteggiatura che chiude una frase prima di lì. */
function clauseStarts(line: string): Int32Array {
  const out = new Int32Array(line.length + 1)
  let start = 0
  for (let i = 0; i <= line.length; i++) {
    out[i] = start
    if (',;:.?!'.includes(line[i] ?? 'x')) start = i + 1
  }
  return out
}
/**
 * Negazione subito dopo il termine ("sanguinamento: no", "carie assente", "dolore? no"): entra anche lei nel
 * grassetto, così il termine evidenziato non sembra presente. Regola unica: il grassetto di un termine clinico
 * comprende sempre la sua negazione, prima o dopo.
 */
export const BOLD_NEG_AFTER = /^\s*[:?]?\s*(?:no(?!\s*,?\s*aspetta)|assente|assenti|negativ[oaie]|non presente|non presenti)(?![\p{L}])/iu

/** Le parole e i valori che saltano all'occhio vanno in grassetto. */
function embolden(line: string): string {
  const marks: [number, number][] = []
  // caratteri già in grassetto: controllo e segno in tempo lineare anche con migliaia di valori nella riga
  const taken = new Uint8Array(line.length)
  const free = (start: number, end: number) => !taken.subarray(start, end).includes(1)
  const mark = (start: number, end: number) => {
    taken.fill(1, start, end)
    marks.push([start, end])
  }
  const clause = clauseStarts(line)
  // segnali clinici importanti; se negati (negazione vicina, vedi negationStart), il grassetto parte dalla negazione.
  // La negazione prima si cerca solo dopo il termine precedente (e la sua negazione dopo): "non c'è sanguinamento
  // né suppurazione", "sanguinamento: no tasche 6 mm".
  let prevTermEnd = 0
  // confini di parola Unicode: con \b "mobilità" (finisce con una lettera accentata) non veniva mai trovata
  for (const m of line.matchAll(/(?<![\p{L}\d_])(?:sanguinamento|suppurazione|mobilità|tasche?|allergi[ae]\p{L}*|dolore|recessione|recessioni|forcazione|carie)(?![\p{L}\d_])/giu)) {
    let start = m.index ?? 0
    let end = start + m[0].length
    const neg = negationStart(line, Math.max(prevTermEnd, clause[start]), start)
    if (neg >= 0) start = neg
    const after = BOLD_NEG_AFTER.exec(line.slice(end, end + 30))
    if (after) end += after[0].length
    prevTermEnd = end
    if (free(start, end)) mark(start, end)
  }
  const add = (re: RegExp) => {
    for (const m of line.matchAll(re)) {
      const start = m.index ?? 0
      const end = start + m[0].length
      if (free(start, end)) mark(start, end)
    }
  }
  // valori: 5 mm, 30%, 6 mesi, 3-4 mm (non "1 8%": cifre staccate restano senza grassetto)
  add(new RegExp(`${NOT_AFTER_LONE_DIGIT}\\d+(?:[.,]\\d+)?(?:\\s*[-–/]\\s*\\d+(?:[.,]\\d+)?)?\\s*(?:mm|%|mesi|mese|settimane|settimana|giorni)(?![\\p{L}])`, 'giu'))
  // denti: "dente 36", "zona 46-47", "elementi 31 e 41" (non "dente 4 7")
  add(/\b(?:dente|denti|zona|elemento|elementi|sestante|quadrante)\s+\d{1,2}(?:\s*(?:[-–,]|e)\s*\d{1,2})*(?!\d|\s+\d)\b/giu)
  marks.sort((a, b) => a[0] - b[0])
  const out: string[] = []
  let last = 0
  for (const [a, b] of marks) {
    out.push(line.slice(last, a), '**', line.slice(a, b), '**')
    last = b
  }
  out.push(line.slice(last))
  return out.join('')
}

// ---------------------------------------------------------------- avvisi

export type TidyWarningKind = 'contraddizione' | 'correzione' | 'numero-sospetto' | 'dente-ambiguo' | 'incertezza'
/** Un dubbio da far controllare a chi scrive. Mai scritto nelle note. */
export type TidyWarning = { kind: TidyWarningKind; lines: string[]; message: string }

const W_CORRECTION = new RegExp(`(?<![a-z])(?:anzi|no,? aspetta|cioe|correggo|volevo dire)(?![a-z])|(?<![\\p{L}])${SCUSA}`, 'iu')
const W_UNCERTAIN = /(?<![a-z])(?:forse|sembra|sembrerebbe|probabil[a-z]*|possibil[a-z]*|sospett[a-z]*|dubbi[a-z]*|da confermare|da valutare|da verificare)(?![a-z])/
/** "sul 36, 5 mm", "16, 5 mm": dente e misura rimasti separati, o un decimale? (R01–R03) */
const W_SPLIT_DECIMAL = new RegExp(`(?<![\\d.,\\p{L}])(?:\\d{1,2}|${NUM_WORD}), (?:\\d|${NUM_WORD})(?![\\d.,\\p{L}])\\s*(?:mm|%)`, 'u')
/** "dente 4,5 mm": un decimale subito dopo "dente/elemento" (nessun dente ha un numero da 0 a 10, ma meglio controllare). */
const W_TOOTH_DECIMAL = /(?<![a-z])(?:dente|denti|elemento|elementi)\s+\d{1,2},\d/
const W_LONE_DIGITS = /(?<![\d.,])\d\s+\d(?![\d.,])/
const SMALL = '(?:uno|due|tre|quattro|cinque|sei|sette|otto|[1-8])'
const W_TOOTH = new RegExp(`(?<![a-z])(?:dente|denti|elemento|elementi|il|sul|al|del|dal|zona)\\s+${SMALL}\\s+${SMALL}(?![a-z\\d])`)
const C_NEG_WORD = /^(?:non|nessun|nessuna|nessuno|senza|assenza|nega|niente|mai|no|né)$/u
const C_NEG_AFTER = /(?<![a-z])(?:assente|assenti|no|negativ[a-z]*|non presenti?)(?![a-z])/
/** Ogni termine controllato, per fermare la ricerca della negazione dopo un termine al termine seguente. */
const ANY_TERM = /(?<![a-z])(?:sanguin|placca|tartar|carie|dolor|tasc[ah]|mobilita|suppura|sensibilit)/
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
  each('numero-sospetto', W_SPLIT_DECIMAL, 'Un numero e una misura separati da una virgola (per esempio “36, 5 mm”): controlla se sono un dente e una misura o un numero con la virgola.')
  each('numero-sospetto', W_TOOTH_DECIMAL, 'Un numero con la virgola subito dopo “dente” o “elemento”: controlla se è una misura o il numero del dente.')
  each('dente-ambiguo', W_TOOTH, 'Il numero del dente è detto cifra per cifra: controlla quale dente è.')

  for (const [name, re] of TERMS) {
    const neg: number[] = []
    const pos: number[] = []
    folded.forEach((l, i) => {
      let clause: Int32Array | undefined
      for (const m of l.matchAll(re)) {
        const at = m.index ?? 0
        clause ??= clauseStarts(l)
        const from = clause[at]
        // dopo il termine: fino alla punteggiatura o al termine seguente; ":" o "?" subito dopo non chiudono
        // ("sanguinamento: no", "dolore? no"). "Tartaro assente sanguinamento presente": l'assente è del tartaro.
        let rest = l.slice(at + m[0].length, at + m[0].length + 200).replace(/^\s*[:?]/, '')
        const to = rest.search(/[,;:.?!]/)
        if (to >= 0) rest = rest.slice(0, to)
        const next = rest.search(ANY_TERM)
        if (next >= 0) rest = rest.slice(0, next)
        // stessa negazione vicina del grassetto, sul testo con gli accenti ("non è", "non c'è") se le posizioni coincidono
        const src = lines[i].length === l.length ? lines[i] : l
        const negated = negationStart(src, from, at, C_NEG_WORD) >= 0 || C_NEG_AFTER.test(rest)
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
  const keys = new Set<string>()
  for (const sentence of sentences(text)) {
    for (const frag of splitClause(sentence)) {
      if (isHeading(frag)) continue
      const line = cleanFragment(frag)
      if (!line || !/[\p{L}\d]/u.test(line)) continue
      // Si toglie solo un doppione identico (C1): stesse parole, stessi numeri, stessa domanda.
      const key = fold(line).replace(/(\d)[.,](?=\d)/g, '$1d').replace(/[^a-z0-9%?]+/g, ' ').trim()
      if (keys.has(key)) continue
      keys.add(key)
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
