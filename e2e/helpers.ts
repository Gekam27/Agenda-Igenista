import { expect, type Page } from '@playwright/test'

export const PASS = 'gatto lampada fiume settembre prova'

/** Raccoglie errori JS e console.error: un test fallisce se ce ne sono. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const t = m.text()
    // Il service worker in preview può non registrarsi in modo pulito: non è un bug dell'app.
    if (/service ?worker|sw\.js/i.test(t)) return
    // risposte HTTP di errore provocate apposta dal test (es. codice sbagliato): le controlla il test stesso
    if (/^Failed to load resource: the server responded with a status of 4\d\d/.test(t)) return
    errors.push(`console: ${t}`)
  })
  return errors
}

/** I dialoghi confirm() dell'app: rispondi sì. */
export function acceptDialogs(page: Page) {
  page.on('dialog', (d) => d.accept())
}

/** Primo avvio: crea la cassaforte, supera la chiave di recupero e salta il suggerimento del blocco. */
export async function setUpVault(page: Page): Promise<string> {
  const key = await setUpToLockOffer(page)
  await skipLockOffer(page)
  return key
}

/** Come setUpVault, ma si ferma al suggerimento del blocco. */
export async function setUpToLockOffer(page: Page): Promise<string> {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Proteggi i dati dei pazienti' })).toBeVisible()
  await page.getByLabel('Frase segreta', { exact: true }).fill(PASS)
  await page.getByLabel('Ripeti la frase segreta').fill(PASS)
  await page.getByRole('button', { name: 'Continua' }).click()
  await expect(page.getByRole('heading', { name: 'La tua chiave di recupero' })).toBeVisible({ timeout: 30_000 })
  const key = (await page.getByLabel('Chiave di recupero').textContent())!.trim()
  await page.getByLabel("L'ho scritta e messa al sicuro").check()
  await page.getByRole('button', { name: 'Continua' }).click()
  return key
}

export const lockOffer = (page: Page) => page.getByRole('heading', { name: "Vuoi bloccare l'app?" })

/** Primo avvio: il suggerimento del blocco si può sempre saltare. */
export async function skipLockOffer(page: Page) {
  await expect(lockOffer(page)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Non ora' }).click()
}

export async function loadDemo(page: Page) {
  await go(page, '/impostazioni')
  await page.getByRole('button', { name: 'Carica dati di esempio' }).click()
  await expect(page.getByText('Dati di esempio caricati')).toBeVisible({ timeout: 30_000 })
}

export async function unlock(page: Page, pass = PASS) {
  await page.getByLabel('Frase segreta', { exact: true }).fill(pass)
  await page.getByRole('button', { name: 'Apri', exact: true }).click()
}

/**
 * Va a una schermata dell'app cambiando solo l'hash, come farebbe un link interno.
 * (page.goto su Safari/WebKit a volte ricarica la pagina, e una ricarica blocca la cassaforte.)
 */
export async function go(page: Page, hash: string) {
  const h = hash.replace(/^\.?\/?#?/, '#').replace(/^#(?!\/)/, '#/')
  if (!page.url().startsWith('http')) return void (await page.goto('./' + h))
  await page.evaluate((x) => new Promise<void>((done) => {
    location.hash = x
    setTimeout(done, 50)
  }), h)
}

/** Il blocco all'apertura è facoltativo (spento di serie): lo accende per i test che lo provano. */
export async function enableLock(page: Page) {
  await go(page, '/impostazioni#sicurezza')
  const box = page.getByRole('checkbox', { name: /Chiedi frase segreta o Face ID all'apertura/ })
  await box.click()
  await expect(page.getByText("Blocco all'apertura attivo")).toBeVisible({ timeout: 30_000 })
}
