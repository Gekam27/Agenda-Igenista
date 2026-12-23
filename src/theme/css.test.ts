/**
 * Una graffa mancante in base.css annulla in silenzio tutte le regole che
 * seguono (successo con la v0.2). Questo test lo impedisce.
 */
import { describe, expect, it } from 'vitest'

function problems(css: string): string[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const stack: string[] = []
  const out: string[] = []
  let line = 1
  let selector = ''
  for (const c of src) {
    if (c === '\n') line++
    if (c === '{') {
      const sel = selector.trim()
      // Solo @media/@supports/@keyframes possono contenere altre regole.
      if (stack.length && !stack[stack.length - 1].startsWith('@')) out.push(`riga ${line}: "${sel}" dentro "${stack[stack.length - 1]}"`)
      stack.push(sel)
      selector = ''
    } else if (c === '}') {
      if (!stack.pop()) out.push(`riga ${line}: graffa chiusa in più`)
      selector = ''
    } else if (c === ';') selector = ''
    else selector += c
  }
  if (stack.length) out.push(`graffe non chiuse: ${stack.join(' > ')}`)
  return out
}

describe('fogli di stile', () => {
  for (const f of ['base.css', 'tokens.css', 'navigation.css']) {
    it(`${f}: graffe bilanciate, nessuna regola annidata per sbaglio`, async () => {
      // Vitest svuota gli import di CSS: si legge il file da disco (i test girano in Node).
      const fsModule = 'node:fs'
      const { readFileSync } = await import(/* @vite-ignore */ fsModule)
      const css: string = readFileSync(`src/theme/${f}`, 'utf8')
      expect(css.length).toBeGreaterThan(1000)
      expect(problems(css)).toEqual([])
    })
  }
})
