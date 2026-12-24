import { expect, test, type Page } from '@playwright/test'
import { enableLock, go, lockOffer, setUpToLockOffer, skipLockOffer, unlock, watchErrors } from './helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: 'Navigazione principale' })
const welcome = (page: Page) => page.getByRole('heading', { name: 'Bentornata' })

test('primo avvio: il blocco suggerito, se attivato, chiede la frase alla riapertura', async ({ page }) => {
  const errors = watchErrors(page)
  await setUpToLockOffer(page)
  await expect(lockOffer(page)).toBeVisible()
  await expect(nav(page)).toBeHidden()
  await page.getByRole('button', { name: 'Attiva il blocco' }).click()
  await expect(page.getByText("Blocco all'apertura attivo")).toBeVisible()
  await expect(nav(page)).toBeVisible()

  await page.reload()
  await expect(welcome(page)).toBeVisible()
  await unlock(page)
  await expect(nav(page)).toBeVisible({ timeout: 30_000 })
  await expect(lockOffer(page)).toBeHidden()
  expect(errors).toEqual([])
})

test('primo avvio: "Non ora" lascia il blocco spento e non lo richiede più', async ({ page }) => {
  const errors = watchErrors(page)
  page.on('dialog', (d) => d.accept())
  await setUpToLockOffer(page)
  await skipLockOffer(page)
  await expect(nav(page)).toBeVisible()
  await go(page, '#/impostazioni#sicurezza')
  await expect(page.getByRole('checkbox', { name: /Chiedi frase segreta o Face ID all'apertura/ })).not.toBeChecked()

  await page.reload()
  await expect(nav(page)).toBeVisible({ timeout: 30_000 })
  await expect(welcome(page)).toBeHidden()
  await expect(lockOffer(page)).toBeHidden()

  // Chi lo accende e poi lo spegne dalle Impostazioni ha già scelto: nessun nuovo suggerimento.
  await enableLock(page)
  await page.getByRole('checkbox', { name: /Chiedi frase segreta o Face ID all'apertura/ }).click()
  await expect(page.getByText("L'app si apre senza frase")).toBeVisible()
  await expect(lockOffer(page)).toBeHidden()
  expect(errors).toEqual([])
})
