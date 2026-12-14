import { expect, test } from '@playwright/test'
import { enableLock, go, PASS, setUpVault, watchErrors } from './helpers'

/** Face ID con un autenticatore virtuale (WebAuthn + PRF): attiva, blocca, apri col viso, disattiva. */
test('Face ID: attiva, sblocca, disattiva', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'serve il protocollo CDP')
  const errors = watchErrors(page)
  page.on('dialog', (d) => d.accept())
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true,
    },
  })
  await setUpVault(page)
  await enableLock(page)
  await go(page, '#/impostazioni')
  await page.getByRole('button', { name: 'Attiva Face ID o impronta' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Frase segreta').fill('frase sbagliata ma lunga')
  await sheet.getByRole('button', { name: 'Attiva' }).click()
  await expect(sheet.locator('.error-text')).toBeVisible({ timeout: 30_000 })
  // riprova con la frase giusta (stessa passkey)
  await expect(async () => {
    await sheet.getByLabel('Frase segreta').fill(PASS)
    await sheet.getByRole('button', { name: 'Attiva' }).click()
    await expect(page.getByText('Face ID attivato')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
  await expect(page.getByText(/^Attivo su/)).toHaveCount(1)
  // con la frase sbagliata non si crea una seconda passkey
  expect((await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials).toHaveLength(1)

  await page.getByRole('button', { name: 'Blocca adesso' }).click()
  await page.getByRole('button', { name: 'Apri con Face ID o impronta' }).click()
  await expect(page.getByRole('navigation', { name: 'Navigazione principale' })).toBeVisible({ timeout: 30_000 })

  await go(page, '#/impostazioni')
  await page.getByRole('button', { name: 'Disattiva' }).click()
  await expect(page.getByText('Face ID disattivato')).toBeVisible()
  await page.getByRole('button', { name: 'Blocca adesso' }).click()
  await expect(page.getByRole('button', { name: 'Apri con Face ID o impronta' })).toBeHidden()
  expect(errors).toEqual([])
})
