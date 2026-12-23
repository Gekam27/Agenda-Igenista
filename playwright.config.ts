import { defineConfig, devices } from '@playwright/test'

// Test end-to-end nel browser, sulla build di produzione (vite preview).
// Telefono (iPhone-like, viewport 390x844), tema chiaro e scuro.
const phone = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'telefono-chiaro', testIgnore: /sync\.spec|poltrona-trasferimento/, use: { ...phone, colorScheme: 'light' } },
    { name: 'telefono-scuro', testIgnore: /sync\.spec|poltrona-trasferimento/, use: { ...phone, colorScheme: 'dark' } },
    // build con il cloud configurato verso un Supabase finto (npm run build:e2e-sync)
    {
      name: 'sync',
      testMatch: /sync\.spec/,
      use: { ...phone, colorScheme: 'light', baseURL: 'http://localhost:4174/', serviceWorkers: 'block' },
    },
    // iPhone (Safari/WebKit): solo se il browser è installato (job CI e2e-iphone)
    ...(process.env.E2E_IPHONE
      ? [{
          name: 'iphone',
          testIgnore: /sync\.spec|faceid\.spec|blocco\.spec|poltrona-trasferimento/,
          // I test del blocco usano orologio finto, ricarica e visibilità simulata: su WebKit
          // Playwright non li riproduce come un iPhone vero. Restano su Chrome; lo sblocco cambierà comunque.
          grepInvert: /frase sbagliata/,
          use: { ...devices['iPhone 15'] },
        }]
      : []),
  ],
  webServer: [
    {
      command: 'npx vite preview --host localhost --port 4173 --strictPort',
      url: 'http://localhost:4173/',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node e2e/serve.mjs dist-sync 4174',
      url: 'http://localhost:4174/',
      reuseExistingServer: !process.env.CI,
    },
  ],
})
