/**
 * Fase 0 — dettatura: casi della fixture src/domain/__fixtures__/tidyNotes-cases.json che riguardano
 * tidyDictation (contratto §4: "punto", "due punti", "virgola" solo quando sono comandi) e il percorso
 * reale della dettatura, tidyNotes(tidyDictation(x)): nessuna parola o numero con unità persi.
 */
import { describe, expect, it } from 'vitest'
import { tidyDictation } from './useDictation'
import { tidyNotes } from '../domain/tidyNotes'
import { canonIn, canonOut, CASES, missingTokens, numberUnits, plainOf, sectionsOf } from '../domain/__fixtures__/caseTools'

describe('tidyDictation — risultati espliciti', () => {
  for (const c of CASES.filter((c) => c.expect.dictation !== undefined)) {
    it(`${c.id}: ${c.input}`, () => expect(tidyDictation(c.input)).toBe(c.expect.dictation))
  }
  for (const c of CASES.filter((c) => c.expect.dictatedMustContain)) {
    it(`${c.id}: dettatura → note contiene ${c.expect.dictatedMustContain!.join(', ')}`, () => {
      const out = plainOf(tidyNotes(tidyDictation(c.input)))
      for (const s of c.expect.dictatedMustContain!) expect(out).toContain(s)
    })
  }
  // La pagina riceve un risultato finale alla volta e li unisce con uno spazio (src/pages/Chair.tsx).
  for (const c of CASES.filter((c) => c.expect.partsSections)) {
    it(`${c.id}: dettatura a pezzi ${JSON.stringify(c.expect.parts)}`, () => {
      const joined = c.expect.parts!.map(tidyDictation).join(' ')
      expect(sectionsOf(tidyNotes(joined))).toEqual(c.expect.partsSections)
      expect(missingTokens(c.expect.parts!.join(' '), tidyNotes(joined))).toEqual([])
    })
  }
})

describe('percorso dettatura → note — invarianti su tutti i casi', () => {
  const nonEmpty = CASES.filter((c) => !c.expect.empty)

  it.each(CASES.map((c) => [c.id, c.input] as const))('%s: tidyDictation non lancia eccezioni ed è deterministica', (_id, input) => {
    expect(tidyDictation(input)).toBe(tidyDictation(input))
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: nessuna parola di contenuto persa', (_id, input) => {
    expect(missingTokens(input, tidyNotes(tidyDictation(input)))).toEqual([])
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: numeri con la loro unità conservati', (_id, input) => {
    const out = numberUnits(canonOut(tidyNotes(tidyDictation(input))))
    for (const p of numberUnits(canonIn(input))) expect(out).toContain(p)
  })
})

describe('tidyDictation — tempi lineari', () => {
  it.each([
    ['20 000 spazi', `placca${' '.repeat(20_000)}, tartaro`],
    ['20 000 spazi prima di "a capo"', `placca${' '.repeat(20_000)}a capo`],
    ['spazi e tab', `a${' \t'.repeat(10_000)}virgola`],
  ])('%s: meno di 300 ms', (_name, input) => {
    const t = performance.now()
    tidyDictation(input)
    expect(performance.now() - t).toBeLessThan(300)
  })
})
