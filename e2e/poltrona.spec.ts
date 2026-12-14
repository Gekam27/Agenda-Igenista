import { expect, test } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

/** In poltrona: frasi rapide, placca, sondaggio a tocchi veloci, fine seduta; poi tutto è salvato. */
test('in poltrona: note, sondaggio e fine seduta', async ({ page }) => {
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:30:00'))
  await setUpVault(page)
  await loadDemo(page)
  await go(page, '#/')
  // il primo appuntamento del giorno è il prossimo: «In poltrona»
  const chairUrl = (await page.getByRole('link', { name: 'In poltrona' }).getAttribute('href'))!
  await page.getByRole('link', { name: 'In poltrona' }).click()
  await expect(page.getByRole('button', { name: 'Esci' })).toBeVisible()
  const who = (await page.getByRole('heading', { level: 1 }).textContent())!

  await page.getByRole('button', { name: 'Placca interprossimale abbondante' }).click()
  await page.getByRole('textbox', { name: 'Note della seduta' }).pressSequentially(' Paziente collaborante.')
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Placca più 5' }).click()

  await page.getByRole('tab', { name: 'Sondaggio' }).click()
  // tutti i tasti del tastierino stanno nello schermo (con lo stile Alba 6 e 12 uscivano a destra)
  for (const n of ['6', '12']) {
    const b = (await page.locator('.perio-key', { hasText: new RegExp(`^${n}$`) }).boundingBox())!
    expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
  // 18 e 17: 12 siti a raffica, sanguinamento sull'ultimo
  const seq = [3, 2, 3, 4, 2, 3, 5, 3, 2, 3, 2, 6]
  for (const n of seq) await page.locator('.perio-key', { hasText: new RegExp(`^${n}$`) }).click()
  await page.getByRole('button', { name: /Sanguina/ }).first().click()
  await page.getByRole('button', { name: 'Fine seduta' }).click()
  await expect(page.getByText('Seduta salvata')).toBeVisible()

  // riapri la visita dalla scheda: note, placca e sondaggio ci sono
  await go(page, '#/pazienti')
  await page.getByRole('searchbox').fill(who.split(' ')[1])
  await page.getByText(new RegExp(who.split(' ')[1])).first().click()
  await expect(page.getByText(/Paziente collaborante/).first()).toBeVisible()
  // riaprendo la poltrona dello stesso appuntamento si ritrova la seduta salvata
  await go(page, chairUrl)
  await expect(page.getByRole('textbox', { name: 'Note della seduta' })).toHaveValue(/Paziente collaborante/)
  await page.getByRole('tab', { name: 'Sondaggio' }).click()
  for (const [i, n] of seq.slice(0, 6).entries()) {
    await expect(page.getByRole('group', { name: 'Siti del dente' }).getByRole('button').nth(i)).toHaveAccessibleName(new RegExp(`: ${n}$`))
  }
  expect(errors).toEqual([])
})
