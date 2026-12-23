import { expect, test } from '@playwright/test'
import { enableLock, go, setUpVault, unlock, watchErrors } from './helpers'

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
  await page.getByRole('textbox', { name: 'Note della seduta' }).fill('Nota prima della pausa')
  await page.clock.fastForward('10:00')
  // L'orologio finto fa passare i 10 minuti in un istante: si lascia finire il salvataggio automatico, come nella realtà.
  await expect(page).toHaveURL(/visita=/)
  await expect(page.getByRole('heading', { name: 'Bentornata' })).toBeHidden()
  await page.clock.fastForward('11:00')
  await expect(page.getByRole('heading', { name: 'Bentornata' })).toBeVisible()
  await unlock(page)
  await expect(page.getByRole('textbox', { name: 'Note della seduta' })).toHaveValue('Nota prima della pausa', { timeout: 30_000 })
  // si continua la stessa seduta: alla fine c'è una sola visita, non due
  // End su macOS può scorrere la pagina lasciando il cursore all’inizio.
  const note = page.getByRole('textbox', { name: 'Note della seduta' })
  await note.focus()
  await note.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(field.value.length, field.value.length))
  await page.keyboard.type(' e dopo.')
  await page.getByRole('button', { name: 'Salva ed esci' }).click()
  await expect(page.getByText('Seduta salvata')).toBeVisible()
  await go(page, `#/pazienti/${pid}`)
  await expect(page.getByText(/Nota prima della pausa/)).toHaveCount(1)
  await expect(page.getByText(/Nota prima della pausa e dopo\./)).toBeVisible()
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
  await page.getByRole('textbox', { name: 'Note della seduta' }).fill('Scritta un attimo prima di uscire')
  // subito in background (prima del salvataggio automatico), poi ricarica
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(800)
  await page.reload()
  await unlock(page)
  await go(page, `#/pazienti/${pid}`)
  await expect(page.getByText(/Scritta un attimo prima di uscire/)).toBeVisible({ timeout: 30_000 })
})
