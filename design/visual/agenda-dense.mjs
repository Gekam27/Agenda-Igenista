import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
try {
  for (const theme of ['light', 'dark'])
    for (const [device, width, height] of [
      ['desktop', 1440, 960],
      ['mobile', 390, 844],
      ['small', 320, 720],
      ['tablet', 820, 1180],
      ['landscape', 1180, 820],
    ]) {
      const p = await browser.newPage({
        viewport: { width, height },
        locale: 'it-IT',
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
      })
      p.setDefaultTimeout(3500)
      const errors = []
      p.on('pageerror', (e) => errors.push(e.message))
      await p.route('**/*', (r) =>
        new URL(r.request().url()).origin === origin && r.request().method() === 'GET'
          ? r.continue()
          : r.abort(),
      )
      await p.goto(origin + '/?agenda&scenario=dense&theme=' + theme)
      await p.locator('.agenda').waitFor()
      await p.evaluate(() => document.fonts.ready)
      const shot = async (n) => {
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width)
        await p.screenshot({
          path: 'design-artifacts/refine/dense/' + device + '-' + theme + '-' + n + '.png',
        })
      }
      console.log(device, theme)
      await shot('week')
      const cdp = await p.context().newCDPSession(p)
      await cdp.send('DOM.enable')
      await cdp.send('CSS.enable')
      const { root } = await cdp.send('DOM.getDocument')
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'h1' })
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
      assert.ok(
        fonts.some((f) => f.isCustomFont && f.familyName.startsWith('Source Sans 3') && f.glyphCount > 0),
      )
      await cdp.detach()
      assert.ok(await p.locator('.agenda').evaluate((el) => el.getAnimations({ subtree: true }).length === 0))

      if (width >= 1000) {
        const cells = p.locator('.today .event')
        assert.equal(await cells.count(), 17)
        assert.equal(await p.locator('.today .compact').count(), 6)
        assert.equal(await p.locator('.today .conflict').count(), 2)
        const boxes = await cells.evaluateAll((nodes) =>
          nodes.map((el) => el.getBoundingClientRect().toJSON()),
        )
        assert.ok(boxes.every((b, i) => b.height >= 44 && (!i || b.top >= boxes[i - 1].bottom)))
        const triple = p.locator('.today .conflict').first()
        await triple.focus()
        await p.keyboard.press('Enter')
        await p.locator('#visit-stress-6:focus').waitFor()
      } else {
        await p.getByRole('button', { name: 'Giorno', exact: true }).click()
      }
      const rows = p.locator('.entry')
      assert.equal(await rows.count(), 20)
      assert.equal(await p.locator('.collision').count(), 5)
      assert.equal(await p.locator('.entry .risk').count(), 2)
      assert.equal(await rows.evaluateAll((ns) => ns.every((n) => n.scrollWidth <= n.clientWidth + 1)), true)
      await rows.nth(6).evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await shot('overlap')
      const long = rows.filter({ hasText: 'De Santis Bernardi' })
      await long.focus()
      await p.keyboard.press('Enter')
      await p.locator('.detail h2').filter({ hasText: 'De Santis Bernardi' }).waitFor()
      await shot('patient')
      await p.keyboard.press('Escape')
      if (width < 760) {
        await p.locator('.mobile-tools button').filter({ hasText: 'Pazienti' }).click()
        await p.locator('.preview-section[open]').waitFor()
        await p.keyboard.press('Escape')
        assert.ok(
          await p
            .locator('.mobile-tools button')
            .evaluateAll((ns) => ns.every((n) => n.offsetHeight >= 44 && n.offsetWidth >= 44)),
        )
      }
      for (let i = 1; i <= 5; i++) {
        if (width >= 1280) await p.locator('.rail>button').nth(i).click()
        else await p.getByLabel('Filtra per studio').selectOption(String(i))
        assert.equal(await rows.count(), 4)
      }
      await p.getByRole('button', { name: 'Nuovo appuntamento' }).click()
      const dialog = p.locator('.agenda-editor')
      await dialog.getByLabel('Cerca paziente').fill('Anna')
      assert.equal(await dialog.locator('.ed-match').count(), 2)
      await p.keyboard.press('ArrowDown')
      assert.ok(
        await dialog
          .locator('.ed-match')
          .first()
          .evaluate((n) => document.activeElement === n),
      )
      await p.keyboard.press('Enter')
      await shot('form')
      await p.keyboard.press('Escape')
      assert.deepEqual(errors, [])
      await p.close()
    }
} finally {
  await browser.close()
}
