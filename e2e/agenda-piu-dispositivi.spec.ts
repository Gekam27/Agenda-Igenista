import { expect, test, type Page } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

/** Difetti dell'area agenda riprodotti nel browser (dicembre 2026). La seconda scheda fa da "altro dispositivo". */

async function start(page: Page) {
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:30:00'))
  await setUpVault(page)
  await loadDemo(page)
  return errors
}

/** Crea un appuntamento per Giorgio Barbieri alle 18 e ne apre la modifica; ritorna l'indirizzo della modifica. */
async function newAppointment(page: Page, time = '18:00', treatment?: RegExp) {
  await go(page, '/appuntamento/nuovo?date=2026-12-14&time=' + time)
  await page.getByRole('searchbox', { name: 'Cerca paziente' }).fill('barbieri')
  await page.getByRole('button', { name: /Giorgio Barbieri/ }).first().click()
  const kind = page.getByLabel('Tipo di seduta')
  if (treatment) await kind.selectOption((await kind.locator('option').filter({ hasText: treatment }).first().getAttribute('value'))!)
  await page.getByRole('button', { name: 'Aggiungi', exact: true }).click()
  await expect(page).toHaveURL(/giorno\/2026-12-14/)
  await go(page, '/agenda?view=giorno&date=2026-12-14')
  await page.getByRole('button', { name: new RegExp(time + '.*Giorgio Barbieri') }).click()
  await page.getByRole('button', { name: 'Modifica appuntamento' }).click()
  await expect(page.getByLabel('Ora')).toHaveValue(time)
  return new URL(page.url()).hash
}

test('modifica aperta mentre l’appuntamento cambia altrove: niente sovrascritture in silenzio', async ({ page, context }) => {
  const errors = await start(page)
  const hash = await newAppointment(page)
  const other = await context.newPage()
  await other.clock.setFixedTime(new Date('2026-12-14T08:30:00'))
  await other.goto('./' + hash)
  await other.getByLabel('Ora').fill('19:00')
  await other.getByLabel('Stato').selectOption('non_presentato')
  await other.getByRole('button', { name: 'Salva' }).click()
  await expect(other).toHaveURL(/giorno\//)

  await page.getByLabel('Ora').fill('17:00')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'modificato nel frattempo' })).toContainText('19:00')
  // Lo stato segnato altrove è arrivato nel modulo, l'ora scelta qui resta; il secondo Salva conferma.
  await expect(page.getByLabel('Stato')).toHaveValue('non_presentato')
  await expect(page.getByLabel('Ora')).toHaveValue('17:00')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page).toHaveURL(/giorno\//)
  await go(page, hash.slice(1))
  await expect(page.getByLabel('Ora')).toHaveValue('17:00')
  await expect(page.getByLabel('Stato')).toHaveValue('non_presentato')
  expect(errors).toEqual([])
})

test('spostato altrove mentre si crea il paziente nuovo: lo spostamento non si annulla e le note restano', async ({ page, context }) => {
  const errors = await start(page)
  const hash = await newAppointment(page)
  await page.getByLabel(/Note per l'appuntamento/).fill('finire entro le 19')
  await page.getByRole('button', { name: 'Cambia' }).click()
  await page.getByRole('link', { name: 'Nuovo paziente' }).click()
  const other = await context.newPage()
  await other.clock.setFixedTime(new Date('2026-12-14T08:30:00'))
  await other.goto('./' + hash)
  await other.getByLabel('Ora').fill('19:00')
  await other.getByRole('button', { name: 'Salva' }).click()
  await expect(other).toHaveURL(/giorno\//)
  await page.getByLabel('Nome', { exact: true }).fill('Zeno')
  await page.getByLabel('Cognome').fill('Nuovissimo')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByLabel(/Note per l'appuntamento/)).toHaveValue('finire entro le 19')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page).toHaveURL(/giorno\//)
  await go(page, '/agenda?view=giorno&date=2026-12-14')
  await expect(page.getByRole('button', { name: /19:00.*Zeno Nuovissimo/ })).toHaveCount(1)
  expect(errors).toEqual([])
})

test('nuovo paziente creato dalla modifica: cambia l’appuntamento, non ne crea un secondo', async ({ page }) => {
  const errors = await start(page)
  const hash = await newAppointment(page)
  await page.getByLabel('Ora').fill('18:30')
  await page.getByRole('button', { name: 'Cambia' }).click()
  await page.getByRole('link', { name: 'Nuovo paziente' }).click()
  await page.getByLabel('Nome', { exact: true }).fill('Zeno')
  await page.getByLabel('Cognome').fill('Nuovissimo')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page).toHaveURL(new RegExp(hash.slice(1)))
  await expect(page.getByText('Zeno Nuovissimo')).toBeVisible()
  await expect(page.getByLabel('Ora')).toHaveValue('18:30')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page).toHaveURL(/giorno\//)
  await go(page, '/agenda?view=giorno&date=2026-12-14')
  await expect(page.getByRole('button', { name: /18:30.*Zeno Nuovissimo/ })).toHaveCount(1)
  await expect(page.getByRole('button', { name: /18:[03]0.*Giorgio Barbieri/ })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('le spunte "da preparare" restano sulla stessa seduta quando se ne aggiunge una prima', async ({ page }) => {
  const errors = await start(page)
  await go(page, '/giorno/2026-12-14')
  const prep = page.locator('.nc-prep')
  await prep.evaluate((d: HTMLDetailsElement) => { d.open = true })
  const items = prep.locator('.prep-item')
  const ticked = (await items.first().textContent())!
  await items.first().locator('input').check()
  await newAppointment(page, '06:00', /parodontale/i)
  await go(page, '/giorno/2026-12-14')
  await prep.evaluate((d: HTMLDetailsElement) => { d.open = true })
  await expect(items.first()).toContainText('6:00')
  await expect(items.first().locator('input')).not.toBeChecked()
  await expect(items.filter({ hasText: ticked }).locator('input')).toBeChecked()
  expect(errors).toEqual([])
})
