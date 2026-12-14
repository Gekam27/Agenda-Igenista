import { test } from '@playwright/test'
import { loadDemo, setUpVault } from './helpers'
test('x', async ({ page }) => {
  await setUpVault(page); await loadDemo(page)
  for (const r of process.env.R!.split(',')) {
    await page.goto('./#' + r); await page.waitForTimeout(600)
    console.log('=== ' + r + '\n' + await page.locator('body').ariaSnapshot())
  }
})
