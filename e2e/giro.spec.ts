import { expect, test } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

/** Primo avvio + dati di esempio, poi ogni schermata: niente errori, niente scroll orizzontale. */
test('primo avvio, demo e giro di tutte le schermate', async ({ page, browserName }) => {
  const errors = watchErrors(page)
  await setUpVault(page)
  await expect(page.getByRole('link', { name: 'Dati di esempio' })).toBeVisible()
  await loadDemo(page)

  // un paziente qualsiasi per le schermate della scheda
  await go(page, '#/pazienti')
  const first = page.locator('a[href^="#/pazienti/"]').filter({ hasNotText: 'Nuovo' }).first()
  await first.click()
  await expect(page).toHaveURL(/#\/pazienti\/[^/]+$/)
  const pid = page.url().split('#/pazienti/')[1]

  const routes = [
    '/', '/agenda', '/appuntamento/nuovo', '/pazienti', '/pazienti/nuovo', `/pazienti/${pid}`,
    `/pazienti/${pid}/vista`, `/pazienti/${pid}/modifica`, `/pazienti/${pid}/visita`, `/pazienti/${pid}/condividi`,
    `/pazienti/${pid}/consenso`, `/pazienti/${pid}/poltrona`, '/privacy', '/studi', '/studi/nuovo', '/trattamenti',
    '/recap', '/richiami', '/impostazioni', '/esporta-ai', '/esporta-ai?tipo=settimana',
    `/esporta-ai?paziente=${pid}`,
  ]
  const problems: string[] = []
  for (const r of routes) {
    await go(page, `#${r}`)
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(300)
    const body = await page.locator('body').innerText()
    if (body.trim().length < 20) problems.push(`${r}: pagina vuota`)
    if (/undefined|NaN|\[object Object\]|Invalid Date/.test(body)) problems.push(`${r}: testo sospetto: ${body.match(/.{0,40}(undefined|NaN|\[object Object\]|Invalid Date).{0,40}/)?.[0]}`)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (overflow > 1) {
      // quali elementi escono dallo schermo (per trovare il colpevole)
      const wide = await page.evaluate(() => [...document.querySelectorAll('body *')]
        .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
        .slice(0, 6)
        .map((e) => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')} "${(e.textContent ?? '').trim().slice(0, 30)}" w=${Math.round(e.getBoundingClientRect().width)}`))
      problems.push(`${r}: scroll orizzontale di ${overflow}px: ${wide.join(' | ')}`)
    }
    // su WebKit lo screenshot inietta uno stile che la CSP dell'app rifiuta (falso errore)
    if (browserName !== 'webkit') await page.screenshot({ path: test.info().outputPath(`${r.replace(/[^a-z0-9]+/gi, '_') || 'oggi'}.png`), fullPage: true, caret: 'initial' })
  }
  expect(problems).toEqual([])
  expect(errors).toEqual([])
})
