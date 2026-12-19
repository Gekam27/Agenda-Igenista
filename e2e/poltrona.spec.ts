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

/** "Sistema le note": il pastone dettato diventa sezioni, elenchi e grassetto, con anteprima e Annulla. */
test('in poltrona: sistema le note', async ({ page }) => {
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:30:00'))
  await setUpVault(page)
  await loadDemo(page)
  await go(page, '#/')
  await page.getByRole('link', { name: 'In poltrona' }).click()
  const notes = page.getByRole('textbox', { name: 'Note della seduta' })
  await page.getByRole('button', { name: 'Placca interprossimale abbondante' }).click()
  const messy = ' allora la paziente riferisce sensibilità al freddo, tasche di 5 mm zona 36 e poi fatto ultrasuoni e curette e consigliato scovolino prossimo richiamo tra 4 mesi'
  await notes.fill((await notes.inputValue()) + messy)
  await page.getByRole('button', { name: 'Rimotivazione all’igiene domiciliare' }).click()
  await notes.pressSequentially(' consigliato scovolino')

  await page.getByRole('button', { name: 'Sistema le note' }).click()
  const sheet = page.getByRole('dialog', { name: 'Note riordinate' })
  await expect(sheet.getByText('Quadro clinico')).toBeVisible()
  await expect(sheet.locator('strong', { hasText: '5 mm' })).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/anteprima-${test.info().project.name}.png` })
  await sheet.getByRole('button', { name: 'Usa questa versione' }).click()

  // in poltrona le note ordinate si leggono già in ordine
  await expect(page.locator('.chair-notes-view li')).toHaveCount(7)
  await expect(page.locator('.chair-notes-view').getByText('Consigliato scovolino')).toHaveCount(1)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/poltrona-${test.info().project.name}.png`, fullPage: true })
  // Annulla riporta il testo di prima
  await page.getByRole('button', { name: 'Annulla' }).click()
  await expect(notes).toHaveValue(/allora la paziente/)
  await page.getByRole('button', { name: 'Sistema le note' }).click()
  await page.getByRole('dialog', { name: 'Note riordinate' }).getByRole('button', { name: 'Usa questa versione' }).click()
  await page.getByRole('button', { name: 'Modifica il testo' }).click()
  await expect(notes).toHaveValue(/^\*\*Quadro clinico\*\*/)
  expect(errors).toEqual([])
})
