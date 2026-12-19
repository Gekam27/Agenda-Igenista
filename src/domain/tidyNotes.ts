/**
 * "Sistema le note": riordina le note della seduta (dettatura + frasi rapide)
 * in sezioni con elenchi puntati e valori in grassetto.
 *
 * Tutto avviene sul telefono, con regole fisse: nessuna AI, niente esce dal
 * dispositivo. Il risultato è testo semplice con un markdown minimo:
 *   **Titolo sezione**
 *   - voce con **5 mm** in grassetto
 * Rieseguire la funzione sul suo stesso risultato non cambia niente.
 */

export type NoteSection = 'quadro' | 'trattamento' | 'consigli' | 'prossima' | 'altro'

export const SECTION_TITLES: Record<NoteSection, string> = {
  quadro: 'Quadro clinico',
  trattamento: 'Trattamento eseguito',
  consigli: 'Consigli al paziente',
  prossima: 'Prossima volta',
  altro: 'Altre note',
}

const ORDER: NoteSection[] = ['quadro', 'trattamento', 'consigli', 'prossima', 'altro']

/** Regole in ordine di priorità: vince la prima che riconosce la frase. */
const RULES: [NoteSection, RegExp][] = [
  ['prossima', /\b(prossim[aoie]|richiam|rivaluta|ricontroll|rivedere|da rivedere|controllo tra|tra \d+ (mesi|settimane|giorni)|appuntamento|fissat[oa]|programmat[oa])/],
  ['consigli', /\b(consigli|raccomandat|rimotiva|motivat|istruit|istruzion|spiegat|mostrat[oa] (la )?tecnica|insegnat|suggerit|evitare|smettere|ridurre)/],
  ['trattamento', /\b(eseguit|effettuat|fatt[oa] |applicat|somministrat|rimoss|ultrasuon|curett|air ?polish|air ?flow|glicina|eritritolo|levigatur|scaling|root planing|lucidatur|spazzolin[oa] professional|detartras|ablazion|profilassi|fluor|sigillatur|sbiancament|anestesi|irrigazion|clorexidina in tasca|gbt|desensibilizzant)/],
  ['quadro', /\b(placca|tartaro|sangu|bop|tasch|sondaggio|pd\b|gengiv|infiamm|edem|recession|mobilit|ipersensib|sensibilit|pigment|macchi|discromi|carie|alitosi|forcazion|suppurazion|essudat|riassorbiment|abrasion|erosion|usura|bruxismo|afte|lesion|xerostomia|igiene (scarsa|discreta|buona|ottima|insufficiente|migliorat|peggiorat)|dolore|fastidio|lamenta|riferisce|paziente)/],
  ['consigli', /\b(scovolin|filo|spazzolin|collutori|dentifrici|idropulsor|igiene domiciliare|tecnica di spazzolamento)/],
]

export function classify(line: string): NoteSection {
  const t = fold(line)
  for (const [section, re] of RULES) if (re.test(t)) return section
  return 'altro'
}

/** Minuscole senza accenti, per confronti e riconoscimento. */
function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, "'")
}

const NUMBERS: Record<string, string> = {
  uno: '1', un: '1', una: '1', due: '2', tre: '3', quattro: '4', cinque: '5', sei: '6', sette: '7',
  otto: '8', nove: '9', dieci: '10', undici: '11', dodici: '12', quindici: '15', venti: '20', trenta: '30',
}
const NUM_WORD = Object.keys(NUMBERS).join('|')

