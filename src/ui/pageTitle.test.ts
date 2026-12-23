import { expect, it } from 'vitest'
import { pageTitle } from './pageTitle'

// Le rotte si leggono da App.tsx: una schermata nuova senza titolo fa fallire il test.
it('ogni schermata ha un titolo suo, senza dati del paziente', async () => {
  const fsModule = 'node:fs'
  const { readFileSync } = await import(/* @vite-ignore */ fsModule)
  const app: string = readFileSync('src/App.tsx', 'utf8')
  const routes = [...app.matchAll(/<Route path="(\/[^"]*)"/g)].map((m) => m[1])
  expect(routes.length).toBeGreaterThan(25)
  for (const r of routes) {
    const url = r.replace(/:\w+/g, 'abc123')
    expect(pageTitle(url), r).toMatch(/^.+ · Agenda Igienista$/)
    expect(pageTitle(url)).not.toContain('abc123')
  }
})

it('le schermate con un nome fisso non prendono il titolo di quelle con un codice', () => {
  expect(pageTitle('/pazienti/nuovo')).toBe('Nuovo paziente · Agenda Igienista')
  expect(pageTitle('/pazienti/abc')).toBe('Scheda paziente · Agenda Igienista')
  expect(pageTitle('/qualcosa-che-non-esiste')).toBe('Agenda Igienista')
  expect(pageTitle('/', 'PROVA · Agenda Igienista')).toBe('Oggi · PROVA · Agenda Igienista')
})
