import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const root = 'design-artifacts/chair-refine/day/'
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: 'it-IT',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin && r.request().method() === 'GET' ? r.continue() : r.abort(),
  )
  const q = (s) => page.locator(s)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const shot = async (n) => {
    if (n !== 'hold') await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    await page.screenshot({ path: root + n + '.png' })
  }
  const menu = async (n) => {
    await click('Opzioni')
    await click(n)
  }
  const switchTo = async (i) => {
    await menu('Cambia paziente')
    await q('.sc-option').nth(i).click()
  }
  const add = async (t) => {
    await click('Scrivi')
    await q('.sc-sheet textarea').fill(t)
    await click('Salva appunto')
  }
  await page.goto(origin + '/?poltrona=p0&intensa')
  await btn('Ultimo').waitFor()
  assert.equal(await q('.sc-entry').count(), 25)
  assert.equal(await q('.sc-entry em').count(), 8)
  assert.equal(await q('.sc-entry em').filter({ hasText: 'discordanza' }).count(), 2)
  await shot('25')
  const feed = q('.sc-feed')
  console.log('mobile', await feed.evaluate((e) => [e.scrollHeight, e.clientHeight]))
  await feed.evaluate((e) => (e.scrollTop = e.scrollHeight))
  for (let i = 1; i <= 2; i++) {
    await click('Ultimo')
    const box = page.getByLabel('Testo ultimo appunto')
    if (i === 1) await shot('ultimo')
    else {
      await q('details summary').click()
      assert.match(await q('details p').innerText(), /Rivedere/)
    }
    await box.fill('Correzione ' + i)
    await click('Salva')
    assert.match(await q('.sc-entry').first().innerText(), new RegExp('Correzione ' + i))
  }
  for (let i = 0; i < 5; i++) {
    await click('Pausa')
    await click('Riprendi seduta')
  }
  await menu('Simula chiusura accidentale')
  await shot('ripresa')
  await click('Scarta bozza')
  await click('Torna alla bozza')
  await click('Riprendi 25 appunti')
  assert.match(await q('.sc-entry').first().innerText(), /Correzione 2/)
  await menu('Tieni premuto per dettare')
  await click('Chiudi')
  await click('Tieni premuto')
  assert.equal(await q('.sc-entry').count(), 25)
  const box = await btn('Tieni premuto').boundingBox()
  await page.mouse.move(box.x + 34, box.y + 24)
  await page.mouse.down()
  await page.waitForTimeout(1750)
  await shot('hold')
  await page.mouse.up()
  assert.equal(await q('.sc-entry').count(), 26)
  await page.mouse.move(box.x + 34, box.y + 24)
  await page.mouse.down()
  await page.waitForTimeout(500)
  await page.mouse.move(1, 1)
  await page.mouse.up()
  await btn('Riprendi voce').waitFor()
  await click('Scarta')
  assert.equal(await q('.sc-entry').count(), 26)
  for (let i = 1; i <= 14; i++) {
    if (i < 13) {
      await switchTo(i)
      if (await q('.sc-sheet[aria-label="Senza appuntamento"]').count()) {
        await q('select[name=studio]').selectOption('Porta Venezia')
        await click('Inizia senza prenotazione')
      }
    } else {
      await switchTo(i === 13 ? 0 : 2)
      if (i === 13) await click('Riprendi 26 appunti')
      else await click('Riprendi 1 appunto')
      await menu('Senza appuntamento')
      await click('Inizia senza prenotazione')
    }
    assert.equal(await q('.sc-entry').count(), 0, 'seduta ' + i)
    await add('Prova numero ' + i + '.')
    assert.equal(await q('.sc-entry').count(), 1)
  }
  await switchTo(1)
  await click('Riprendi 1 appunto')
  assert.match(await q('.sc-person').innerText(), /18.11.1994/)
  assert.match(await q('.sc-entry').innerText(), /Prova numero 1\./)
  await switchTo(0)
  await click('Riprendi 26 appunti')
  assert.match(await q('.sc-person').innerText(), /05.03.1988/)
  assert.doesNotMatch(await feed.innerText(), /Prova numero/)
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.keyboard.press('Alt+u')
  await click('Annulla modifica')
  await page.keyboard.press('Alt+d')
  await btn('Ferma').waitFor()
  await page.keyboard.press('Alt+d')
  assert.equal(await q('.sc-entry').count(), 27)
  assert.deepEqual(errors, [])
  console.log(
    'OK · 25 appunti, 8 ambiguità, 2 correzioni, 5 interruzioni, 15 sedute, recupero, pressione e tastiera',
  )
} finally {
  await browser.close()
}
