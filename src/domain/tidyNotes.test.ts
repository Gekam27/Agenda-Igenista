import { describe, expect, it } from 'vitest'
import { classify, looksTidy, notesAsText, parseNotes, plainNotes, tidyNotes } from './tidyNotes'

const PASTONE =
  'Placca interprossimale abbondante.\nSanguinamento al sondaggio\nallora ehm la paziente riferisce sensibilità al freddo virgola tasche di cinque millimetri zona 36 e poi ' +
  'ho fatto ultrasuoni e curette punto applicato fluoro e consigliato scovolino a capo Consigliato scovolino\nprossimo richiamo tra 4 mesi, placca'

describe('tidyNotes', () => {
  const out = tidyNotes(PASTONE)

  it('mette le frasi nelle sezioni giuste, in ordine', () => {
    expect(out).toBe([
      '**Quadro clinico**',
      '- Placca interprossimale abbondante',
      '- **Sanguinamento** al sondaggio',
      '- La paziente riferisce sensibilità al freddo',
      '- **Tasche** di **5 mm** **zona 36**',
      // Fase0-impl: C1 — "placca" detto in fondo non è identico a "Placca interprossimale abbondante":
      // prima veniva assorbito dal doppione per sottostringa (perdita silenziosa), ora resta.
      '- Placca',
      '',
      '**Trattamento eseguito**',
      '- Ho fatto ultrasuoni e curette',
      '- Applicato fluoro',
      '',
      '**Consigli al paziente**',
      '- Consigliato scovolino',
      '',
      '**Prossima volta**',
      '- Prossimo richiamo tra **4 mesi**',
    ].join('\n'))
  })

  it('rifarlo sul risultato non cambia niente', () => {
    expect(tidyNotes(out)).toBe(out)
  })

  it('testo vuoto resta vuoto', () => {
    expect(tidyNotes('  \n ')).toBe('')
    expect(tidyNotes('ehm, allora.')).toBe('')
  })

  it('le frasi rapide predefinite finiscono nella sezione attesa', () => {
    expect(classify('Tartaro sopragengivale linguale inferiori')).toBe('quadro')
    expect(classify('Ipersensibilità dentinale')).toBe('quadro')
    expect(classify('Pigmentazioni da fumo/caffè')).toBe('quadro')
    expect(classify('Rimotivazione all’igiene domiciliare')).toBe('consigli')
    expect(classify('Consigliato spazzolino elettrico')).toBe('consigli')
    expect(classify('Consigliato filo interdentale')).toBe('consigli')
    expect(classify('Air polishing')).toBe('trattamento')
    expect(classify('Ultrasuoni e curette')).toBe('trattamento')
    expect(classify('Rivedere tra 3 mesi')).toBe('prossima')
    expect(classify('Porta un apparecchio')).toBe('altro')
  })

  it('una nota già ordinata a mano con titoli viene riconosciuta', () => {
    expect(looksTidy(out)).toBe(true)
    expect(looksTidy('solo testo')).toBe(false)
  })
})

describe('parseNotes / plainNotes', () => {
  it('riconosce titoli, voci e grassetto senza HTML', () => {
    expect(parseNotes('**Quadro clinico**\n- Tasche **5 mm**\nriga <b>x</b>')).toEqual([
      { kind: 'heading', text: 'Quadro clinico' },
      { kind: 'item', parts: [{ text: 'Tasche ', bold: false }, { text: '5 mm', bold: true }] },
      { kind: 'text', parts: [{ text: 'riga <b>x</b>', bold: false }] },
    ])
  })
  it('toglie i segni per i testi semplici', () => {
    expect(plainNotes('**Quadro**\n- Tasche **5 mm**')).toBe('Quadro\n• Tasche 5 mm')
  })
})

describe('notesAsText', () => {
  it('una riga scorrevole per voce e AI', () => {
    expect(notesAsText('**Quadro clinico**\n- Tasche **5 mm**\n- Placca\n\n**Consigli al paziente**\n- Scovolino')).toBe(
      'Quadro clinico: Tasche 5 mm; Placca. Consigli al paziente: Scovolino.',
    )
    expect(notesAsText('testo libero')).toBe('testo libero')
  })
})

describe('dettatura senza punteggiatura', () => {
  it('va a capo prima delle parole che aprono una frase nuova', () => {
    const out = tidyNotes(
      'Placca interprossimale abbondante allora la paziente riferisce sensibilità al freddo tasche di 5 mm zona 36 ho fatto ultrasuoni e curette ' +
        'Rimotivazione all’igiene domiciliare consigliato scovolino prossimo richiamo tra 4 mesi presenza di placca è stato applicato fluoro',
    )
    expect(out).toBe([
      '**Quadro clinico**',
      '- Placca interprossimale abbondante',
      '- La paziente riferisce sensibilità al freddo',
      '- **Tasche** di **5 mm** **zona 36**',
      '- Presenza di placca',
      '',
      '**Trattamento eseguito**',
      '- Ho fatto ultrasuoni e curette',
      '- È stato applicato fluoro',
      '',
      '**Consigli al paziente**',
      '- Rimotivazione all’igiene domiciliare',
      '- Consigliato scovolino',
      '',
      '**Prossima volta**',
      '- Prossimo richiamo tra **4 mesi**',
    ].join('\n'))
  })
})
