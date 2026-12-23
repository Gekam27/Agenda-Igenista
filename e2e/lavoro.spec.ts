import { expect, test, type Page } from '@playwright/test'
import { acceptDialogs, go, loadDemo, setUpVault, watchErrors } from './helpers'

const shots = process.env.LAVORO_SHOTS

/** Niente deve allargare la pagina oltre lo schermo (sul telefono sposterebbe tutto). */
async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
}

test('lavoro: compenso dello studio, pagamento, ECM, scadenze, documenti', async ({ page }, info) => {
  const errors = watchErrors(page)
  acceptDialogs(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00'))
  await setUpVault(page)
  await loadDemo(page)

  // Compenso: il primo studio paga 40 € a seduta.
  await go(page, '#/studi')
  await page.locator('a.card').first().click()
  await page.getByLabel('Compenso').selectOption('seduta')
  await page.getByLabel(/Importo/).fill('40')
  await page.getByLabel(/Di solito paga entro/).fill('30')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page).toHaveURL(/#\/studi$/)

  await go(page, '#/lavoro')
  const comp = page.getByRole('region', { name: 'Compensi del mese' })
  await expect(comp.getByText('maturati')).toBeVisible()
  await expect(comp.getByText('A seduta').first()).toBeVisible()
  await noSideScroll(page)
  if (shots) await page.screenshot({ path: `${shots}/lavoro-${info.project.name}.png`, fullPage: true })

  // Pagamento ricevuto.
  await comp.getByRole('button', { name: 'Segna un pagamento ricevuto' }).click()
  await page.getByLabel('Importo lordo (€)').fill('120,50')
  await page.getByLabel('Fattura o ricevuta n.').fill('7/2026')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByText('Pagamento salvato')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Pagamenti ricevuti' }).getByText('120,50')).toBeVisible()

  // ECM.
  await go(page, '#/lavoro/ecm')
  await page.getByRole('button', { name: 'Corso' }).click()
  await page.getByLabel('Titolo').fill('Parodontologia non chirurgica')
  await page.getByLabel('Crediti').fill('12,5')
  await page.getByLabel(/Attestato/).setInputFiles({ name: 'attestato.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 prova') })
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByText('Corso salvato')).toBeVisible()
  await expect(page.locator('.big-number')).toHaveText('12,5')
  await expect(page.getByText('Ne mancano 137,5')).toBeVisible()
  await noSideScroll(page)
  if (shots) await page.screenshot({ path: `${shots}/ecm-${info.project.name}.png`, fullPage: true })

  // Scadenze: polizza RC dal suggerimento (1 gennaio = tra 18 giorni).
  await go(page, '#/lavoro/scadenze')
  await page.getByRole('button', { name: /Rinnovo polizza RC professionale/ }).click()
  await noSideScroll(page)
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByText('Scadenza salvata')).toBeVisible()
  await expect(page.getByText(/tra 18 giorni/)).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/scadenze-${info.project.name}.png`, fullPage: true })

  // Documenti: l'attestato del corso c'è già; aggiungo la carta d'identità scaduta.
  await go(page, '#/lavoro/documenti')
  await expect(page.getByText('Attestato ECM: Parodontologia non chirurgica')).toBeVisible()
  await page.getByRole('button', { name: 'Nuovo' }).click()
  await page.getByLabel('File o foto').setInputFiles({ name: 'carta.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 ci') })
  await page.getByLabel('Nome').fill("Carta d'identità")
  await page.getByLabel('Categoria').selectOption('identita')
  await page.getByLabel('Scade il').fill('2026-12-01')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByText('Documento salvato')).toBeVisible()
  await expect(page.getByText(/Scade il .* \(13 giorni fa\)/)).toBeVisible()
  await noSideScroll(page)
  if (shots) await page.screenshot({ path: `${shots}/documenti-${info.project.name}.png`, fullPage: true })

  // Oggi ricorda le scadenze.
  await go(page, '#/')
  const rem = page.getByRole('region', { name: 'Scadenze di lavoro' })
  await expect(rem.getByText('Rinnovo polizza RC professionale')).toBeVisible()
  await expect(rem.getByText("Scade: Carta d'identità")).toBeVisible()
  if (shots) await rem.screenshot({ path: `${shots}/oggi-scadenze-${info.project.name}.png` })

  // Segna fatta: passa all'anno dopo.
  await go(page, '#/lavoro/scadenze')
  await page.getByRole('button', { name: /Segna fatta: Rinnovo polizza/ }).click()
  await expect(page.getByText(/la prossima è il/)).toBeVisible()

  expect(errors).toEqual([])
})

test('lavoro: un aumento non riapre i mesi pagati, "1.200" sono milleduecento, doppio clic su Fatto', async ({ page }) => {
  const errors = watchErrors(page)
  acceptDialogs(page)
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00'))
  await setUpVault(page)

  await go(page, '#/studi/nuovo')
  await page.getByLabel('Nome').fill('Studio Fisso')
  await page.getByLabel('Compenso').selectOption('mensile')
  await page.getByLabel(/Importo/).fill('1.200')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page).toHaveURL(/#\/studi$/)

  // Novembre pagato per intero, toccando la riga "Da incassare".
  await go(page, '#/lavoro')
  const due = page.getByRole('region', { name: 'Da incassare' })
  await due.getByRole('button', { name: /novembre 2026/ }).click()
  await expect(page.getByLabel('Importo lordo (€)')).toHaveValue('1200')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(due.getByRole('button', { name: /novembre 2026/ })).toHaveCount(0)

  // Aumento da questo mese: novembre resta saldato.
  await go(page, '#/studi')
  await page.locator('a.card').first().click()
  await page.getByLabel(/Importo/).fill('1.500')
  await expect(page.getByLabel('Il nuovo compenso vale')).toHaveValue('mese')
  await noSideScroll(page)
  if (shots) await page.screenshot({ path: `${shots}/cambio-compenso-${test.info().project.name}.png`, fullPage: true })
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page).toHaveURL(/#\/studi$/)
  await go(page, '#/lavoro')
  await expect(due.getByRole('button', { name: /dicembre 2026/ })).toContainText('1500')
  await expect(due.getByRole('button', { name: /novembre 2026/ })).toHaveCount(0)
  // Il fisso di gennaio non è ancora maturato.
  await page.getByRole('button', { name: 'Mese dopo' }).click()
  await expect(page.getByText(/Altri 1500\s€ ancora previsti/)).toBeVisible()

  await go(page, '#/lavoro/scadenze')
  await page.getByRole('button', { name: /Rinnovo PEC/ }).click()
  await page.getByRole('button', { name: 'Salva' }).click()
  await page.getByRole('button', { name: /Segna fatta: Rinnovo PEC/ }).dblclick()
  await expect(page.getByText(/^1 gennaio 2028 ·/)).toBeVisible()
  await page.waitForTimeout(400)
  await expect(page.getByText(/^1 gennaio 2028 ·/)).toBeVisible()
  expect(errors).toEqual([])
})
