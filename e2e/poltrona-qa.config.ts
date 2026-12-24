import { defineConfig } from '@playwright/test'

/**
 * In poltrona, Fase 4 (QA) — prova tra DUE PROCESSI Chromium sullo stack locale (Postgres + PostgREST veri).
 * Non fa parte dei job e2e della CI: serve Postgres 16 e PostgREST sul computer (vedi e2e/poltrona-stack/README.md).
 *   E2E_POLTRONA_STACK=1 npx playwright test -c e2e/poltrona-qa.config.ts --trace off
 * Senza E2E_POLTRONA_STACK la prova si salta.
 */
export default defineConfig({
  testDir: '.',
  testMatch: /poltrona-trasferimento\.spec\.ts/,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  globalSetup: './poltrona-qa/global.ts',
  use: { trace: 'off', locale: 'it-IT', timezoneId: 'Europe/Rome' },
})
