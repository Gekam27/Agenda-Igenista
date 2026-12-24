import { expect, test } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

/** Una paziente con l'ultima igiene 7 mesi fa finisce nei richiami: WhatsApp col testo pronto e giorno proposto. */
test('richiami: WhatsApp e appuntamento nel giorno proposto', async ({ page }) => {
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T09:00:00'))
  await setUpVault(page)
  await loadDemo(page)
  // WhatsApp non deve aprirsi davvero
  await page.context().route(/wa\.me|whatsapp/, (r) => r.fulfill({ body: 'ok' }))

  await go(page, '#/pazienti/nuovo')
  await page.getByLabel('Nome', { exact: true }).fill('Anna')
  await page.getByLabel('Cognome').fill('Richiamo')
  await page.getByLabel('Telefono').fill('333 123 4567')
  await page.getByRole('button', { name: 'Studio 1' }).click()
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByRole('heading', { name: 'Anna Richiamo' })).toBeVisible()
  const pid = page.url().split('#/pazienti/')[1]

  await go(page, `#/pazienti/${pid}/visita`)
  await page.getByLabel('Data').fill('2026-05-12')
  await page.getByLabel('Note cliniche').fill('Igiene di routine.')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByLabel('Note cliniche')).toBeHidden()

  await go(page, '#/richiami')
  const card = page.locator('.card', { hasText: 'Richiamo Anna' })
  await expect(card).toContainText(/Scaduto a novembre 2026/)
  await expect(card.getByRole('link', { name: /^Fissa / }).first()).toBeVisible()

  await card.getByRole('button', { name: 'WhatsApp' }).click()
  const open = page.getByRole('link', { name: 'Apri WhatsApp' })
  const href = (await open.getAttribute('href'))!
  expect(href).toMatch(/^https:\/\/wa\.me\/39333/)
  const text = decodeURIComponent(href.split('text=')[1])
  expect(text).toContain('Anna')
  expect(text).not.toMatch(/\{(nome|cognome|studio|mesi|giorni)\}/)
  const popup = page.waitForEvent('popup')
  await open.click()
  await (await popup).close()
  await expect(card).toContainText(/Contattato il/)

  // fissa nel primo giorno proposto
  await card.getByRole('link', { name: /^Fissa / }).first().click()
  await expect(page.getByRole('heading', { name: 'Nuovo appuntamento' })).toBeVisible()
  await expect(page.getByText('Anna Richiamo')).toBeVisible()
  await expect(page.getByRole('alert')).toBeHidden() // il posto proposto è libero
  await page.getByRole('button', { name: 'Aggiungi' }).click()
  await expect(page).not.toHaveURL(/appuntamento\//)
  await go(page, '#/richiami')
  await expect(page.locator('.card', { hasText: 'Richiamo Anna' })).toBeHidden()
  expect(errors).toEqual([])
})

test('promemoria e foto negati: bloccati telefonata, WhatsApp e foto; documenti e appuntamento restano', async ({ page }) => {
  const errors = watchErrors(page)
  await page.clock.setFixedTime(new Date('2026-12-14T09:00:00'))
  await setUpVault(page)
  await loadDemo(page)
  await go(page, '#/pazienti/nuovo')
  await page.getByLabel('Nome', { exact: true }).fill('Anna')
  await page.getByLabel('Cognome').fill('Richiamo')
  await page.getByLabel('Telefono').fill('333 123 4567')
  await page.getByRole('button', { name: 'Studio 1' }).click()
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByRole('heading', { name: 'Anna Richiamo' })).toBeVisible()
  const pid = page.url().split('#/pazienti/')[1]
  await go(page, `#/pazienti/${pid}/visita`)
  await page.getByLabel('Data').fill('2026-05-12')
  await page.getByLabel('Note cliniche').fill('Igiene di routine.')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByLabel('Note cliniche')).toBeHidden()

  await go(page, `#/pazienti/${pid}/consenso`)
  await page.getByLabel('Titolare del trattamento').fill('Anna Verdi')
  await page.getByLabel('Foto intraorali e radiografie nella scheda').uncheck()
  await page.getByLabel('Promemoria dei richiami via telefono o WhatsApp').uncheck()
  const pad = page.getByLabel('Spazio per la firma')
  await pad.evaluate((el) => el.scrollIntoView({ block: 'center' })) // non sotto la barra in basso
  const box = (await pad.boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 100)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 20 + i * 20, box.y + 100 - (i % 2) * 40)
  await page.mouse.up()
  await page.getByRole('button', { name: 'Salva il consenso firmato' }).click()
  await expect(page.getByText('Consenso salvato.')).toBeVisible()

  await go(page, '#/richiami')
  const card = page.locator('.card', { hasText: 'Richiamo Anna' })
  await expect(card.getByText(/Non vuole promemoria dei richiami/)).toBeVisible()
  await expect(card.getByRole('link', { name: 'Chiama' })).toBeHidden()
  await expect(card.getByRole('button', { name: 'WhatsApp' })).toBeHidden()
  await expect(card.getByRole('link', { name: 'Fissa', exact: true })).toBeVisible()
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('richiami.png') })

  await go(page, `#/pazienti/${pid}`)
  const note = page.getByText(/si possono aggiungere solo documenti/)
  await note.scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: 'Aggiungi documento' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('foto.png') })
  expect(errors).toEqual([])
})
