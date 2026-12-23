import { expect, test } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

test('appuntamento: sposta, non presentato, annulla', async ({ page }) => {
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00'))
  await setUpVault(page)
  await loadDemo(page)
  await go(page, '#/')
  const day = page.getByRole('region', { name: 'La giornata' })
  const cards = day.locator('.day-line')
  await expect(cards.first()).toBeVisible()
  const name = (await cards.first().locator('p.strong').nth(1).textContent())!

  // sposta a domani alle 18
  await day.getByRole('button', { name: new RegExp(name) }).click()
  await page.getByRole('link', { name: 'Sposta o modifica' }).click()
  await expect(page.getByRole('textbox', { name: 'Giorno' })).toHaveValue('2026-12-14')
  await page.getByRole('textbox', { name: 'Giorno' }).fill('2026-12-15')
  await page.getByLabel('Ora').fill('18:00')
  await page.getByRole('button', { name: /Salva|Aggiungi/ }).click()
  await expect(page).not.toHaveURL(/appuntamento\//)
  await go(page, '#/')
  await expect(day.getByRole('button', { name: new RegExp(name) })).toBeHidden()
  await go(page, '#/giorno/2026-12-15')
  await expect(day.getByText(name)).toBeVisible()
  await expect(day.getByText('18:00', { exact: true })).toBeVisible()

  // non presentato, poi di nuovo previsto
  await day.getByRole('button', { name: new RegExp(name) }).click()
  await page.getByRole('button', { name: 'Non presentato' }).click()
  await expect(day.getByText('Non presentato')).toBeVisible()
  await day.getByRole('button', { name: new RegExp(name) }).click()
  await page.getByRole('button', { name: 'Torna “previsto”' }).click()
  await expect(day.getByText('Non presentato')).toBeHidden()

  // annulla: sparisce dal giorno
  await day.getByRole('button', { name: new RegExp(name) }).click()
  await page.getByRole('button', { name: 'Annulla appuntamento' }).click()
  await expect(day.getByRole('button', { name: new RegExp(name) })).toBeHidden()
  expect(errors).toEqual([])
})

test('omonimi: due pazienti con lo stesso nome si distinguono', async ({ page }) => {
  const errors = watchErrors(page)
  await setUpVault(page)
  await loadDemo(page)
  for (const anno of ['1970-01-01', '1995-06-01']) {
    await go(page, '#/pazienti/nuovo')
    await page.getByLabel('Nome', { exact: true }).fill('Mario')
    await page.getByLabel('Cognome').fill('Omonimo')
    await page.getByLabel('Data di nascita').fill(anno)
    await page.getByRole('button', { name: 'Salva' }).click()
    if (anno === '1995-06-01') {
      // avviso omonimo con link alla scheda esistente, poi si salva di nuovo
      const avviso = page.getByRole('alert').filter({ hasText: 'Esiste già un paziente con questo nome' })
      await expect(avviso).toBeVisible()
      await expect(avviso.getByRole('link')).toContainText('01/01/1970')
      await page.getByRole('button', { name: 'Salva' }).click()
    }
    await expect(page.getByRole('heading', { name: 'Mario Omonimo' })).toBeVisible()
  }
  await go(page, '#/appuntamento/nuovo')
  await page.getByRole('searchbox', { name: 'Cerca paziente' }).fill('omonimo')
  const opts = page.getByRole('button', { name: /Mario Omonimo|Omonimo Mario/ })
  await expect(opts).toHaveCount(2)
  await expect(opts.nth(0)).toContainText(/19(70|95)/)
  await expect(opts.nth(1)).toContainText(/19(70|95)/)
  expect(errors).toEqual([])
})
