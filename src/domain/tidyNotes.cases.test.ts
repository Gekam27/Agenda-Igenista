/**
 * Fase 0 — integrità delle note cliniche. Test guidati dai dati:
 * src/domain/__fixtures__/tidyNotes-cases.json (83 casi misurati + casi nuovi "E…", tutti sintetici).
 * Le convenzioni dei risultati attesi sono scritte in testa al file JSON (campo "_convenzioni").
 * La parte sulla dettatura (tidyDictation) è in src/ui/tidyDictation.cases.test.ts (src/domain non può importare src/ui).
 *
 * Due blocchi:
 *  1. per ogni caso, i risultati espliciti (righe esatte per sezione, avvisi, dettatura, grassetto);
 *  2. invarianti generali su TUTTI i casi (contratto §2, §3, §9, §10): nessuna parola o numero perso,
 *     negazioni sulla stessa riga, idempotenza, determinismo, niente eccezioni, avvisi mai nel testo,
 *     grassetto che comprende la negazione.
 */
import { describe, expect, it } from 'vitest'
import { tidyNotes, tidyNotesReport, type NoteSection } from './tidyNotes'
import {
  allLines, BOLD_TERM, boldSpans, canonIn, canonOut, CASES, containsSeq, EXEMPT, fold, KINDS, missingTokens, NEG_AFTER_TERM, NEG_BEFORE,
  NEG_START, negationSpans, numberUnits, ORDER, plainOf, SECTION_OF, sectionsOf, tokens,
} from './__fixtures__/caseTools'

// ---------------------------------------------------------------- 1. risultati espliciti

describe('Sistema le note — casi con risultato atteso esplicito', () => {
  it('la fixture contiene gli 83 casi misurati e almeno 30 casi nuovi', () => {
    expect(CASES.filter((c) => c.origin === 'misurato')).toHaveLength(83)
    expect(CASES.filter((c) => c.origin === 'nuovo').length).toBeGreaterThanOrEqual(30)
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length)
  })

  for (const c of CASES) {
    const e = c.expect
    describe(`${c.id}: ${JSON.stringify(c.input).slice(0, 70)}`, () => {
      if (e.empty) {
        it('resta vuoto', () => {
          expect(tidyNotes(c.input)).toBe('')
          expect(tidyNotesReport(c.input).warnings).toEqual([])
        })
        return
      }
      if (e.raw !== undefined) it('testo esatto', () => expect(tidyNotes(c.input)).toBe(e.raw))
      if (e.sections) {
        it('righe esatte per sezione', () => expect(sectionsOf(tidyNotes(c.input))).toEqual(e.sections))
      }
      if (e.sectionsInclude) {
        it('righe presenti nella sezione', () => {
          const got = sectionsOf(tidyNotes(c.input))
          for (const [s, lines] of Object.entries(e.sectionsInclude!)) for (const l of lines) expect(got[s as NoteSection] ?? []).toContain(l)
        })
      }
      if (e.lines) {
        it('righe esatte (sezione libera)', () => expect([...allLines(tidyNotes(c.input))].sort()).toEqual([...e.lines!].sort()))
      }
      if (e.warnings || e.warningsNot) {
        it('avvisi', () => {
          const kinds = new Set(tidyNotesReport(c.input).warnings.map((w) => w.kind))
          if (e.warnings?.length === 0) expect([...kinds]).toEqual([])
          for (const k of e.warnings ?? []) expect([...kinds]).toContain(k)
          for (const k of e.warningsNot ?? []) expect([...kinds]).not.toContain(k)
        })
      }
      if (e.mustContain || e.mustNotContain || e.rawMustNotContain) {
        it('contiene / non contiene', () => {
          const out = tidyNotes(c.input)
          for (const s of e.mustContain ?? []) expect(plainOf(out)).toContain(s)
          for (const s of e.mustNotContain ?? []) expect(plainOf(out)).not.toContain(s)
          for (const s of e.rawMustNotContain ?? []) expect(out).not.toContain(s)
        })
      }
      if (e.partsSections) {
        it('dettatura a pezzi: righe esatte per sezione (vedi tidyDictation.cases.test.ts)', () => expect(e.parts?.length).toBeGreaterThan(1))
      }
      if (e.bold) it('grassetto esatto', () => expect(boldSpans(tidyNotes(c.input))).toEqual(e.bold))
    })
  }
})

