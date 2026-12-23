import { expect, test } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

test('paziente e appuntamento modificato rimangono in cartella dopo il riavvio offline', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Prova offline della PWA in Chromium')
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00'))
  await setUpVault(page)
  const nav = (path: string) => page.locator(`nav a[href="#/${path}"]`).first().click()
  const save = () => page.getByRole('button', { name: 'Salva', exact: true }).click()
  await nav('impostazioni')
  await page.locator('main a[href="#/studi"]').first().click()
  await page.locator('a[href="#/studi/nuovo"]').first().click()
  await page.getByLabel('Nome', { exact: true }).fill('Studio Simulazione')
  await save()
  await expect(page.getByText('Studio Simulazione').first()).toBeVisible()
  await nav('pazienti')
  await page.locator('a[href="#/pazienti/nuovo"]').first().click()
  await page.getByLabel('Nome', { exact: true }).fill('Elsa')
  await page.getByLabel('Cognome').fill('Collaudo')
  await page.getByLabel('Data di nascita').fill('1999-02-20')
  await save()
  await expect(page.getByRole('heading', { name: 'Elsa Collaudo' })).toBeVisible()
  const card = page.url()
  await page.locator('a[href^="#/appuntamento/nuovo?patient="]').first().click()
  await page.getByLabel('Ora').fill('10:30')
  await page.getByRole('button', { name: 'Aggiungi', exact: true }).click()
  await expect(page.getByRole('region', { name: 'La giornata' })).toContainText('Elsa Collaudo')

  async function openRecord() {
    await nav('pazienti')
    await page.getByRole('searchbox', { name: 'Cerca paziente' }).fill('collaudo')
    await page.locator('a[href^="#/pazienti/"]').filter({ hasText: 'Collaudo' }).first().click()
    await expect(page).toHaveURL(card)
  }
  await openRecord()
  const appointment = page.locator('a[href^="#/appuntamento/"]:not([href*="nuovo"])')
  await expect(appointment.first()).toContainText('10:30')
  await appointment.first().click()
  await page.getByLabel('Ora').fill('11:45')
  await save()
  await expect(page.getByRole('region', { name: 'La giornata' })).toContainText('11:45')
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('region', { name: 'La giornata' })).toContainText('11:45')
  await openRecord()
  await expect(appointment).toHaveCount(1)
  await expect(appointment).toContainText('11:45')
  await expect(appointment).not.toContainText('10:30')
  await context.setOffline(false)
  expect(errors).toEqual([])
})

test('consultazione parodontale e separazione della presentazione', async ({ page }) => {
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:30:00'))
  await setUpVault(page)
  await loadDemo(page)
  await page.setViewportSize({ width: 1440, height: 960 })
  await go(page, '/pazienti')
  await page.getByText('Barbieri Giorgio', { exact: true }).first().click()
  await page.getByRole('button', { name: 'Sondaggio parodontale' }).click()
  await page.getByRole('button', { name: 'Confronta', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Profondità', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Mostra al paziente' }).click()
  await expect(page).toHaveURL(/\/vista$/)
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Rubrica' })).toHaveCount(0)
  await expect(page.getByText(/Gengive in miglioramento/)).toHaveCount(0)
  expect(errors).toEqual([])
})
