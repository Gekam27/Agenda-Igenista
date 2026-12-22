/**
 * In poltrona v2, Fase 3 — classificazione a punteggio di una voce clinica (architettura §5.4, agente 2 §5.4).
 *
 * Non "vince la prima regola": ogni sezione somma i pesi dei suoi indizi; se il punteggio migliore è troppo basso o
 * pari a un altro, la voce va in `da_classificare` (mai indovinare). La negazione cambia la sezione: una prestazione
 * negata o rimandata non è mai in `prestazioni`. Lavora sul testo piegato (minuscole, senza accenti).
 */
import { foldText } from '../../spokenPunctuation'
import { NOT_DONE } from '../../tidyNotes'
import type { ClinicalSection } from './types'

type Cue = [RegExp, number]

const B = '(?<![a-z])'

/** Indizi per sezione. Pesi: 3 = indizio forte, 2 = medio, 1 = debole. */
const CUES: Record<Exclude<ClinicalSection, 'da_classificare'>, Cue[]> = {
  prestazioni: [
    [new RegExp(`${B}(?:eseguit|effettuat|praticat|svolt)`), 3],
    [new RegExp(`${B}(?:ho|abbiamo|e stat[oaie]|sono stat[oaie]) (?:fatt|applicat|rimoss|eseguit|effettuat)`), 3],
    [new RegExp(`${B}(?:detartras|ablazion|levigatur|scaling|root planing|curettag|lucidatur|air ?polish|air ?flow|glicina|eritritolo|ultrasuon|profilassi|fluoroprofilassi|sigillatur|sbiancament|anestesi|irrigazion|gbt|desensibilizz|rimozione (?:del )?tartaro|igiene professionale|seduta di igiene)`), 3],
    [new RegExp(`${B}(?:applicat|fluor|clorexidina)`), 1],
    [new RegExp(`${B}fatt[oa] (?!notare|presente)`), 1],
  ],
  osservazioni: [
    [new RegExp(`${B}(?:placca|tartaro|sanguin|bop|tasc[ah]|sondaggio|gengiv|infiamm|edem|eritem|recession|mobilit|pigment|macchi|discromi|carie|alitosi|forcazion|suppura|essudat|riassorbiment|abrasion|erosion|usura|faccette|lesion|xerostomi|punto bianco|punti bianchi|ipertrofi|retrazion|otturazion|corona|impiant|protesi|apparecchio)`), 2],
    [new RegExp(`${B}(?:presenta|si osserva|si nota|si notano|osservat|rilev|evidenzi|visibil|present[ei])`), 2],
    [new RegExp(`${B}igiene (?:orale )?(?:scarsa|discreta|buona|ottima|insufficiente|sufficiente|migliorat|peggiorat|carente)`), 3],
    [new RegExp(`${B}(?:allergi|anamnesi|farmac|terapia|anticoagul|diabet|ipertens|gravidanza|cardiopat)`), 2],
  ],
  riferito: [
    [new RegExp(`${B}(?:riferisce|riferita|riferito|lamenta|racconta|segnala|dice di|dice che|afferma|ammette|nega|rifiuta|preferisce|chiede)`), 3],
    [new RegExp(`${B}(?:sensibilit|ipersensibilit|dolore|fastidio|bruciore|dolent)`), 2],
    [new RegExp(`${B}(?:fuma|fumatore|fumatrice|sigarett)`), 2],
    // abitudine domiciliare detta come fatto ("non usa lo scovolino", "usa il filo una volta a settimana")
    [new RegExp(`${B}(?:usa|utilizza|adopera|spazzola|si lava)(?![a-z])`), 2],
  ],
  indici: [
    [new RegExp(`${B}(?:indice|indici|fmps|fmbs|psr|bop|pi) (?:di |del |della )?(?:placca|sanguinamento|plaque|bleeding|\\d)`), 3],
    [new RegExp(`${B}(?:fmps|fmbs|psr)(?![a-z])`), 3],
    [/\d\s*(?:%|per ?cento|percento)/, 2],
    [new RegExp(`${B}(?:placca|sanguinamento|bop) (?:di |del )?\\d+(?:[.,]\\d+)?(?!\\s*(?:mm|millimetr))`), 3],
    [/\d\s*(?:mm|millimetr)/, 2],
    [new RegExp(`${B}(?:profondita|misura|misurazion|sondaggio|tasc[ah]|recession)`), 1],
  ],
  domiciliari: [
    [new RegExp(`${B}(?:consigliat|consiglio|raccomandat|istruit|istruzion|spiegat|mostrat|insegnat|suggerit|rimotivat|motivat|indicat[oa] (?:al|alla|l'uso)|prescritt|fatto notare|spiegato)`), 3],
    [new RegExp(`${B}(?:usare|utilizzare|evitare|smettere|ridurre|continuare|insistere|aumentare|passare|cambiare)(?![a-z])`), 2],
    [new RegExp(`${B}(?:scovolin|filo|spazzolin|collutori|dentifric|idropulsor|igiene domiciliare|tecnica di spazzolamento|gel|mousse)`), 1],
  ],
  monitorare: [
    [new RegExp(`${B}(?:controllare|ricontrollare|rivalutare|rivedere|monitorare|tenere sotto controllo|verificare|da ricontrollare|da rivalutare|da rivedere|da monitorare|da controllare|tenere d'occhio)`), 3],
    [new RegExp(`${B}(?:prossima seduta|prossima volta|prossimo appuntamento|prossimo controllo|alla prossima|la prossima)`), 2],
    [new RegExp(`${B}(?:rimandat|rinviat|posticipat|da fare)`), 2],
  ],
  richiamo: [
    [new RegExp(`${B}(?:richiam)`), 4],
    [new RegExp(`${B}(?:controllo|rivederl[oa]|rivederci|appuntamento|tornare|ritorno) (?:tra|fra|a|dopo) (?:\\d+|un|una|[a-z]+) (?:mes|settiman|ann|giorn)`), 3],
  ],
}

