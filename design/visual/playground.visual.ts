import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test as base, type Page } from '@playwright/test'

const preview = process.env.VISUAL_PREVIEW === '1'
const families = ['Source Sans 3', 'IBM Plex Sans', 'Geist', 'Manrope']

// Il CSS dichiarato da solo non rivela se il browser stia usando un fallback.
async function verifyFonts(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument')
  for (const family of families) {
    const sample = `[data-font="${family}"]`
    const column = `.typeface:has(${sample})`
    for (const selector of [sample, column + ' .note', column + ' .amount strong']) {
      await expect(page.locator(selector)).toBeVisible()
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
      // Chromium su macOS può aggiungere ExtraLight al nome interno dei file variabili.
      const rendered = fonts.filter(font => font.glyphCount > 0).map(font => ({
        family: font.familyName.replace(/ ExtraLight$/, ''),
        custom: font.isCustomFont,
      }))
      expect(new Set(rendered.map(font => font.family)), selector).toEqual(new Set([family]))
      expect(rendered.every(font => font.custom), selector).toBe(true)
    }
  }
  await cdp.detach()
}

const test = base.extend({
  page: async ({ context, page, baseURL }, run, info) => {
    if (info.config.updateSnapshots !== 'none' || info.project.ignoreSnapshots) {
      throw new Error('Non è consentito aggiornare o ignorare le baseline.')
    }
    const faults: string[] = []
    page.on('pageerror', error => faults.push(error.message))
    page.on('response', response => {
      if (!response.ok()) faults.push(`${response.status()} ${response.url()}`)
    })
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === baseURL && route.request().method() === 'GET') return route.continue()
      faults.push('Richiesta bloccata ' + url.origin)
      return route.abort()
    })
    await context.routeWebSocket('**/*', socket => {
      faults.push('WebSocket bloccato')
      return socket.close()
    })
    await page.clock.setFixedTime(new Date('2026-12-14T08:45:00+01:00'))
    await run(page)
    expect(faults).toEqual([])
  },
})

const headings = { type: 'Confronto tipografico', color: 'Colori', space: 'Spazi e superfici', components: 'Componenti' }

for (const [section, title] of Object.entries(headings)) {
  test(section, async ({ page, colorScheme }, info) => {
    const device = info.project.name.split('-')[0]
    await page.goto(`/?section=${section}&theme=${colorScheme}&device=${device}`)
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
    await expect(page.locator('[data-ready="true"]')).toHaveAttribute('data-theme', colorScheme!)
    await expect(page.getByRole('main')).toHaveAttribute('data-device', device)
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
    // Il controllo dell'overflow da solo non rileva etichette spezzate a metà parola.
    const fragments = await page.getByRole('navigation').getByRole('button').evaluateAll(buttons =>
      buttons.flatMap(button => {
        const node = button.firstChild
        if (!(node instanceof Text)) return []
        const range = document.createRange()
        return [...node.data.matchAll(/\S+/g)].filter(match => {
          range.setStart(node, match.index)
          range.setEnd(node, match.index + match[0].length)
          return range.getClientRects().length > 1
        }).map(match => match[0])
      }),
    )
    expect(fragments, 'Parole spezzate nella navigazione').toEqual([])
    if (section === 'type') await verifyFonts(page)

    const name = section + '.png'
    if (preview) {
      const path = join(info.project.outputDir, info.project.name, name)
      await page.screenshot({ path, fullPage: true, animations: 'disabled', caret: 'hide', scale: 'css' })
      await info.attach(name, { path, contentType: 'image/png' })
    } else {
      const path = info.snapshotPath(name, { kind: 'screenshot' })
      expect(existsSync(path), `Baseline non approvata o assente: ${path}`).toBe(true)
      await expect(page).toHaveScreenshot(name, { fullPage: true })
    }
  })
}

test('interazioni', async ({ page }) => {
  await page.goto('/?section=type&theme=light&device=mobile')
  for (const size of [14, 18]) {
    await page.getByRole('button', { name: size + ' px', exact: true }).click()
    const notes = page.locator('.typeface .note')
    await expect(notes).toHaveCount(families.length)
    for (const note of await notes.all()) await expect(note).toHaveCSS('font-size', size + 'px')
  }
  await page.getByRole('button', { name: 'Scuro', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Scuro', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Tablet', exact: true }).click()
  await expect(page.locator('[data-device="tablet"]')).toBeVisible()
  await page.getByRole('button', { name: 'Componenti', exact: true }).click()
  const input = page.getByRole('textbox', { name: 'Promemoria' })
  const original = await input.inputValue()
  await input.fill('Promemoria di prova')
  const check = page.getByRole('checkbox', { name: 'Materiale pronto' })
  await check.check()
  await expect(check).toBeChecked()
  await page.getByRole('button', { name: 'Salva prova' }).click()
  await expect(page.getByRole('status')).toHaveText('Prova salvata')
  await page.getByRole('button', { name: 'Ripristina' }).click()
  await expect(input).toHaveValue(original)
  await expect(check).not.toBeChecked()
  await expect(page.getByRole('status')).toBeEmpty()
})