// ---------------------------------------------------------------- 2. invarianti su tutti i casi

describe('Sistema le note — invarianti su tutti i casi', () => {
  const nonEmpty = CASES.filter((c) => !c.expect.empty)

  it.each(CASES.map((c) => [c.id, c.input] as const))('%s: non lancia eccezioni, report coerente, deterministico', (_id, input) => {
    const a = tidyNotesReport(input)
    const b = tidyNotesReport(input)
    expect(typeof a.text).toBe('string')
    expect(Array.isArray(a.warnings)).toBe(true)
    expect(tidyNotes(input)).toBe(a.text)
    expect(b).toEqual(a)
  })

  it.each(CASES.map((c) => [c.id, c.input] as const))('%s: idempotente', (_id, input) => {
    const once = tidyNotes(input)
    expect(tidyNotes(once)).toBe(once)
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: formato invariato (titoli noti in ordine, voci "- ", grassetto bilanciato)', (_id, input) => {
    const out = tidyNotes(input)
    const titles: string[] = []
    for (const line of out.split('\n')) {
      if (!line) continue
      const h = /^\*\*([^*]+)\*\*$/.exec(line)
      if (h && SECTION_OF.has(h[1])) titles.push(h[1])
      else expect(line).toMatch(/^- \S/)
      expect((line.match(/\*\*/g) ?? []).length % 2).toBe(0)
      expect(line).not.toContain('****')
    }
    const idx = titles.map((t) => ORDER.indexOf(SECTION_OF.get(t)!))
    expect(idx).toEqual([...new Set(idx)].sort((a, b) => a - b))
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: nessuna parola di contenuto persa (contate, non solo presenti)', (_id, input) => {
    expect(missingTokens(input, tidyNotes(input))).toEqual([])
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: numeri con la loro unità conservati', (_id, input) => {
    const out = numberUnits(canonOut(tidyNotes(input)))
    for (const p of numberUnits(canonIn(input))) expect(out).toContain(p)
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: negazione e incertezza sulla stessa riga di ciò che governano', (_id, input) => {
    const lines = tidyNotes(input).split('\n').map((l) => tokens(canonOut(l)).filter((t) => !EXEMPT.has(t)))
    for (const span of negationSpans(input)) {
      expect(lines.some((l) => containsSeq(l, span)), `"${span.join(' ')}" spezzato`).toBe(true)
    }
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: avvisi ben formati e mai scritti nel testo', (_id, input) => {
    const { text, warnings } = tidyNotesReport(input)
    const plain = plainOf(text)
    for (const w of warnings) {
      expect(KINDS).toContain(w.kind)
      expect(typeof w.message).toBe('string')
      expect(w.message.trim().length).toBeGreaterThan(0)
      expect(text).not.toContain(w.message)
      expect(Array.isArray(w.lines)).toBe(true)
      for (const l of w.lines) expect(plain).toContain(l.replace(/\*\*/g, '').replace(/^\s*-\s+/, '').trim())
    }
    for (const word of ['avviso', 'attenzione', 'contraddizione', 'da verificare', '⚠']) {
      if (!fold(input).includes(word)) expect(fold(text)).not.toContain(word)
    }
  })

  it.each(nonEmpty.map((c) => [c.id, c.input] as const))('%s: il grassetto di un termine clinico negato comprende la negazione', (_id, input) => {
    for (const line of tidyNotes(input).split('\n')) {
      if (!line.startsWith('- ')) continue
      for (const m of line.matchAll(/\*\*([^*]+)\*\*/g)) {
        const span = fold(m[1])
        if (!BOLD_TERM.test(span)) continue
        const before = fold(line.slice(0, m.index).replace(/\*\*/g, ''))
        const clause = before.split(/[,;:.?!]/).at(-1) ?? ''
        if (NEG_BEFORE.test(clause)) expect(span, line).toMatch(NEG_START)
        // negazione subito dopo il termine: il grassetto la comprende ("**Sanguinamento: no**")
        const after = fold(line.slice((m.index ?? 0) + m[0].length).replace(/\*\*/g, ''))
        expect(NEG_AFTER_TERM.test(after), `${line}: negazione dopo il grassetto`).toBe(false)
      }
    }
  })
})
