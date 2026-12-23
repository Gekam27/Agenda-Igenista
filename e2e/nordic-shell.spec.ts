import { expect, test } from '@playwright/test'
import { setUpVault, watchErrors } from './helpers'

test('la navigazione resta utilizzabile passando dal telefono al computer', async ({ page }) => {
  const errors = watchErrors(page)
  await setUpVault(page)
  const nav = page.getByRole('navigation', { name: 'Navigazione principale' })
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const path of ['agenda', 'pazienti', 'recap', 'impostazioni', '']) {
      const link = nav.locator(`a[href="#/${path}"]`)
      await link.click()
      await expect(link).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('main').first()).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (path === 'impostazioni') {
        for (const target of ['studi', 'lavoro', 'trattamenti']) {
          await expect(page.locator(`main a[href="#/${target}"]`).first()).toBeVisible()
        }
      }
    }
  }
  expect(errors).toEqual([])
})