/** Titolo dettato a inizio voce ("Prestazioni: …"): ha la precedenza. */
const HEADINGS: [RegExp, ClinicalSection][] = [
  [/^\s*(?:prestazioni|trattamento|trattamenti|eseguito)\s*:/, 'prestazioni'],
  [/^\s*(?:osservazioni|quadro clinico|esame obiettivo)\s*:/, 'osservazioni'],
  [/^\s*(?:riferito|anamnesi|il paziente riferisce)\s*:/, 'riferito'],
  [/^\s*(?:indici|indice|misurazioni)\s*:/, 'indici'],
  [/^\s*(?:consigli|indicazioni|domiciliari|a casa)\s*:/, 'domiciliari'],
  [/^\s*(?:da monitorare|monitorare|prossima volta|promemoria)\s*:/, 'monitorare'],
  [/^\s*(?:richiamo)\s*:/, 'richiamo'],
]

export interface Classification {
  section: ClinicalSection
  /** Punteggi per sezione (solo > 0). */
  scores: Partial<Record<ClinicalSection, number>>
  /** Prestazione negata, rimandata o rifiutata. */
  notDone: boolean
  /** true se nessun indizio (→ da_classificare con flag non_classificato). */
  unclassified: boolean
  /** Sezioni pari merito (→ da_classificare con flag ambiguo). */
  tie?: ClinicalSection[]
}

/** Punteggio minimo per assegnare una sezione. */
const MIN_SCORE = 2

/** Classifica il testo ORIGINALE di una voce clinica. */
export function classifyClinical(text: string): Classification {
  const t = foldText(text)
  for (const [re, section] of HEADINGS) if (re.test(t)) return { section, scores: { [section]: 99 }, notDone: false, unclassified: false }
  const scores: Partial<Record<ClinicalSection, number>> = {}
  for (const [section, cues] of Object.entries(CUES) as [ClinicalSection, Cue[]][]) {
    let s = 0
    for (const [re, w] of cues) if (re.test(t)) s += w
    if (s > 0) scores[section] = s
  }
  const notDone = NOT_DONE.test(t)
  // C4: un trattamento non fatto non è mai una prestazione effettuata; rimandato = da monitorare.
  if (notDone) {
    delete scores.prestazioni
    if (/(?<![a-z])(?:rimandat|rinviat|posticipat|da fare)/.test(t)) scores.monitorare = (scores.monitorare ?? 0) + 3
    else if (!scores.riferito || scores.riferito < 3) scores.osservazioni = (scores.osservazioni ?? 0) + 2
  }
  // "Richiamo tra quattro mesi": la durata non è una misurazione
  if (scores.richiamo && scores.indici && !/(?:%|per ?cento|mm|millimetr)/.test(t)) delete scores.indici
  // "indice di placca 18%": le parole cliniche (placca) non ne fanno un'osservazione
  if ((scores.indici ?? 0) >= 3 && scores.osservazioni && scores.osservazioni <= 3) delete scores.osservazioni
  // "tasca di 6 mm sul 36": misura → indici e misurazioni
  if (scores.indici && scores.osservazioni && /\d\s*(?:mm|millimetr|%|per ?cento)/.test(t) && !scores.prestazioni) {
    scores.indici += 1
  }
  // "controllo tra un mese sul 36": con un dente è un elemento da monitorare, non il richiamo
  if (scores.richiamo && !/(?<![a-z])richiam/.test(t) && /(?<![a-z])(?:sul|il|dente|elemento|zona) \S+/.test(t) && /\d{2}|trenta|quaranta|venti|dici/.test(t)) {
    scores.monitorare = (scores.monitorare ?? 0) + scores.richiamo
    delete scores.richiamo
  }
  // un consiglio dato ("consigliato scovolino") non è un'abitudine riferita
  if ((scores.domiciliari ?? 0) >= 3 && scores.riferito && scores.riferito <= 2) delete scores.riferito
  // "non usa lo scovolino": abitudine (riferito), non indicazione domiciliare
  if (scores.riferito && scores.domiciliari && scores.domiciliari < 3) delete scores.domiciliari
  // il paziente riferisce dolore / sensibilità: riferito prevale sulle parole cliniche generiche
  if ((scores.riferito ?? 0) >= 3 && scores.osservazioni && scores.osservazioni <= 2) delete scores.osservazioni
  const ranked = (Object.entries(scores) as [ClinicalSection, number][]).sort((a, b) => b[1] - a[1])
  if (!ranked.length || ranked[0][1] < MIN_SCORE) {
    return { section: 'da_classificare', scores, notDone, unclassified: ranked.length === 0 || ranked[0][1] < MIN_SCORE }
  }
  if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) {
    const tie = ranked.filter(([, s]) => s === ranked[0][1]).map(([k]) => k)
    return { section: 'da_classificare', scores, notDone, unclassified: false, tie }
  }
  return { section: ranked[0][0], scores, notDone, unclassified: false }
}
