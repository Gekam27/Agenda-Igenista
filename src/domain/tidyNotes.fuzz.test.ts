/**
 * Fase 0 — prove a caso (seme fisso, deterministiche) sulle stesse invarianti dei casi della fixture:
 * idempotenza, nessuna parola o numero con unità persi, negazioni sulla stessa riga. Più alcuni casi limite
 * trovati così durante l'implementazione.
 */
import { describe, expect, it } from 'vitest'
import { tidyNotes, tidyNotesReport } from './tidyNotes'
import { spokenPunctuation } from './spokenPunctuation'
import { canonIn, canonOut, containsSeq, EXEMPT, missingTokens, negationSpans, numberUnits, sectionsOf, tokens } from './__fixtures__/caseTools'

const WORDS = ['né', 'assente', 'sembra', 'non ho fatto', '16', 'quattro', 'tra', 'mesi', '!', '?', 'ventitré', 'indice di placca', 'presenza di',
  'la paziente', 'ho fatto', 'è stato applicato', 'punto di contatto', 'in punto', 'non', 'placca', 'punto', 'di', 'anzi', '4', '5', 'mm', 'sul',
  'trentasei', 'e poi', 'tasche', 'sanguinamento', ',', '.', 'a capo', 'nessun', 'consigliato', 'eseguito', 'rimandato', 'prossima', 'uno', 'sei',
  'cinque', 'millimetri', 'per cento', '**', '- ', '\n', 'cioè', 'dente', 'forse', '1', '8', 'zona', '36', 'fatto', 'scovolino', 'no aspetta', 'il',
  'paziente', 'correggo', 'tartaro', 'richiamo', 'due punti',
  // revisione indipendente: risposte brevi, correzioni dopo le voci, decimali e denti, elenchi "N)", trattamenti saltati
  'virgola', ':', '1)', '2)', 'saltato', 'sì', 'non si è fatta', 'da verificare', '46', 'scusa', 'volevo dire', 'carie', 'presente', 'negativo',
  // revisione 2: negazione vicina nel grassetto, elenchi con "virgola", risposte brevi seguite da una frase
  'ma', 'con', 'mobilità', 'ha fatto', 'si osserva', 'segni di', 'dolore', 'allergie', 'niente', "c'è"]

function* randomNotes(count: number, seed: number) {
  let s = seed
  const r = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let k = 0; k < count; k++) {
    const n = 1 + Math.floor(r() * 20)
    yield Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ')
  }
}

describe('Sistema le note — prove a caso', () => {
  it('idempotente, senza perdite, negazioni intere (3000 note a caso)', () => {
    const bad: string[] = []
    for (const input of randomNotes(3000, 20261221)) {
      const out = tidyNotes(input)
      if (tidyNotes(out) !== out) bad.push(`idempotenza: ${JSON.stringify(input)}`)
      const missing = missingTokens(input, out)
      if (missing.length) bad.push(`perse ${missing.join(',')}: ${JSON.stringify(input)}`)
      const units = numberUnits(canonOut(out))
      // numero e unità su righe diverse non sono una coppia (UNIT_PAIR della fixture attraversa gli a capo)
      if (!canonIn(input).includes('\n') && numberUnits(canonIn(input)).some((p) => !units.includes(p))) bad.push(`unità: ${JSON.stringify(input)}`)
      const lines = out.split('\n').map((l) => tokens(canonOut(l)).filter((t) => !EXEMPT.has(t)))
      if (negationSpans(input).some((sp) => !lines.some((l) => containsSeq(l, sp)))) bad.push(`negazione: ${JSON.stringify(input)}`)
    }
    expect(bad.slice(0, 5)).toEqual([])
  }, 30_000)
})

