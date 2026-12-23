import { expect, test, type Page } from '@playwright/test'
import { fakeSupabase } from './fakeSupabase'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

// Revoca del consenso con un link già mandato, contro un Supabase finto (build «sync»).
async function firma(page: Page) {
  const pad = page.getByLabel('Spazio per la firma')
  await pad.scrollIntoViewIfNeeded()
  const box = (await pad.boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 100)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 20 + i * 20, box.y + 100 - (i % 2) * 40)
  await page.mouse.up()
}

test('revocare la condivisione chiude il link già mandato, anche se prima manca la rete', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const cloud = fakeSupabase()
  const ctx = await browser.newContext(info.project.use)
  await cloud.attach(ctx)
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { url?: string }) => void ((window as unknown as { mandato?: string }).mandato = d.url) })
  })
  const page = await ctx.newPage()
  const errors = watchErrors(page)
  await setUpVault(page)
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

  // Revoca della sola condivisione mentre il server dei link non risponde.
  cloud.state.cardsDown = true
  await go(page, `#/pazienti/${pid}/consenso`)
  await page.getByRole('button', { name: 'Revoca', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Invio della scheda al mio dentista o ortodontista' }).click()
  await expect(page.getByText(/è ancora aperto/)).toBeVisible({ timeout: 15_000 })
  await go(page, `#/pazienti/${pid}/condividi`)
  await expect(page.getByText('Consenso alla condivisione revocato')).toBeVisible()
  await expect(page.getByRole('button', { name: /Crea PDF/ })).toBeDisabled()
  await expect(page.getByRole('button', { name: /Manda il link/ })).toBeDisabled()
  await expect(page.getByText(/da chiudere/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('revocato.png'), fullPage: true })

  // Torna la rete: al giro successivo si chiude da solo.
  cloud.state.cardsDown = false
  await go(page, '#/impostazioni#sincronizzazione')
  await page.getByRole('button', { name: 'Sincronizza adesso' }).click()
  await expect.poll(() => [...cloud.cards.values()].map((c) => [c.revoked, c.ciphertext]), { timeout: 30_000 }).toEqual([[true, '']])
  expect(await apre()).toBe(false)
  await go(page, `#/pazienti/${pid}/condividi`)
  await expect(page.getByText(/link\s+revocato/)).toBeVisible()
  expect(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to (load|fetch)/.test(e))).toEqual([])
})
