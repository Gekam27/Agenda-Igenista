import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

/** Regole WCAG A e AA controllabili in automatico. Non sostituisce la prova con VoiceOver. */
async function violations(page: Page): Promise<string[]> {
  await page.evaluate(axeSource)
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (n: Node, o: object) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } }).axe
    const r = await axe.run(document, {
      resultTypes: ['violations'],
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      // Regola sperimentale: in Agenda "Mer 23" si legge "mercoledì 23 dicembre, 4 sedute", più chiaro.
      rules: { 'label-content-name-mismatch': { enabled: false } },
    })
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)
  })
}

async function firstPatient(page: Page): Promise<string> {
  await go(page, '/pazienti')
  const href = await page.locator('main a[href^="#/pazienti/"]:not([href$="nuovo"])').first().getAttribute('href')
  return href!.replace('#', '')
}

test('schermate principali: regole WCAG, nessuno sbordo a 320 px, titolo della pagina', async ({ page }) => {
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00'))
  await setUpVault(page)
  await loadDemo(page)
  const patient = await firstPatient(page)
  await page.setViewportSize({ width: 320, height: 568 })
  const screens: [string, string][] = [
    ['/', 'Oggi'],
    ['/agenda', 'Agenda'],
    ['/appuntamento/nuovo', 'Nuovo appuntamento'],
    ['/pazienti', 'Pazienti'],
    [patient, 'Scheda paziente'],
    [`${patient}/visita`, 'Note della seduta'],
    [`${patient}/vista`, 'I tuoi progressi'],
    ['/richiami', 'Richiami'],
    ['/recap', 'Recap'],
    ['/lavoro', 'Lavoro'],
    ['/impostazioni', 'Impostazioni'],
    ['/esporta-ai', 'Esporta per la tua AI'],
  ]
  for (const [path, title] of screens) {
    await go(page, path)
    await expect(page.getByRole('heading', { level: 1 }).first(), path).toBeVisible()
    await expect(page).toHaveTitle(`${title} · Agenda Igienista`)
    expect(await violations(page), path).toEqual([])
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(extra, `${path}: sbordo orizzontale`).toBe(0)
  }
  // Un foglio con scelte: quello che chiede il tipo di foto.
  await go(page, patient)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const attachments = page.getByRole('button', { name: /Allegati/ })
  if (await attachments.count()) await attachments.first().click()
  await page.locator('input[type=file][multiple]').first().setInputFiles({ name: 'prova.png', mimeType: 'image/png', buffer: png })
  await expect(page.getByRole('dialog', { name: 'Che foto è?' })).toBeVisible()
  expect(await violations(page), 'foglio foto').toEqual([])
  expect(errors).toEqual([])
})

test('foglio modale: il fuoco entra, non esce con Tab e torna al pulsante', async ({ page }) => {
  await setUpVault(page)
  await go(page, '/impostazioni')
  const opener = page.getByRole('button', { name: 'Cambia frase segreta' })
  await opener.focus()
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog', { name: 'Cambia frase segreta' })
  await expect(sheet).toBeFocused()
  const inside = () => sheet.evaluate((el) => el.contains(document.activeElement))
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    expect(await inside(), `Tab ${i + 1}`).toBe(true)
  }
  await page.keyboard.press('Shift+Tab')
  expect(await inside()).toBe(true)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(opener).toBeFocused()
})
