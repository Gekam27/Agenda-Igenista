import { makeBoards } from './oggi-compare.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const root = 'design-artifacts/oggi'
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
const faults = []
const devices = [
  ['mobile', 390, 844],
  ['tablet', 820, 1180],
  ['desktop', 1440, 960],
]
try {
  for (const [device, width, height] of devices) {
    const page = await browser.newPage({
      viewport: { width, height },
      locale: 'it-IT',
      timezoneId: 'Europe/Rome',
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      hasTouch: device !== 'desktop',
    })
    page.setDefaultTimeout(4000)
    page.on('pageerror', (err) => faults.push(err.message))
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin && route.request().method() === 'GET')
        return route.continue()
      faults.push(route.request().url())
      return route.abort()
    })
    for (const theme of ['light', 'dark'])
      for (const v of ['a', 'b', 'c']) {
        await page.goto(origin + '/?legacyChair&oggi=' + v + '&theme=' + theme)
        await page.locator('.oggi.' + v).waitFor()
        await page.evaluate(() => document.fonts.ready)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        const font = v !== 'b' ? 'Source Sans 3' : 'Geist'
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('DOM.enable')
        await cdp.send('CSS.enable')
        const { root: doc } = await cdp.send('DOM.getDocument')
        for (const selector of ['h1', '.current .person strong', '.current time']) {
          const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: doc.nodeId, selector })
          const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
          const used = fonts.filter((f) => f.glyphCount > 0)
          assert.ok(
            used.length &&
              used.every((f) => f.isCustomFont && f.familyName.replace(/ ExtraLight$/, '') === font),
            selector,
          )
        }
        await cdp.detach()
        assert.equal(await page.locator('.row').count(), 8)
        const path = root + '/' + v + '/' + device + '-' + theme
        await mkdir(root + '/' + v, { recursive: true })
        await page.screenshot({ path: path + '.png' })
        // Sposta solo la barra fissa in fondo al documento per la vista estesa.
        await page.screenshot({
          path: path + '-full.png',
          fullPage: true,
          style: '@media(max-width:1099px){.oggi{position:relative}.oggi nav{position:absolute}}',
        })
        const action = page.getByRole('button', { name: 'In poltrona', exact: true })
        const box = await action.boundingBox()
        console.log(
          device,
          theme,
          v,
          box?.y,
          await page
            .locator('.row')
            .first()
            .evaluate((e) => e.getBoundingClientRect().top),
        )
        assert.ok(box && box.y + box.height < height - (device === 'desktop' ? 0 : 64))
        await page
          .getByRole('button', { name: 'Ascolta il giornale' })
          .or(page.getByRole('button', { name: 'Ascolta', exact: true }))
          .first()
          .waitFor()
        if (device === 'mobile') {
          await page.locator('.prep-button').click()
          await page.screenshot({ path: path + '-prep.png' })
          if (v !== 'c') await page.locator('.prep-button').click()
        }
        const inspector = v === 'c' && device !== 'mobile'
        if (v === 'c') {
          if (inspector) {
            const row = page.locator('.row-head').nth(2)
            const before = await row.boundingBox()
            await row.click()
            assert.deepEqual(await row.boundingBox(), before)
            await page.locator('.detail-name').filter({ hasText: 'Bianca Maria De Santis' }).waitFor()
            assert.equal(await page.getByRole('dialog').count(), 0)
          } else {
            await page.getByText('Settimana', { exact: true }).click()
          }
          await page.screenshot({ path: path + (inspector ? '-selected' : '-week') + '.png' })
          if (!inspector) await page.getByText('Settimana', { exact: true }).click()
          if (!inspector) await page.locator('.prep-button').click()
          await page.getByRole('checkbox').first().check()
          await page.screenshot({ path: path + '-checked.png' })
          await page.getByRole('checkbox').first().uncheck()
          if (!inspector) await page.locator('.prep-button').click()
          if (inspector) await page.locator('.row-head').first().click()
        }
        const first = inspector ? page.locator('.detail-name') : page.locator('.row-head').first()
        await first.focus()
        await page.keyboard.press('Enter')
        const dialog = page.getByRole('dialog')
        await dialog.getByText('Allergia al lattice').waitFor()
        await page.screenshot({ path: path + '-detail.png' })
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'hidden' })
        assert.ok(await first.evaluate((el) => document.activeElement === el))
        await action.click()
        await page.getByRole('dialog').getByRole('textbox').fill('Solo prova')
        await page.getByRole('button', { name: 'Salva e concludi' }).click()
        await page.locator('.current').getByText('Andrea Moretti').waitFor()
        if (device === 'mobile') await page.locator('.prep-button').click()
        await page.getByRole('checkbox').first().check()
        await page.locator('.row-head').nth(1).click()
        if (inspector) await page.getByText('Gestisci seduta').click()
        await page.getByRole('button', { name: 'Non presentato' }).click()
        await page.locator('.current').getByText('Bianca Maria De Santis').waitFor()
        await page.locator('.add').click()
        await page.screenshot({ path: path + '-form.png' })
        await page.getByLabel('Nome e cognome').fill('Nome di esempio')
        const save = page.getByRole('button', { name: 'Salva appuntamento' })
        await page.getByLabel('Ora', { exact: true }).fill('09:00')
        await save.click()
        await page.getByRole('alert').filter({ hasText: 'Orario già occupato' }).waitFor()
        await page.getByLabel('Ora', { exact: true }).fill('18:00')
        await save.click()
        assert.equal(await page.locator('.row').count(), 9)
        await page.getByRole('button', { name: 'Giorno dopo' }).click()
        assert.equal(await page.locator('.row').count(), 4)
      }
    await page.close()
  }
  const compare = await browser.newPage({ viewport: { width: 1440, height: 1060 } })
  await compare.goto(origin + '/?legacyChair&oggi=compare')
  for (const d of ['mobile', 'desktop', 'tablet']) {
    await compare.getByRole('button', { name: d, exact: true }).click()
    for (const name of ['Nordic Editorial', 'Nordic Precision', 'Nordic Clinical']) {
      const frame = compare.frameLocator('iframe[title="' + name + '"]')
      await frame.getByText('Marta Bellini', { exact: true }).first().waitFor()
      await frame
        .getByRole('heading', { name: 'Lunedì 14 dicembre' })
        .evaluate((el) => el.ownerDocument.fonts.ready.then(() => true))
    }
    await compare.screenshot({ path: root + '/pair-' + d + '.png', fullPage: true })
  }
  await compare.getByText('Tema scuro').click()
  await compare.frameLocator('iframe[title="Nordic Precision"]').locator('[data-theme=dark]').waitFor()
  await compare.close()
  assert.deepEqual(faults, [])
  await makeBoards(browser, root, devices)
} finally {
  await browser.close()
}
