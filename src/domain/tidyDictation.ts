import { numberValue, spokenPunctuation } from './spokenPunctuation'

// Spostato da src/ui/useDictation.ts (Fase 1): puro, senza DOM, usato dal controller di dettatura
// (src/domain/chair/dictation.ts). src/ui/useDictation.ts lo riesporta per i vecchi import.

/**
 * Punteggiatura detta a voce: "punto", "virgola", "due punti", "a capo". Le parole restano parole
 * quando fanno parte della frase ("punto di contatto", "due punti di sanguinamento", "in punto"),
 * e "quattro virgola cinque" diventa "4,5": stessa regola di "Sistema le note" (src/domain/spokenPunctuation).
 */
export function tidyDictation(text: string): string {
  // Un decimale può arrivare diviso fra due risultati finali ("tasca quattro virgola" + "cinque millimetri"):
  // "virgola" in fondo dopo un numero, o all'inizio prima di un numero, resta parola, così il riordino
  // delle note, che vede i pezzi uniti, può ancora formare "4,5 mm".
  let body = text
  let head = ''
  let tail = ''
  const t = /(?<![\p{L}\d])(\d+|\p{L}+)\s+virgola\s*$/iu.exec(body.slice(-80))
  if (t && numberValue(t[1]) !== undefined) {
    body = body.slice(0, body.length - t[0].length + t[1].length)
    tail = ' virgola'
  }
  const h = /^\s*virgola\s+(\d+|\p{L}+)(?![\p{L}\d])/iu.exec(body.slice(0, 80))
  if (h && numberValue(h[1]) !== undefined) {
    body = body.slice(h[0].length - h[1].length)
    head = 'virgola '
  }
  const out = spokenPunctuation(body)
    .replace(/(?<!\s)\s+([.,;:])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .trim()
  const cased = out.replace(/(^|[.\n]\s*)([a-zà-ù])/g, (all, p: string, c: string, at: number) => (head && at === 0 ? all : p + c.toUpperCase()))
  return head + cased + tail
}
