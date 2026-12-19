import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const failures = []
try {
  for (const theme of ['light', 'dark'])
    for (const [device, width, height] of [
      ['desktop', 1440, 960],
      ['mobile', 390, 844],
      ['portrait', 820, 1180],
      ['landscape', 1180, 820],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height },
        locale: 'it-IT',
        serviceWorkers: 'block',
        hasTouch: device !== 'desktop',
      })
      page.setDefaultTimeout(3500)
      page.on('pageerror', (err) => failures.push(err.message))
      await page.route('**/*', (r) =>
        new URL(r.request().url()).origin === origin && r.request().method() === 'GET'
          ? r.continue()
          : r.abort(),
      )
      await page.goto(origin + '/?agenda&theme=' + theme)
      await page.locator('.agenda').waitFor()
      await page.evaluate(() => document.fonts.ready)
      const shot = async (n) => {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        await page.screenshot({ path: 'design-artifacts/agenda/' + device + '/' + theme + '-' + n + '.png' })
      }
      const btn = (name) => page.getByRole('button', { name, exact: true })
      await shot('week')
      if (width >= 1000) await page.locator('.event').filter({ hasText: 'Marta Bellini' }).click()
      else await page.locator('.entry').filter({ hasText: 'Marta Bellini' }).click()
      await shot('detail')
      await btn('Modifica appuntamento').click()
      await page.locator('.agenda-editor').waitFor()
      await shot('edit')
      await btn('Elimina').click()
      await btn('Elimina definitivamente').waitFor()
      await page.keyboard.press('Escape')
      await btn('Salva').waitFor()
      await page.locator('.agenda-editor select').last().selectOption('fatto')
      await btn('Salva').click()
      await page.locator('.entry').filter({ hasText: 'Marta Bellini' }).filter({ hasText: 'Fatto' }).waitFor()
      await page.keyboard.press('Escape')
      await page.reload()
      await btn('Giorno').click()
      await shot('day')
      await btn('Nuovo appuntamento').click()
      await page.getByLabel('Cerca paziente').fill('Anna')
      await page.locator('.ed-match').first().click()
      await shot('create')
      await btn('Aggiungi').click()
      await page.locator('.agenda-editor').waitFor({ state: 'detached' })
      assert.equal(await page.locator('.entry').count(), 9)
      await btn('Successivo').click()
      assert.equal(await page.locator('.entry').count(), 5)
      await btn('Settimana').click()
      await btn('Riepilogo settimana').click()
      await page.locator('.overview button').nth(2).click()
      await page.locator('.entry').filter({ hasText: 'Alba Neri' }).waitFor()
      if (width >= 1280) await page.locator('.rail button').filter({ hasText: 'Porta Venezia' }).click()
      else await page.getByLabel('Filtra per studio').selectOption('1')
      assert.equal(await page.locator('.entry').count(), 0)
      await btn('Giorno').focus()
      await page.keyboard.press('Alt+n')
      await page.locator('.agenda-editor').waitFor()
      await page.keyboard.press('Escape')
      await page.close()
      console.log(device, theme)
    }
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
}
