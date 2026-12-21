import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const root = 'design-artifacts/patients/'
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
const errors = []
try {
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
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(3500)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === origin && r.request().method() === 'GET'
        ? r.continue()
        : r.abort(),
    )
    const q = (s) => page.locator(s)
    const button = (name) => page.getByRole('button', { name, exact: true })
    for (const theme of ['light', 'dark']) {
      const shot = async (key) => {
        await page.waitForTimeout(70)
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll('.record,.book,.directory,dialog')]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .map((e) => e.className),
        )
        if (overflow.length) errors.push([device, theme, key, overflow])
        await page.mouse.move(0, 0)
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({
          path: root + device + '/' + theme + '-' + key + '.png',
          animations: 'disabled',
        })
      }
      await page.goto(origin + '/?pazienti&legacyChair&list&theme=' + theme)
      await q('.person').first().waitFor()
      assert.equal(await q('.person').count(), 13)
      await shot('list')
      await q('[data-id=p0]').click()
      await q('.record h1').waitFor()
      await shot('card')
      const contrasts = await page.evaluate(() => {
        const luminance = (rgb) =>
          rgb
            .match(/\d+/g)
            .slice(0, 3)
            .reduce((sum, x, i) => {
              const c = Number(x) / 255
              return (
                sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
              )
            }, 0)
        return ['.risk', '.chair', '.meta', '.identity h1', '.tools button'].map((selector) => {
          const el = document.querySelector(selector)
          let bg = el
          while (getComputedStyle(bg).backgroundColor === 'rgba(0, 0, 0, 0)') bg = bg.parentElement
          const a = luminance(getComputedStyle(el).color),
            b = luminance(getComputedStyle(bg).backgroundColor)
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        })
      })
      console.log('Contrasto minimo campionato', Math.min(...contrasts).toFixed(2))
      assert.ok(Math.min(...contrasts) >= 4.5)
      assert.ok(await page.evaluate(() => document.fonts.check('16px "Source Sans 3"')))
      await q('.upcoming .row button').first().click()
      assert.equal(await q('dialog .link').count(), 14)
      await shot('appointments')
      await q('dialog .link').first().click()
      assert.equal(await q('[name=time]').inputValue(), '10:45')
      await q('[name=time]').fill('11:00')
      await button('Salva appuntamento').click()
      assert.match(await q('.upcoming').innerText(), /11:00/)
      await q('.next').click()
      await q('[name=time]').fill('10:45')
      await button('Salva appuntamento').click()
      await q('.history .dated').first().click()
      await shot('visit')
      await button('Consulta ultimo sondaggio').click()
      await button('Confronta con 11 giugno 2026').click()
      assert.equal(await q('dialog tbody tr').count(), 6)
      await page.keyboard.press('Escape')
      const files =
        width < 760 ? q('.mobile-files') : q('.reference button').filter({ hasText: 'Foto e documenti' })
      await files.click()
      await shot('files')
      await page.getByLabel('Tipo di allegato').selectOption('Documento')
      assert.equal(await q('.file-grid button').count(), 7)
      await q('.file-grid button').first().click()
      await page.getByLabel('Didascalia').fill('Referto di esempio')
      await button('Salva didascalia').click()
      await q('.file-grid').getByText('Referto di esempio').waitFor()
      await page.keyboard.press('Escape')
      await button('Mostra').click()
      await shot('show')
      assert.doesNotMatch(await q('dialog').innerText(), /Bellini|Lattice|Sensibilità|Brera/)
      await page.keyboard.press('Escape')
      await button('In poltrona').click()
      await shot('chair')
      assert.ok(await q('.conclude').evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight))
      await q('[name=booking]').selectOption('next')
      await page.getByLabel('Note cliniche').fill('Visita di esempio')
      await q('[name=plaque]').fill('0')
      await button('Concludi e salva').click()
      assert.equal(await q('.history h2 small').innerText(), '13')
      assert.match(await q('.indices').innerText(), /0%/)
      assert.match(await q('.upcoming').innerText(), /Nessun appuntamento/)
      await button('Mostra tutte le 13 visite').click()
      assert.equal(await q('.history .dated').count(), 13)
      await q('.record').evaluate((e) => (e.scrollTop = e.scrollHeight))
      await q('.pin button').waitFor()
      await page.keyboard.press('Escape')
      const search = page.getByLabel('Cerca paziente')
      await page.getByLabel('Studio', { exact: true }).selectOption('2')
      assert.equal(await q('[data-id=p0]').count(), 0)
      assert.equal(await q('[data-id=p4]').count(), 1)
      await page.getByLabel('Studio', { exact: true }).selectOption('')
      await search.fill('Bellini')
      assert.equal(await q('.person').count(), 2)
      await search.focus()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await q('.record').waitFor()
      assert.match(await q('.meta').innerText(), /18.11.1994/)
      assert.doesNotMatch(await q('.record').innerText(), /Lattice|Visita di esempio/)
      await page.keyboard.press('Escape')
      await search.fill('')
      for (const [id, key] of [
        ['p3', 'incomplete'],
        ['p5', 'long'],
      ]) {
        await q('[data-id=' + id + ']').click()
        await shot(key)
        await page.keyboard.press('Escape')
      }
      await button('Nuovo paziente').click()
      await q('input[name=firstName]').fill('Marta')
      await q('input[name=lastName]').fill('Bellini')
      await button('Salva anagrafica').click()
      await q('[role=alert]').waitFor()
      await q('.check input').check()
      await button('Salva anagrafica').click()
      await q('.record').waitFor()
      assert.equal(await q('.person').count(), 14)
      await button('Modifica').click()
      await q('[name=archive]').check()
      await button('Salva anagrafica').click()
      assert.equal(await q('.person').count(), 1)
      assert.match(await q('.meta').innerText(), /Archiviato/)

      console.log(device, theme, errors)
    }
    if (['desktop', 'mobile'].includes(device) && existsSync(root + 'alba/' + device + '-card.png')) {
      await page.setViewportSize({ width: width * 2 + 72, height: height + 90 })
      for (const key of ['list', 'card']) {
        const pair = ['alba/' + device + '-' + key, device + '/light-' + key]
          .map(
            (n, i) =>
              '<div><h2>' +
              (i ? 'Nordic Clinical' : 'Alba') +
              '</h2><img src="data:image/png;base64,' +
              readFileSync(root + n + '.png').toString('base64') +
              '"></div>',
          )
          .join('')
        await page.setContent(
          '<style>body{display:flex;gap:24px;margin:0;padding:0 24px;background:#e5e5df;color:#163533}h2{font:500 22px/66px system-ui;margin:0}img{display:block}</style>' +
            pair,
        )
        await page.screenshot({ path: root + 'compare-' + device + '-' + key + '.png' })
      }
    }
    const keys = ['list', 'card', 'files', 'show', 'chair', 'incomplete', 'long', 'appointments', 'visit']
    const size = device === 'mobile' ? 134 : device === 'portrait' ? 154 : 192
    const imgs = ['light', 'dark'].flatMap((theme) =>
      keys.map(
        (key) =>
          '<img width="' +
          size +
          '" src="data:image/png;base64,' +
          readFileSync(root + device + '/' + theme + '-' + key + '.png').toString('base64') +
          '">',
      ),
    )
    await page.setViewportSize({
      width: keys.length * (size + 4),
      height: 2 * Math.ceil((height * size) / width + 4),
    })
    await page.setContent(
      '<style>body{display:grid;grid-template-columns:repeat(9,1fr);gap:4px;margin:0;background:#999}</style>' +
        imgs.join(''),
    )
    await page.screenshot({ path: root + 'review-' + device + '.png' })
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