describe('Sistema le note — casi limite trovati in implementazione', () => {
  it('un numero all’inizio della riga non si perde mai (potrebbe essere un dente)', () => {
    expect(sectionsOf(tidyNotes('1. Placca abbondante\n36. tasca di 5 mm'))).toEqual({ quadro: ['1. Placca abbondante', '36. tasca di 5 mm'] })
    expect(tidyNotes('4 punto anzi virgola non')).toContain('4')
  })

  it('"16 virgola 26" sono due denti, non un decimale; "quattro virgola cinque millimetri" sì', () => {
    expect(sectionsOf(tidyNotes('sanguinamento sul 16 virgola 26'))).toEqual({ quadro: ['Sanguinamento sul 16, 26'] })
    expect(sectionsOf(tidyNotes('tasca di quattro virgola cinque millimetri'))).toEqual({ quadro: ['Tasca di 4,5 mm'] })
  })

  it('una correzione a capo resta sulla riga del valore, e il riordino resta stabile', () => {
    const out = tidyNotes('tasca di 5 mm sul 36\nanzi 4')
    expect(sectionsOf(out)).toEqual({ quadro: ['Tasca di 5 mm sul 36 anzi 4'] })
    expect(tidyNotes(out)).toBe(out)
    expect(tidyNotesReport('tasca di 5 mm sul 36\nanzi 4').warnings.map((w) => w.kind)).toContain('correzione')
  })

  it('"… e poi assente": la negazione dopo il nome non si separa dal nome', () => {
    expect(sectionsOf(tidyNotes('placca scarsa sanguinamento e poi assente'))).toEqual({ quadro: ['Placca scarsa', 'Sanguinamento e poi assente'] })
  })

  it('una lista a voci già sistemata non si riattacca con le correzioni fra una voce e l’altra', () => {
    const tidy = '**Quadro clinico**\n- Placca\n- Anzi tartaro'
    expect(tidyNotes(tidy)).toBe(tidy)
  })
})

describe('Sistema le note — tempi lineari (revisione: 20 000 spazi richiedevano ~2 s)', () => {
  const MIX = ' ,.?:;\t\na1-*eè)'
  const inputs: [string, string][] = [
    ['20 000 spazi', `placca${' '.repeat(20_000)}tartaro`],
    ['20 000 spazi prima di "a capo"', `placca${' '.repeat(20_000)}x a capo y`],
    ['20 000 spazi prima di punteggiatura', `placca${' '.repeat(20_000)}, e poi.`],
    ['spazi e tab alternati', `a${' \t'.repeat(10_000)},`],
    ['20 000 caratteri misti', Array.from({ length: 20_000 }, (_, i) => MIX[(i * 7919) % MIX.length]).join('')],
    ['20 000 caratteri di parole dettate', [...randomNotes(400, 7)].join(' ').slice(0, 20_000)],
    ['molte parole-numero', 'trentasei virgola cinque millimetri sul quarantasei '.repeat(400)],
  ]
  it.each(inputs)('%s: meno di 300 ms', (_name, input) => {
    const t = performance.now()
    tidyNotesReport(input)
    spokenPunctuation(input)
    expect(performance.now() - t).toBeLessThan(300)
  })
})

describe('Sistema le note — tempi lineari su 220 000 caratteri (revisione 2: "dolore? no " ×20 000 richiedeva ~11 s)', () => {
  const fill = (unit: string) => unit.repeat(Math.ceil(220_000 / unit.length)).slice(0, 220_000)
  const inputs: [string, string][] = [
    ['"dolore? no " ripetuto', fill('dolore? no ')],
    ['"dente 1 " ripetuto', fill('dente 1 ')],
    ['"non placca " ripetuto', fill('non placca ')],
    ['"mobilità " ripetuto', fill('mobilità ')],
    ['negazione lontana ripetuta', fill('non riferisce fastidio ma sanguinamento al 16 ')],
    ['elenchi con "virgola"', fill('tasche quattro virgola cinque virgola sei millimetri ')],
    ['risposte seguite da una frase', fill('dolore? no, consigliato spazzolino ')],
    ['30 000 righe tutte diverse', Array.from({ length: 30_000 }, (_, i) => `placca ${i}. `).join('').slice(0, 220_000)],
  ]
  it.each(inputs)('%s: meno di 1 s', (_name, input) => {
    expect(input.length).toBe(220_000)
    const t = performance.now()
    tidyNotesReport(input)
    spokenPunctuation(input)
    expect(performance.now() - t).toBeLessThan(1000)
  })
})
