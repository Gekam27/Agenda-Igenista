/**
 * Fase 0 — dettatura: casi della fixture src/domain/__fixtures__/tidyNotes-cases.json che riguardano
 * tidyDictation (contratto §4: "punto", "due punti", "virgola" solo quando sono comandi) e il percorso
 * reale della dettatura, tidyNotes(tidyDictation(x)): nessuna parola o numero con unità persi.
 */
import { describe, expect, it } from 'vitest'
import { tidyDictation } from './useDictation'
import { tidyNotes } from '../domain/tidyNotes'
import { canon, CASES, EXEMPT, numberUnits, plainOf, tokens } from '../domain/__fixtures__/caseTools'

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
})

describe('percorso dettatura → note — invarianti su tutti i casi', () => {
  const nonEmpty = CASES.filter((c) => !c.expect.empty)

  it.each(CASES.map((c) => [c.id, c.input] as const))('%s: tidyDictation non lancia eccezioni ed è deterministica', (_id, input) => {
    expect(tidyDictation(input)).toBe(tidyDictation(input))
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: nessuna parola di contenuto persa', (_id, input) => {
    const outTokens = new Set(tokens(canon(tidyNotes(tidyDictation(input)))))
    const missing = tokens(canon(input)).filter((t) => !EXEMPT.has(t) && !outTokens.has(t))
    expect(missing).toEqual([])
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: numeri con la loro unità conservati', (_id, input) => {
    const out = numberUnits(canon(tidyNotes(tidyDictation(input))))
    for (const p of numberUnits(canon(input))) expect(out).toContain(p)
  })
})
