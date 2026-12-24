import { expect, test, type Page } from '@playwright/test'
import { fakeSupabase } from './fakeSupabase'
import { acceptDialogs, go, loadDemo, PASS, setUpVault, watchErrors } from './helpers'

// Ripristino di un backup che non ha il paziente a cui era stato mandato un link, contro un Supabase finto (build «sync»).
async function firma(page: Page) {
  const pad = page.getByLabel('Spazio per la firma')
  await pad.scrollIntoViewIfNeeded()
  const box = (await pad.boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 100)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 20 + i * 20, box.y + 100 - (i % 2) * 40)
  await page.mouse.up()
}

test('un link già mandato si revoca anche dopo il ripristino di un backup senza quel paziente', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const cloud = fakeSupabase()
  const ctx = await browser.newContext(info.project.use)
  await cloud.attach(ctx)
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false })
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { url?: string }) => void ((window as unknown as { mandato?: string }).mandato = d.url) })
  })
  const page = await ctx.newPage()
  const errors = watchErrors(page)
  acceptDialogs(page)
  await setUpVault(page)
  // Backup fatto prima che il paziente esista.
  await go(page, '#/impostazioni#backup')
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Fai il backup adesso' }).click()
  const file = info.outputPath('prima.agenda')
  await (await dl).saveAs(file)
  await loadDemo(page)
  await go(page, '#/impostazioni#sincronizzazione')
  await page.getByRole('button', { name: 'Attiva la sincronizzazione' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Non ho ancora un account' }).click()
  await sheet.getByLabel('Email').fill('prova@example.com')
  await sheet.getByLabel(/Password del cloud/).fill('password del cloud lunga')
  await sheet.getByRole('button', { name: 'Crea account' }).click()
  await sheet.getByLabel('Codice').fill('123456')
  await sheet.getByRole('button', { name: 'Conferma' }).click()
  await expect(page.getByText('Sincronizzazione attiva')).toBeVisible({ timeout: 30_000 })

  await go(page, '#/pazienti')
  await page.getByText(/Barbieri Giorgio/).click()
  const pid = page.url().split('#/pazienti/')[1]
  await go(page, `#/pazienti/${pid}/consenso`)
  await page.getByLabel('Titolare del trattamento').fill('Anna Verdi')
  await firma(page)
  await page.getByRole('button', { name: 'Salva il consenso firmato' }).click()
  await expect(page.getByText('Consenso salvato.')).toBeVisible()

  await go(page, `#/pazienti/${pid}/condividi`)
  await page.getByRole('button', { name: /Manda il link/ }).click()
  await expect(page.getByText('Link creato e annotato nel registro')).toBeVisible()
  const url = (await page.evaluate(() => (window as unknown as { mandato?: string }).mandato))!

  /** Il dentista, su un altro dispositivo. */
  const apre = async () => {
    const other = await browser.newContext(info.project.use)
    await cloud.attach(other)
    const p = await other.newPage()
    await p.goto(url)
    const ok = p.getByText('Scheda Giorgio Barbieri').first()
    const gone = p.getByText(/non è più disponibile|scaduto|revocato/i).first()
    await expect(ok.or(gone).first()).toBeVisible({ timeout: 15_000 })
    const opened = await ok.isVisible()
    await other.close()
    return opened
  }
  expect(await apre()).toBe(true)

  // Il ripristino toglie il paziente e il suo registro: l'app avvisa accanto al backup.
  await go(page, '#/impostazioni#backup')
  await page.getByRole('button', { name: 'Ripristina da un backup' }).click()
  const restore = page.getByRole('dialog', { name: 'Ripristina da un backup' })
  await restore.getByLabel('File di backup').setInputFiles(file)
  await restore.getByLabel('Frase segreta del backup').fill(PASS)
  await restore.getByRole('button', { name: 'Sostituisci i dati' }).click()
  await expect(page.getByText('Backup ripristinato')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/Un link già mandato è ancora aperto/)).toBeVisible({ timeout: 15_000 })
  expect(await apre()).toBe(true)

  await page.getByRole('link', { name: 'Controlla e revoca' }).click()
  const box = page.getByRole('region', { name: 'Link aperti senza scheda' })
  await expect(box.getByRole('button', { name: /^Revoca il link/ })).toHaveCount(1)
  await box.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('link-senza-scheda.png') })
  await box.getByRole('button', { name: /^Revoca il link/ }).click()
  await expect(box.getByText(/^Nessuno/)).toBeVisible()
  expect([...cloud.cards.values()].map((c) => [c.revoked, c.ciphertext])).toEqual([[true, '']])
  expect(await apre()).toBe(false)
  expect(errors).toEqual([])
})
