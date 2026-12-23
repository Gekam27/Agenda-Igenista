import { expect, test, type Page } from '@playwright/test'
import { enableLock, go, setUpVault, unlock, watchErrors } from './helpers'

/** Seduta senza appuntamento: lo studio si sceglie prima di cominciare. */
async function startFree(page: Page) {
  const form = page.getByRole('dialog', { name: 'Senza appuntamento' })
  await form.getByLabel('Studio').selectOption({ index: 1 })
  await form.getByRole('button', { name: 'Inizia' }).click()
}

test('blocco automatico: 5 minuti di solito, 20 in poltrona', async ({ page }) => {
  const errors = watchErrors(page)
  await page.clock.install({ time: new Date('2026-12-14T08:00:00') })
  await setUpVault(page)
  await enableLock(page)
  await go(page, '#/pazienti/nuovo')
  await page.getByLabel('Nome', { exact: true }).fill('Ada')
  await page.getByLabel('Cognome').fill('Blocco')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByRole('heading', { name: 'Ada Blocco' })).toBeVisible()
  const pid = page.url().split('#/pazienti/')[1]

  await page.clock.fastForward('04:00')
  await expect(page.getByRole('heading', { name: 'Ada Blocco' })).toBeVisible()
  await page.clock.fastForward('01:30')
  await expect(page.getByRole('heading', { name: 'Bentornata' })).toBeVisible()
  await unlock(page)
  // dopo lo sblocco si torna dov'eri
  await expect(page.getByRole('heading', { name: 'Ada Blocco' })).toBeVisible({ timeout: 30_000 })

  // in poltrona: 10 minuti fermi non bloccano, e le note restano
  await go(page, `#/pazienti/${pid}/poltrona`)
  await startFree(page)
  await page.getByRole('button', { name: 'Scrivi', exact: true }).click()
  await page.getByRole('textbox', { name: 'Appunto' }).fill('Nota prima della pausa')
  await page.clock.fastForward('10:00')
  await expect(page.getByRole('heading', { name: 'Bentornata' })).toBeHidden()
  await page.clock.fastForward('11:00')
  await expect(page.getByRole('heading', { name: 'Bentornata' })).toBeVisible()
  await unlock(page)
  // il testo non salvato a mano è diventato un appunto della stessa seduta
  await expect(page.getByRole('dialog', { name: 'Riprendi bozza' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Riprendi 1 appunto' }).click()
  await page.locator('.sc-entry', { hasText: 'Nota prima della pausa' }).click()
  await page.getByRole('textbox', { name: 'Appunto' }).fill('Nota prima della pausa e dopo.')
  await page.getByRole('button', { name: 'Salva appunto' }).click()
  await expect(page.locator('.sc-entry')).toHaveCount(1)
  // si continua la stessa seduta: approvata, in cartella c'è una sola visita
  await page.getByRole('button', { name: 'Rivedi', exact: true }).click()
  const verify = page.getByRole('button', { name: 'Lascia senza sezione' })
  await verify.click()
  await page.getByRole('button', { name: 'Approvo la nota' }).click()
  await page.getByRole('button', { name: 'Fine', exact: true }).click()
  await page.getByRole('button', { name: 'Fine seduta' }).click()
  await expect(page.getByText('Seduta salvata')).toBeVisible()
  await go(page, `#/pazienti/${pid}`)
  await expect(page.getByText(/Nota prima della pausa e dopo\./)).toHaveCount(1)
  expect(errors).toEqual([])
})

test('poltrona: se l’app va in background le note si salvano subito', async ({ page }) => {
  await setUpVault(page)
  await enableLock(page)
  await go(page, '#/pazienti/nuovo')
  await page.getByLabel('Nome', { exact: true }).fill('Bea')
  await page.getByLabel('Cognome').fill('Sfondo')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByRole('heading', { name: 'Bea Sfondo' })).toBeVisible()
  const pid = page.url().split('#/pazienti/')[1]
  await go(page, `#/pazienti/${pid}/poltrona`)
  await startFree(page)
  await page.getByRole('button', { name: 'Scrivi', exact: true }).click()
  await page.getByRole('textbox', { name: 'Appunto' }).fill('Scritta un attimo prima di uscire')
  // subito in background (prima del salvataggio automatico), poi ricarica
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(800)
  await page.reload()
  await unlock(page)
  // dalla scheda si riapre "In poltrona" e la seduta lasciata a metà è lì
  await go(page, `#/pazienti/${pid}/poltrona`)
  await page.getByRole('button', { name: /Riprendi .* 1 appunto/ }).click({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Riprendi 1 appunto' }).click()
  await expect(page.getByText('Scritta un attimo prima di uscire')).toBeVisible()
})
