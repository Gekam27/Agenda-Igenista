import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const failures = []
try {
  for (const [width, height] of [
    [390, 844],
    [1440, 960],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      locale: 'it-IT',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(4000)
    page.on('pageerror', (err) => failures.push(String(err)))
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === origin && r.request().method() === 'GET'
        ? r.continue()
        : r.abort(),
    )
    await page.addInitScript(() => window.addEventListener('seat', (e) => (window.context = e.detail)))
    for (const view of ['oggi=c', 'agenda', 'pazienti&card=1', 'pazienti&p1', 'pazienti&p3']) {
      await page.goto(origin + '/?' + view + '&theme=' + (width === 390 ? 'light' : 'dark'))
      if (view === 'agenda')
        await page
          .locator(width < 760 ? '.entry' : '.event')
          .filter({ hasText: 'Marta Bellini' })
          .click()
      if (view.startsWith('pazienti&p')) await page.locator('[data-id=' + view.split('&')[1] + ']').click()
      const btn = page.getByRole('button', { name: 'In poltrona', exact: true })
      await btn.first().waitFor()
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: 'design-artifacts/chair-access/' + width + view + '.png' })
      await btn.first().click()
      const ctx = await page.evaluate(() => window.context)
      console.log(view, ctx?.id, ctx?.birth, ctx?.appointment, ctx?.time, ctx?.treatment, ctx?.studio)
      await page.locator('#seatDialog h1').first().waitFor()
      assert.equal(await page.locator('#seatDialog h1').first().innerText(), ctx.name)
      await page.screenshot({ path: 'design-artifacts/chair-access/' + width + view + '-inside.png' })
      await page.getByRole('button', { name: 'Esci dalla seduta' }).click()
      await page.getByRole('button', { name: 'Scarta ed esci' }).click()
      assert.equal(await page.locator('#seatDialog').count(), 0)
      if (!view.includes('&p')) {
        assert.equal(ctx.id, 'p0')
        assert.equal(ctx.appointment, 'next')
        assert.equal(ctx.time, '10:45')
        assert.equal(ctx.name, 'Marta Bellini')
        assert.equal(ctx.birth, '05/03/1988')
        assert.equal(ctx.treatment, 'Mantenimento parodontale')
        assert.equal(ctx.studio, 'Porta Venezia')
      } else if (view.endsWith('p1')) {
        assert.equal(ctx.birth, '18/11/1994')
        assert.equal(ctx.appointment, undefined)
      } else {
        assert.equal(ctx.birth, '')
        assert.equal(ctx.appointment, '2-5')
      }
    }
    await page.goto(origin + '/?pazienti&card=1')
    const press = (name) => page.getByRole('button', { name, exact: true }).click()
    await press('Fissa')
    await page.locator('[name=time]').fill('16:00')
    await press('Salva appuntamento')
    await press('In poltrona')
    await page.locator('dialog .link').first().waitFor()
    await page.screenshot({ path: 'design-artifacts/chair-access/' + width + 'two.png' })
    await page.locator('dialog .link').filter({ hasText: '16:00' }).click()
    await page.locator('#seatDialog h1').first().waitFor()
    const ctx = await page.evaluate(() => window.context)
    assert.equal(ctx.time, '16:00')
    assert.notEqual(ctx.appointment, 'next')
    console.log(width, 'second appointment ok')
  }
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
}
