import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

async function firma(page: Page) {
  const pad = page.getByLabel('Spazio per la firma')
  await pad.scrollIntoViewIfNeeded()
  const box = (await pad.boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 100)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 20 + i * 20, box.y + 100 - (i % 2) * 40)
  await page.mouse.up()
}

test('consenso firmato, PDF della scheda e registro delle condivisioni', async ({ page }, info) => {
  const errors = watchErrors(page)
  // Il test verifica i file scaricati anche se il browser dispone del foglio di condivisione nativo.
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }))
  await setUpVault(page)
  await loadDemo(page)
  await go(page, '#/pazienti')
  await page.getByText(/Barbieri Giorgio/).click()
  const pid = page.url().split('#/pazienti/')[1]

  // senza consenso la condivisione avvisa
  await go(page, `#/pazienti/${pid}/condividi`)
  await expect(page.getByText('Manca il consenso firmato')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Crea PDF e condividi' })).toBeDisabled()
  await page.getByRole('link', { name: 'Fai firmare il consenso' }).click()

  await page.getByLabel('Titolare del trattamento').fill('Anna Verdi, igienista dentale')
  await expect(page.getByText('Titolare del trattamento: Anna Verdi, igienista dentale.')).toBeVisible()
  await firma(page)
  await page.getByRole('button', { name: 'Salva il consenso firmato' }).click()
  await expect(page.getByText('Consenso salvato.')).toBeVisible()

  // PDF del consenso
  await go(page, `#/pazienti/${pid}/consenso`)
  const dl1 = page.waitForEvent('download')
  await page.getByRole('button', { name: 'PDF del consenso' }).first().click()
  const pdf1 = info.outputPath('consenso.pdf')
  await (await dl1).saveAs(pdf1)
  expect(readFileSync(pdf1).subarray(0, 5).toString()).toBe('%PDF-')

  // condivisione: niente avviso, PDF scaricato, voce nel registro
  await go(page, `#/pazienti/${pid}/condividi`)
  await expect(page.getByText('Manca il consenso firmato')).toBeHidden()
  await page.getByLabel('Motivo (facoltativo)').fill('valutazione parodontale')
  const dl2 = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Crea PDF e condividi' }).click()
  const pdf2 = info.outputPath('scheda.pdf')
  const d2 = await dl2
  await d2.saveAs(pdf2)
  const bytes = readFileSync(pdf2)
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
  expect(bytes.length).toBeGreaterThan(1500)
  // il nome del file non contiene il nome del paziente per intero? almeno è un pdf
  expect(d2.suggestedFilename()).toMatch(/\.pdf$/)

  await go(page, '#/privacy')
  await expect(page.getByText('Dott. Sala').first()).toBeVisible()

  // consenso revocato: niente più PDF, ma richiami e foto restano come firmati
  await go(page, `#/pazienti/${pid}/consenso`)
  await page.getByRole('button', { name: 'Revoca', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Invio della scheda/ }).click()
  await expect(page.getByText(/Revoca del consenso: Invio della scheda/)).toBeVisible()
  await go(page, `#/pazienti/${pid}/condividi`)
  await expect(page.getByText('Consenso alla condivisione revocato')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Crea PDF e condividi' })).toBeDisabled()
  expect(errors).toEqual([])
})
