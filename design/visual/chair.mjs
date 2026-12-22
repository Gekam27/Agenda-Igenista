import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const root = 'design-artifacts/refinement/standard/'
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
const errors = []
try {
  for (const [device, width, height] of [
    ['mobile', 390, 844],
    ['desktop', 1440, 960],
    ['tablet', 820, 1180],
    ['landscape', 1180, 820],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      locale: 'it-IT',
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(4000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === origin && r.request().method() === 'GET'
        ? r.continue()
        : r.abort(),
    )
    const q = (s) => page.locator(s)
    const btn = (name) => page.getByRole('button', { name, exact: true })
    const click = (name) => btn(name).click()
    for (const theme of ['light', 'dark']) {
      const shot = async (n) => {
        await page.mouse.move(0, 0)
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(70)
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll('.sc-wrap,.sc-review,.sc-diary,.sc-sheet,.xf,.sc-actions')]
            .filter((e) => e.scrollWidth > e.clientWidth + 2)
            .map((e) => e.className),
        )
        if (overflow.length) errors.push([device, theme, n, overflow])
        await page.screenshot({
          path: root + device + '/' + theme + '-' + n + '.png',
          animations: 'disabled',
        })
      }
      await page.goto(origin + '/?poltrona=p0&theme=' + theme)
      await btn('Detta').waitFor()
      await shot('start')
      assert.ok(await page.evaluate(() => document.fonts.check('17px "Source Sans 3"')))
      await click('Detta')
      await q('.sc-live p').getByText('Sensibilità al freddo settore inferiore.').waitFor()
      await shot('voice')
      await click('Pausa voce')
      await click('Riprendi voce')
      await click('Ferma')
      assert.equal(await q('.sc-entry').count(), 1)
      await click('Annulla ultimo')
      await click('Carica 5 appunti di esempio')
      await page.waitForTimeout(500)
      await shot('diary')
      await page.evaluate(() => {
        window.actions = 0
        document.addEventListener('click', (e) => {
          if (e.target.closest('button,input')) window.actions++
        })
        document.addEventListener('change', (e) => {
          if (e.target.matches('select')) window.actions++
        })
      })
      await click('Rivedi')
      await click('Riordina con AI simulata')
      assert.ok(await q('.rv-check .sc-main').isDisabled())
      await shot('review')
      await click('Riferito dal paziente')
      await click('Confermo il dato')
      await click('Confermo il dato')
      await click('Approvo la bozza')
      await click('Approvo il testo')
      assert.equal(await page.evaluate(() => window.actions), 7)
      await shot('note')
      const finalNote = await q('[aria-label="Testo finale"]').inputValue()
      assert.match(finalNote, /Non utilizza lo scovolino/)
      assert.doesNotMatch(finalNote, /Marta|Lattice|Mantenimento parodontale/)
      await click('Trasferisci al PC')
      await shot('qr')
      await click('Simula scansione')
      await click('Conferma postazione')
      await click('Invia nota')
      await click('Computer')
      assert.equal(await q('.xf-note').count(), 0)
      await click('Mostra nota')
      await shot('pc')
      assert.equal(await q('.xf-note').innerText(), finalNote)
      assert.match(await q('.xf-note').innerText(), /18%/)
      await click('Simula copia')
      assert.equal(await page.evaluate(() => window.actions), 14)
      await click('Termina')
      await click('Telefono')
      await click('Torna alla nota')
      await click('Paziente')
      assert.equal(await q('[aria-label="Testo finale"]').inputValue(), '')
      await click('Richiamo')
      assert.match(await q('[aria-label="Testo finale"]').inputValue(), /Aprile 2027/)
      console.log(device, theme, errors)
    }
    const keys = ['start', 'voice', 'diary', 'review', 'note', 'qr', 'pc']
    const size = device === 'mobile' ? 128 : 190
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
    await page.setViewportSize({ width: 7 * (size + 4), height: 2 * Math.ceil((height * size) / width + 4) })
    await page.setContent(
      '<style>body{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin:0;background:#999}</style>' +
        imgs.join(''),
    )
    await page.screenshot({ path: root + 'review-' + device + '.png' })
    if (['desktop', 'mobile'].includes(device)) {
      await page.goto(origin + '/?pazienti&card=1&legacyChair')
      await click('In poltrona')
      await page.evaluate(() => document.fonts.ready)
      await page.mouse.move(0, 0)
      await page.setViewportSize({ width, height })
      await page.screenshot({ path: root + device + '/before.png' })
      const previews = ['before', 'light-diary']
        .map(
          (key, i) =>
            '<div><h2>' +
            (i ? 'Diario di seduta' : 'Modulo precedente') +
            '</h2><img src="data:image/png;base64,' +
            readFileSync(root + device + '/' + key + '.png').toString('base64') +
            '"></div>',
        )
        .join('')
      await page.setViewportSize({ width: width * 2 + 72, height: height + 90 })
      await page.setContent(
        '<style>body{display:flex;gap:24px;margin:0;padding:0 24px;background:#e5e5df;color:#163533}h2{font:500 22px/66px system-ui;margin:0}img{display:block}</style>' +
          previews,
      )
      await page.screenshot({ path: root + 'compare-' + device + '.png' })
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
