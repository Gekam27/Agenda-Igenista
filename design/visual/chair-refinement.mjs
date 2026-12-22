import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const root = 'design-artifacts/refinement/'
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
const totals = {},
  errors = []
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
        await page.waitForTimeout(80)
        const overflow = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              '.sc-wrap,.sc-review,.sc-diary,.sc-sheet,.xf,.rv,.rv-page article,.rv-check',
            ),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 2)
            .map((e) => e.className),
        )
        if (overflow.length) errors.push([device, theme, n, overflow])
        await page.screenshot({
          path: root + device + '/' + theme + '-' + n + '.png',
          animations: 'disabled',
        })
      }
      await page.goto(origin + '/?poltrona=p0&intensa&theme=' + theme)
      await q('.sc-entry').first().waitFor()
      assert.equal(await q('.sc-entry').count(), 25)
      await shot('diary')
      await click('Rivedi')
      await click('Riordina con AI simulata')
      await q('.rv-check').waitFor()
      await shot('review')
      assert.match(await q('.rv-nav').innerText(), /8 da chiarire/)
      assert.ok(await q('.rv-check .sc-main').isDisabled())
      const stat = await q('.rv-page article').evaluate((el) => ({
        px: el.scrollHeight - el.clientHeight,
        height: el.clientHeight,
        controls: el.closest('.rv').querySelectorAll('button,textarea,select,input').length,
        items: el.querySelectorAll('.rv-row').length,
        formFields: el.closest('.rv').querySelectorAll('textarea,input,select').length,
      }))
      await page.evaluate(() => {
        window.actions = 0
        document.addEventListener('click', (e) => {
          if (e.target.closest('button,input')) window.actions++
        })
        document.addEventListener('change', (e) => {
          if (e.target.matches('select')) window.actions++
        })
      })
      for (const n of [3, 5, 8, 11, 16, 19]) {
        const label = await q('.rv-detail small').first().innerText()
        assert.ok(label.includes('#' + n + ' '), label)
        if (n === 8) await shot('conflict')
        await click(
          n === 3
            ? 'Riferito dal paziente'
            : n === 8
              ? 'Tieni solo #8'
              : n === 11
                ? 'Tieni solo #23'
                : 'Escludi',
        )
      }
      await shot('fields')
      let fields = 0
      while (await btn('Confermo il dato').count()) {
        assert.ok(++fields <= 5)
        await click('Confermo il dato')
      }
      assert.equal(fields, 5)
      await click('Approvo la bozza')
      await click('Approvo il testo')
      stat.actions = await page.evaluate(() => window.actions)
      assert.equal(stat.actions, 13)
      totals[device] = stat
      const input = q('[aria-label="Testo finale"]')
      const finalNote = await input.inputValue()
      assert.match(finalNote, /Non utilizza lo scovolino/)
      assert.doesNotMatch(finalNote, /ventotto|28%|Marta|Lattice|pause brevi|pomeriggio|Forse fastidio/)
      assert.match(finalNote, /18%/)
      await page.waitForTimeout(100)
      await q('.sc-review').evaluate((el) => (el.scrollTop = 0))
      await shot('structured')
      await click('Discorsivo')
      assert.equal(await btn('Trasferisci al PC').count(), 0)
      const prose = await input.inputValue()
      assert.notEqual(prose, finalNote)
      assert.match(prose, /18%/)
      assert.doesNotMatch(prose, /ventotto|28%|Marta|Lattice|pause brevi|pomeriggio/)
      await q('.sc-review').evaluate((el) => (el.scrollTop = 0))
      await shot('prose')
      if (theme === 'light' && device === 'desktop') {
        writeFileSync(root + 'nota-strutturata.txt', finalNote)
        writeFileSync(root + 'nota-discorsiva.txt', prose)
      }
      await input.fill(prose + '\nRevisione manuale.')
      await click('Strutturato')
      assert.equal(await input.inputValue(), finalNote)
      await click('Discorsivo')
      assert.equal(await input.inputValue(), prose + '\nRevisione manuale.')
      await click('Strutturato')
      await click('Approvo il testo')
      if (device === 'mobile') {
        const phone = async () => {
          await page.setViewportSize({ width: 390, height: 844 })
          await click('Telefono')
        }
        const pc = async () => {
          await page.setViewportSize({ width: 1440, height: 960 })
          await click('Computer')
        }
        await click('Trasferisci al PC')
        await pc()
        await shot('pc-qr')
        await phone()
        await click('Simula scansione')
        await shot('phone-pair')
        const code = await q('.xf-code b').first().innerText()
        assert.match(code.replace(/\s/g, ''), /^\d{6}$/)
        await pc()
        assert.equal(await q('.xf-code b').first().innerText(), code)
        await shot('pc-pair')
        await phone()
        await click('Conferma postazione')
        await shot('preview')
        await click('Invia nota')
        await pc()
        assert.equal(await q('.xf-note').count(), 0)
        assert.doesNotMatch(await q('.xf').innerText(), /Marta|Bellini|18%|scovolino/)
        await shot('hidden')
        await click('Mostra nota')
        await shot('received')
        assert.equal(await q('.xf-note').innerText(), finalNote)
        assert.equal(await q('.xf-pc input,.xf-pc textarea').count(), 0)
        await click('Simula copia')
        await click('Termina')
        assert.equal(await q('.xf-note').count(), 0)
        await shot('end')
        await phone()
      }
      console.log(device, theme, stat)
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
  writeFileSync(root + 'after.json', JSON.stringify(totals))
} finally {
  await browser.close()
}
