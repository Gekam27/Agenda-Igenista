import { expect, test } from '@playwright/test'
import { enableLock, go, PASS, loadDemo, setUpVault, unlock, watchErrors } from './helpers'

test('blocco, frase sbagliata, sblocco e recupero con la chiave', async ({ page }) => {
  const errors = watchErrors(page)
  const key = await setUpVault(page)
  await loadDemo(page)
  await enableLock(page)

  // frase troppo corta al primo avvio è già coperta dai test unitari; qui il blocco
  await page.getByRole('button', { name: 'Blocca adesso' }).click()
  await expect(page.getByRole('heading', { name: 'Bentornata' })).toBeVisible()
  await unlock(page, 'frase sbagliata di sicuro')
  await expect(page.locator('.error-text')).toBeVisible({ timeout: 30_000 })
  // dopo un errore c'è un'attesa crescente: riprova finché non apre
  await expect(async () => {
    await unlock(page)
    await expect(page.getByRole('heading', { name: 'Bentornata' })).toBeHidden({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
  await expect(page.getByRole('navigation', { name: 'Navigazione principale' })).toBeVisible()

  // ricarica = bloccata
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Bentornata' })).toBeVisible()

  // ho dimenticato la frase → chiave di recupero
  await page.getByRole('button', { name: 'Ho dimenticato la frase segreta' }).click()
  await page.getByRole('textbox').first().fill(key)
  const nuova = 'nuova frase segreta molto lunga'
  await page.getByLabel('Nuova frase segreta').fill(nuova)
  await page.getByLabel('Ripeti la nuova frase').fill(nuova)
  await page.getByRole('button', { name: 'Recupera' }).click()
  await expect(page.getByRole('navigation', { name: 'Navigazione principale' })).toBeVisible({ timeout: 30_000 })

  await page.reload()
  await unlock(page, nuova)
  await expect(page.getByRole('navigation', { name: 'Navigazione principale' })).toBeVisible({ timeout: 30_000 })
  expect(errors).toEqual([])
})

test('backup e ripristino su un altro telefono', async ({ page, browser }, info) => {
  const errors = watchErrors(page)
  const key = await setUpVault(page)
  await loadDemo(page)
  await go(page, '#/pazienti')
  const count = await page.getByText(/^\d+ pazienti$/).textContent()

  await go(page, '#/impostazioni#backup')
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Fai il backup adesso' }).click()
  const file = info.outputPath('backup.agenda')
  await (await dl).saveAs(file)
  await expect(page.getByText('Backup scaricato')).toBeVisible()
  await expect(page.getByText(/Ultimo backup: mai/)).toBeHidden()
  const raw = (await import('node:fs')).readFileSync(file, 'utf8')
  // il file è cifrato: niente nomi in chiaro
  expect(raw).not.toContain('Barbieri')
  expect(errors).toEqual([])

  for (const mode of ['frase', 'chiave'] as const) {
    const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })
    const p2 = await ctx.newPage()
    const errors2 = watchErrors(p2)
    await p2.goto('./')
    await p2.getByRole('button', { name: 'Ho già un backup da un altro telefono' }).click()
    await p2.getByLabel('File di backup').setInputFiles(file)
    if (mode === 'frase') {
      await p2.getByLabel('Frase segreta del backup').fill(PASS)
    } else {
      await p2.getByLabel('Uso la chiave di recupero').check()
      await p2.getByRole('textbox', { name: 'Chiave di recupero' }).fill(key)
      await p2.getByLabel('Nuova frase segreta').fill('altra frase segreta lunghissima')
    }
    await p2.getByRole('button', { name: 'Ripristina' }).click()
    await expect(p2.getByRole('navigation', { name: 'Navigazione principale' })).toBeVisible({ timeout: 30_000 })
    await go(p2, '#/pazienti')
    await expect(p2.getByText(/^\d+ pazienti$/)).toHaveText(count!)
    expect(errors2).toEqual([])
    await ctx.close()
  }
})
