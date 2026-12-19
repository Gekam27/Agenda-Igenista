import { defineConfig } from '@playwright/test'

const preview = process.env.VISUAL_PREVIEW === '1'
const full = process.env.VISUAL_FULL === '1'
const baseURL = 'http://127.0.0.1:5185'

if (process.argv.some(arg => /^(-u|--update-snapshots|--ignore-snapshots)(=|$)/.test(arg))) {
  throw new Error('Baseline in sola lettura. Usa npm run visual:preview per proporre nuove immagini.')
}
if (!preview && process.platform !== 'linux') {
  throw new Error('Confronto riservato a Chromium su Linux. Per la revisione locale usa npm run visual:preview.')
}

const sizes: [string, number, number][] = [
  ['mobile', 390, 844],
  ['tablet', 820, 1180],
  ['desktop', 1440, 960],
]
if (full) {
  sizes.push(
    ['mobile-small', 320, 720],
    ['mobile-large', 430, 932],
    ['tablet-landscape', 1180, 820],
    ['desktop-laptop', 1280, 800],
  )
}

export default defineConfig({
  testDir: './design/visual',
  testMatch: '**/*.visual.ts',
  forbidOnly: true,
  workers: 2,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'design-artifacts/report', open: 'never' }]],
  outputDir: preview ? 'design-artifacts/preview' : 'design-artifacts/results',
  snapshotPathTemplate: '{testDir}/baselines/chromium-linux/{projectName}/{arg}{ext}',
  updateSnapshots: 'none',
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      maxDiffPixels: 0,
      threshold: 0.1,
    },
  },
  use: {
    baseURL,
    browserName: 'chromium',
    channel: process.platform === 'darwin' ? 'chrome' : undefined,
    deviceScaleFactor: 1,
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
  },
  projects: sizes.flatMap(([label, width, height]) =>
    (['light', 'dark'] as const).map(colorScheme => ({
      name: `${label}-${colorScheme}`,
      use: {
        colorScheme,
        viewport: { width, height },
        hasTouch: !label.startsWith('desktop'),
        isMobile: label.startsWith('mobile'),
      },
    })),
  ),
  webServer: {
    command: 'npm run design:build && npm run design:preview',
    url: baseURL,
    reuseExistingServer: false,
  },
})