/** Sistema parole dettate: punteggiatura detta a voce, unità di misura, numeri in lettere. */
function normalizeSpoken(text: string): string {
  let t = text.replace(/\r\n?/g, '\n')
  t = t.replace(/\s*\b(a capo|nuova riga|nuovo paragrafo)\b\s*/gi, '\n')
  t = t.replace(/\s*\b(punto e virgola)\b\s*/gi, '; ')
  t = t.replace(/\s*\bpunto\b(?!\s+(di|d'|bianco|nero|contatto))\s*/gi, '. ')
  t = t.replace(/\s*\bvirgola\b\s*/gi, ', ')
  t = t.replace(/\s*\bdue punti\b\s*/gi, ': ')
  t = t.replace(new RegExp(`\\b(${NUM_WORD})\\s+(millimetri|mm|mesi|settimane|giorni|per ?cento)\\b`, 'gi'), (_, n: string, u: string) => `${NUMBERS[n.toLowerCase()]} ${u}`)
  t = t.replace(/(\d+(?:[.,]\d+)?)\s*(millimetri|millimetro)\b/gi, '$1 mm')
  t = t.replace(/(\d+(?:[.,]\d+)?)\s*(per ?cento)\b/gi, '$1%')
  return t
}

const FILLER = /^(ehm+|ehi|allora|dunque|quindi|ok(ay)?|va bene|vabbè|vabbe|poi|e poi|inoltre|e|anche|ecco|niente|cioè|insomma)\b[\s,:]*/i
const CONNECTOR_SPLIT = /\s*(?:,\s*)?\b(?:e poi|poi|inoltre|dopodich[eé]|dopo di che|successivamente)\b\s*/gi
/** Dopo "e" o una virgola, una parola che apre una frase nuova va su una riga sua. */
const CUE_SPLIT = /(?:,\s*|\s+e\s+)(?=(?:consigliat|raccomandat|applicat|eseguit|effettuat|rimotivat|istruit|spiegat|prossim|richiam|fissat|sanguinament|placca|tartaro|tasch)\w*)/gi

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

function splitFragments(text: string): string[] {
  return text
    .split('\n')
    .filter((l) => !isHeading(l))
    .join('\n')
    .split(/\n|(?<=[.;!?])\s+|(?<=[a-zàèéìòù%)])\.(?=[A-ZÀÈÉÌÒÙ])/)
    .flatMap((p) => p.split(CONNECTOR_SPLIT))
    .flatMap((p) => p.split(CUE_SPLIT))
    .flatMap((p) => p.split(SOFT_SPLIT))
}

function cleanFragment(raw: string): string {
  let s = raw
    .replace(/\*\*/g, '')
    .replace(/^\s*(?:[-–—•·*]|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  for (let i = 0; i < 3; i++) s = s.replace(FILLER, '').trim()
  s = s.replace(/^[,;:.\s]+|[,;:.\s]+$/g, '').trim()
  if (!s) return ''
  return s.charAt(0).toLocaleUpperCase('it') + s.slice(1)
}

function isHeading(line: string): boolean {
  const t = fold(line.replace(/\*\*|:$/g, '').trim())
  return Object.values(SECTION_TITLES).some((h) => fold(h) === t)
}

/** Le parole e i valori che saltano all'occhio vanno in grassetto. */
function embolden(line: string): string {
  const marks: [number, number][] = []
  const add = (re: RegExp) => {
    for (const m of line.matchAll(re)) {
      const start = m.index ?? 0
      const end = start + m[0].length
      if (!marks.some(([a, b]) => start < b && end > a)) marks.push([start, end])
    }
  }
  // valori: 5 mm, 30%, 6 mesi, 3-4 mm
  add(/\d+(?:[.,]\d+)?(?:\s*[-–/]\s*\d+(?:[.,]\d+)?)?\s*(?:mm|%|mesi|mese|settimane|settimana|giorni)(?![\p{L}])/giu)
  // denti: "dente 36", "zona 46-47", "elementi 31 e 41"
  add(/\b(?:dente|denti|zona|elemento|elementi|sestante|quadrante)\s+\d{1,2}(?:\s*(?:[-–,]|e)\s*\d{1,2})*\b/giu)
  // segnali clinici importanti
  add(/\b(?:sanguinamento|suppurazione|mobilità|tasche?|allergi[ae]\w*|dolore|recessione|recessioni|forcazione|carie)\b/giu)
  marks.sort((a, b) => b[0] - a[0])
  let out = line
  for (const [a, b] of marks) out = `${out.slice(0, a)}**${out.slice(a, b)}**${out.slice(b)}`
  return out
}

/** Riordina le note. Restituisce '' se non c'è niente da sistemare. */
export function tidyNotes(text: string): string {
  if (!text.trim()) return ''
  const seen: { key: string; line: string; section: NoteSection }[] = []
  for (const frag of splitFragments(normalizeSpoken(text))) {
    if (isHeading(frag)) continue
    const line = cleanFragment(frag)
    if (!line || !/[\p{L}\d]/u.test(line)) continue
    const key = fold(line).replace(/[^a-z0-9%]+/g, ' ').trim()
    // Doppioni (anche "placca" già contenuta in "placca interprossimale abbondante").
    const dup = seen.findIndex((s) => s.key === key || (key.length >= 4 && s.key.includes(key)) || (s.key.length >= 4 && key.includes(s.key)))
    if (dup >= 0) {
      if (key.length > seen[dup].key.length) seen[dup] = { key, line, section: classify(line) }
      continue
    }
    seen.push({ key, line, section: classify(line) })
  }
  if (!seen.length) return ''
  const blocks: string[] = []
  for (const section of ORDER) {
    const lines = seen.filter((s) => s.section === section)
    if (!lines.length) continue
    blocks.push([`**${SECTION_TITLES[section]}**`, ...lines.map((s) => `- ${embolden(s.line)}`)].join('\n'))
  }
  return blocks.join('\n\n')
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
