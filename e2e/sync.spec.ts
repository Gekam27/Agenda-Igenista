import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test'
import { fakeSupabase } from './fakeSupabase'
import { go, PASS, loadDemo, setUpVault, unlock, watchErrors } from './helpers'

// Gira sulla build con il cloud configurato (progetto «sync»), contro un Supabase finto.
const EMAIL = 'prova@example.com'
const CLOUD_PW = 'password del cloud lunga'

async function phone(browser: Browser, info: TestInfo, cloud: ReturnType<typeof fakeSupabase>) {
  const ctx = await browser.newContext(info.project.use)
  await cloud.attach(ctx)
  const page = await ctx.newPage()
  return { ctx, page, errors: watchErrors(page) }
}

async function codice(page: Page) {
  await page.getByLabel('Codice').fill('123456')
  await page.getByRole('button', { name: 'Conferma' }).click()
}

test('due telefoni: attiva, collega, modifiche in entrambe le direzioni', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const cloud = fakeSupabase()
  const A = await phone(browser, info, cloud)

  // Telefono A: dati di esempio, poi attiva la sincronizzazione (nuovo account + codice)
  await setUpVault(A.page)
  await loadDemo(A.page)
  await go(A.page, '#/impostazioni#sincronizzazione')
  await A.page.getByRole('button', { name: 'Attiva la sincronizzazione' }).click()
  const sheet = A.page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Non ho ancora un account' }).click()
  await sheet.getByLabel('Email').fill(EMAIL)
  await sheet.getByLabel(/Password del cloud/).fill(CLOUD_PW)
  await sheet.getByRole('button', { name: 'Crea account' }).click()
  // codice sbagliato: errore leggibile
  await sheet.getByLabel('Codice').fill('000000')
  await sheet.getByRole('button', { name: 'Conferma' }).click()
  await expect(sheet.getByText('Codice non valido o scaduto.')).toBeVisible()
  await codice(A.page)
  await expect(A.page.getByText('Sincronizzazione attiva')).toBeVisible({ timeout: 30_000 })
  await expect(A.page.getByText(/Stato:/)).toContainText(EMAIL)
  await expect.poll(() => cloud.records.length, { timeout: 30_000 }).toBeGreaterThan(50)
  // il server vede solo testo cifrato
  const dump = JSON.stringify([...cloud.records, ...cloud.vaults.values()])
  for (const s of ['Barbieri', 'Rinaldi', 'Studio 1', 'Via Roma']) expect(dump).not.toContain(s)

  // Telefono B: primo avvio → «uso già l'app su un altro telefono»
  const B = await phone(browser, info, cloud)
  await B.page.goto('./')
  await B.page.getByRole('button', { name: /Uso già l'app su un altro/ }).click()
  await B.page.getByLabel('Email').fill(EMAIL)
  await B.page.getByLabel(/Password del cloud/).fill(CLOUD_PW)
  await B.page.getByRole('button', { name: 'Accedi' }).click()
  await codice(B.page)
  // serve la frase segreta dell'altro dispositivo per aprire i dati scaricati
  const bentornata = B.page.getByRole('heading', { name: 'Bentornata' })
  const nav = B.page.getByRole('navigation', { name: 'Navigazione principale' })
  await expect(bentornata.or(nav)).toBeVisible({ timeout: 30_000 })
  if (await bentornata.isVisible()) await unlock(B.page, PASS)
  await expect(B.page.getByRole('navigation', { name: 'Navigazione principale' })).toBeVisible({ timeout: 30_000 })
  await go(B.page, '#/pazienti')
  await expect(B.page.getByText('31 pazienti')).toBeVisible({ timeout: 30_000 })

  // B aggiunge una paziente → arriva su A
  await go(B.page, '#/pazienti/nuovo')
  await B.page.getByLabel('Nome', { exact: true }).fill('Bianca')
  await B.page.getByLabel('Cognome').fill('Dalbtelefono')
  await B.page.getByRole('button', { name: 'Salva' }).click()
  await expect(B.page.getByRole('heading', { name: 'Bianca Dalbtelefono' })).toBeVisible()
  await go(B.page, '#/impostazioni#sincronizzazione')
  await B.page.getByRole('button', { name: 'Sincronizza adesso' }).click()
  await expect(B.page.getByText(/modifiche da inviare/)).toBeHidden({ timeout: 30_000 })

  await A.page.getByRole('button', { name: 'Sincronizza adesso' }).click()
  await go(A.page, '#/pazienti')
  await expect(A.page.getByText(/Dalbtelefono Bianca/)).toBeVisible({ timeout: 30_000 })

  // A la cancella → sparisce anche da B
  await A.page.getByText(/Dalbtelefono Bianca/).click()
  A.page.on('dialog', (d) => d.accept())
  await A.page.getByRole('button', { name: 'Cancella scheda' }).click()
  await expect(A.page.getByText('Scheda cancellata')).toBeVisible()
  await go(A.page, '#/impostazioni#sincronizzazione')
  await A.page.getByRole('button', { name: 'Sincronizza adesso' }).click()
  await expect(A.page.getByText(/modifiche da inviare/)).toBeHidden({ timeout: 30_000 })
  await B.page.getByRole('button', { name: 'Sincronizza adesso' }).click()
  await go(B.page, '#/pazienti')
  await expect(B.page.getByText('31 pazienti')).toBeVisible({ timeout: 30_000 })

  // Stessa scheda modificata su due dispositivi, uno senza rete: niente si perde, si sceglie da «Da rivedere»
  await go(A.page, '#/pazienti')
  await A.page.getByText(/Barbieri/).first().click()
  await expect(A.page).toHaveURL(/#\/pazienti\/[0-9a-f-]{36}/)
  const card = new URL(A.page.url()).hash.replace(/\?.*/, '')
  await A.ctx.setOffline(true)
  for (const [p, value] of [[A.page, 'Lattice, scritto da A'], [B.page, 'Penicillina, scritto da B']] as const) {
    await go(p, `${card}/modifica`)
    await p.getByLabel(/Allergie/).fill(value)
    await p.getByRole('button', { name: 'Salva' }).click()
    await expect(p.getByText('Scheda aggiornata')).toBeVisible()
  }
  await go(B.page, '#/impostazioni#sincronizzazione')
  await B.page.getByRole('button', { name: 'Sincronizza adesso' }).click()
  await expect(B.page.getByText(/modifiche da inviare/)).toBeHidden({ timeout: 30_000 })
  await A.ctx.setOffline(false)
  await go(A.page, '#/impostazioni#sincronizzazione')
  await A.page.getByRole('button', { name: 'Sincronizza adesso' }).click()
  await expect(A.page.getByText('Una versione da rivedere')).toBeVisible({ timeout: 30_000 })
  await A.page.getByRole('link', { name: 'Rivedi' }).click()
  await expect(A.page.getByRole('heading', { name: 'Da rivedere' })).toBeVisible()
  await expect(A.page.getByText('Lattice, scritto da A')).toBeVisible()
  await expect(A.page.getByText('Penicillina, scritto da B')).toBeVisible()
  if (process.env.E2E_SHOTS) await A.page.screenshot({ path: `${process.env.E2E_SHOTS}/da-rivedere.png`, fullPage: true })
  await A.page.getByRole('button', { name: 'Usa l’altra versione' }).click()
  await expect(A.page.getByText(/Niente da rivedere/)).toBeVisible()

  expect(A.errors).toEqual([])
  expect(B.errors).toEqual([])
  await A.ctx.close()
  await B.ctx.close()
})
