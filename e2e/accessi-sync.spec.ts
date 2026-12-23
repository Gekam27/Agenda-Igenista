import { expect, test, type Page } from '@playwright/test'
import { fakeSupabase } from './fakeSupabase'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

// Cambio di account e uscita, contro un Supabase finto (build «sync»).
const PW = 'password del cloud lunga'
const session = (page: Page) => page.evaluate(() => localStorage.getItem('agenda-sync-auth'))

async function login(page: Page, email: string, create: boolean) {
  const sheet = page.getByRole('dialog')
  if (create) await sheet.getByRole('button', { name: 'Non ho ancora un account' }).click()
  await sheet.getByLabel('Email').fill(email)
  await sheet.getByLabel(/Password del cloud/).fill(PW)
  await sheet.getByRole('button', { name: create ? 'Crea account' : 'Accedi', exact: true }).click()
  await sheet.getByLabel('Codice').fill('123456')
  await sheet.getByRole('button', { name: 'Conferma' }).click()
}

async function linked(page: Page, email: string) {
  await setUpVault(page)
  await loadDemo(page)
  await go(page, '#/impostazioni#sincronizzazione')
  await page.getByRole('button', { name: 'Attiva la sincronizzazione' }).click()
  await login(page, email, true)
  await expect(page.getByText('Sincronizzazione attiva')).toBeVisible({ timeout: 30_000 })
}

test('account sbagliato rifiutato, uscita e cancellazione tolgono la sessione', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const cloud = fakeSupabase()
  const open = async () => {
    const ctx = await browser.newContext(info.project.use)
    await cloud.attach(ctx)
    const page = await ctx.newPage()
    return { page, errors: watchErrors(page) }
  }
  const anna = await open()
  await linked(anna.page, 'anna@example.com')
  const bea = await open()
  await linked(bea.page, 'bea@example.com')
  const count = () => cloud.records.filter((r) => r.owner_id === [...cloud.users.values()].find((u) => u.email === 'bea@example.com')!.id).length
  const before = count()

  // La sessione di Anna scade; qualcuno prova a rientrare con l'account di Bea.
  const p = anna.page
  await p.evaluate(() => localStorage.removeItem('agenda-sync-auth'))
  await p.getByRole('button', { name: 'Sincronizza adesso' }).click()
  await p.getByRole('button', { name: 'Accedi di nuovo' }).click()
  await login(p, 'bea@example.com', false)
  await expect(p.getByText(/bea@example.com non è l'account collegato a questo dispositivo \(anna@example.com\)/)).toBeVisible()
  expect(await session(p)).toBeNull()
  expect(count()).toBe(before)
  // Con quello giusto riparte.
  await login(p, 'anna@example.com', false)
  await expect(p.getByRole('dialog')).toBeHidden()
  await expect(p.getByText(/Stato:/)).toContainText('Attiva', { timeout: 30_000 })

  // Scollega: niente sessione. Poi l'account di Bea ha un'altra agenda: chiudendo il foglio non resta collegato.
  await p.getByRole('button', { name: 'Scollega questo dispositivo' }).click()
  await expect(p.getByText('Dispositivo scollegato dal cloud')).toBeVisible()
  expect(await session(p)).toBeNull()
  await p.getByRole('button', { name: 'Attiva la sincronizzazione' }).click()
  await login(p, 'bea@example.com', false)
  await expect(p.getByText("Su questo account c'è già un'agenda")).toBeVisible()
  expect(await session(p)).not.toBeNull()
  await p.getByRole('dialog').getByRole('button', { name: 'Chiudi' }).click()
  await expect(p.getByRole('dialog')).toBeHidden()
  expect(await session(p)).toBeNull()
  expect(count()).toBe(before)

  // «Cancella tutti i dati»: anche l'accesso al cloud.
  bea.page.on('dialog', (d) => d.accept())
  await bea.page.getByRole('button', { name: 'Cancella tutti i dati' }).click()
  await expect(bea.page.getByRole('heading', { name: 'Proteggi i dati dei pazienti' })).toBeVisible({ timeout: 30_000 })
  expect(await session(bea.page)).toBeNull()
  // Nel cloud i dati di Bea restano: si è svuotato solo il telefono.
  expect(count()).toBe(before)
  expect(anna.errors).toEqual([])
  expect(bea.errors).toEqual([])
})
