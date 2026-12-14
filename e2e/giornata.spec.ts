import { expect, test } from '@playwright/test'
import { go, setUpVault, watchErrors } from './helpers'

/** Da zero, come una nuova utente: studio → paziente → appuntamento → seduta fatta con note. */
test('studio, paziente, appuntamento e seduta da zero', async ({ page }) => {
  const errors = watchErrors(page)
  // ore 9 di un lunedì: l'appuntamento delle 10:30 è il «prossimo»
  await page.clock.setFixedTime(new Date('2026-12-14T09:00:00'))
  await setUpVault(page)

  await go(page, '#/studi/nuovo')
  await page.getByLabel('Nome').fill('Studio Test')
  await page.getByLabel('Indirizzo').fill('Via Verdi 1, Milano')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page).not.toHaveURL(/studi\/nuovo/)
  await expect(page.getByText('Studio Test').first()).toBeVisible()

  await go(page, '#/pazienti/nuovo')
  await page.getByLabel('Nome', { exact: true }).fill('Anna')
  await page.getByLabel('Cognome').fill('Prova')
  await page.getByLabel('Data di nascita').fill('1980-03-15')
  await page.getByLabel('Telefono').fill('3331234567')
  await page.getByLabel('Allergie').fill('lattice')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByRole('heading', { name: 'Anna Prova' })).toBeVisible()

  await go(page, '#/appuntamento/nuovo')
  await page.getByRole('searchbox', { name: 'Cerca paziente' }).fill('prov')
  await page.getByRole('button', { name: /Anna Prova/ }).first().click()
  await page.getByLabel('Ora').fill('10:30')
  await page.getByRole('button', { name: 'Aggiungi' }).click()
  await expect(page).not.toHaveURL(/appuntamento\//)

  // compare in Oggi con l'avvertenza allergia
  await go(page, '#/')
  const day = page.getByRole('region', { name: 'La giornata' })
  await expect(day.getByText('Anna Prova')).toBeVisible()
  await expect(day.getByText(/lattice/)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Studio Test/)

  // segna fatta → note della seduta
  await day.getByRole('button', { name: 'Segna fatta' }).click()
  await expect(page.getByRole('heading', { name: 'Note della seduta' })).toBeVisible()
  await page.getByLabel('Note cliniche').fill('Tartaro lieve, consigliato filo.')
  await page.getByLabel('Indice di placca (%)').fill('30')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByRole('heading', { name: 'Note della seduta' })).toBeHidden()

  await go(page, '#/')
  await expect(day.getByText(/Fatta/)).toBeVisible()

  // la scheda paziente mostra la visita
  await go(page, '#/pazienti')
  await page.getByText(/Prova Anna/).click()
  await expect(page.getByText('Tartaro lieve, consigliato filo.')).toBeVisible()
  expect(errors).toEqual([])
})
