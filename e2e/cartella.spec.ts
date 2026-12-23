import { expect, test } from '@playwright/test'
import { go, setUpVault, watchErrors } from './helpers'

/** Cartella nel browser vero, dati sintetici: omonimi, note interrotte da una ricarica, allegati difficili. */
test('omonimi, visita interrotta e ripresa, documento trasparente e immagine rotta', async ({ page }) => {
  const errors = watchErrors(page)
  await setUpVault(page)
  const create = async (birth: string, phone: string) => {
    await go(page, '#/pazienti/nuovo')
    await page.getByLabel('Nome', { exact: true }).fill('Mario')
    await page.getByLabel('Cognome').fill("D'Prova")
    await page.getByLabel('Data di nascita').fill(birth)
    await page.getByLabel('Telefono').fill(phone)
    await page.getByRole('button', { name: 'Salva', exact: true }).click()
  }
  await create('1970-01-02', '333 111 2222')
  await expect(page.getByRole('heading', { name: "Mario D'Prova" })).toBeVisible()
  await create('1990-03-04', '333 999 8888')
  await expect(page.getByText('Esiste già un paziente con questo nome')).toBeVisible()
  await page.getByRole('button', { name: 'Salva comunque' }).click()
  await expect(page).toHaveURL(/#\/pazienti\/[0-9a-f-]{36}$/)

  // Il numero senza spazi trova solo la persona giusta.
  await go(page, '#/pazienti')
  await page.getByRole('searchbox').fill('3331112222')
  const found = page.locator('.np-result')
  await expect(found).toHaveCount(1)
  await expect(found).toContainText('02/01/1970')
  await page.getByRole('searchbox').fill('dprova')
  await expect(found).toHaveCount(2)
  await found.filter({ hasText: '02/01/1970' }).click()
  await expect(page).toHaveURL(/#\/pazienti\/[0-9a-f-]{36}$/)
  const pid = page.url().split('#/pazienti/')[1]

  // L'app va in background a metà di una visita, poi viene ricaricata.
  await go(page, `#/pazienti/${pid}/visita`)
  await expect(page.getByText("Mario D'Prova · 02/01/1970")).toBeVisible()
  await page.getByLabel('Note cliniche').fill('note scritte a metà')
  await page.evaluate(() => void window.dispatchEvent(new Event('pagehide')))
  await expect(page.getByText('Salvata in automatico')).toBeVisible()
  await expect(page).toHaveURL(/visita=/)
  await page.reload()
  await expect(page.getByLabel('Note cliniche')).toHaveValue('note scritte a metà')
  await page.getByRole('button', { name: 'Salva', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`#/pazienti/${pid}$`))
  await expect(page.getByText('note scritte a metà')).toHaveCount(1)

  // Un documento PNG trasparente e un file che non è un'immagine, insieme.
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 40
    c.getContext('2d')!.fillRect(0, 0, 10, 10)
    return c.toDataURL('image/png').split(',')[1]
  })
  await page.locator('input[type=file][multiple]').setInputFiles([
    { name: 'documento.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
    { name: 'rotta.png', mimeType: 'image/png', buffer: Buffer.from('non è una immagine') },
  ])
  await page.getByRole('radio', { name: 'Documento' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByText(/Foto aggiunta, 1 no/)).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Che foto è?' })).toBeVisible()
  await page.getByRole('button', { name: 'Chiudi' }).click()
  await page.getByRole('button', { name: /^Documento del/ }).click()
  const image = page.getByRole('dialog', { name: 'Foto' }).locator('img')
  await expect(image).toBeVisible()
  const pixel = await image.evaluate(async (el: HTMLImageElement) => {
    await el.decode()
    const c = document.createElement('canvas')
    c.width = el.naturalWidth
    c.height = el.naturalHeight
    const x = c.getContext('2d')!
    x.drawImage(el, 0, 0)
    return { empty: [...x.getImageData(30, 30, 1, 1).data], ink: [...x.getImageData(3, 3, 1, 1).data] }
  })
  expect(pixel.empty[0]).toBeGreaterThan(240)
  expect(pixel.ink[0]).toBeLessThan(30)
  expect(errors).toEqual([])
})
