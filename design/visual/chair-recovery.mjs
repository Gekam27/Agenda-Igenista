import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const origin = process.env.LAB_URL || 'http://127.0.0.1:5184'
assert.match(origin, /^http:\/\/127\.0\.0\.1:518[45]$/)
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: 'it-IT',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(3600)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin && r.request().method() === 'GET' ? r.continue() : r.abort(),
  )
  const q = (s) => page.locator(s)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const menu = async (name) => {
    await click('Opzioni')
    await click(name)
  }
  await page.goto(origin + '/?poltrona=p0&intensa')
  await click('Rivedi')
  await page.getByLabel('Ricorda il metodo', { exact: false }).check()
  await click('Riordina con AI simulata')
  await click('Verifica successiva')
  assert.match(await q('.rv-detail').innerText(), /#5 /)
  await click('Verifica precedente')
  await click('Originale 1')
  assert.match(await q('.rv-detail').innerText(), /#1 /)
  await click('Modifica 1')
  const corrected = 'Riferisce sensibilità al freddo nel settore inferiore. Test di correzione.'
  await page.getByLabel('Correzione', { exact: true }).fill(corrected)
  await click('Salva modifica')
  await click('Annulla modifica')
  assert.doesNotMatch(await btn('Originale 1').innerText(), /Test di correzione/)
  await q('.rv header div button').last().click()
  assert.match(await btn('Originale 1').innerText(), /Test di correzione/)
  await click('Diario')
  await click('Torna al diario')
  await menu('Simula chiusura accidentale')
  await click('Riprendi 25 appunti')
  await click('Rivedi')
  assert.match(await btn('Originale 1').innerText(), /Test di correzione/)
  await click('Riferito dal paziente')
  await click('Escludi')
  await click('Conferma #8')
  await click('Tieni solo #23')
  await click('Verificato')
  await click('Escludi')
  await click('Escludi')
  await click('Confermo il dato')
  await click('Confermo il dato')
  assert.ok(await btn('Confermo il dato').isDisabled())
  await click('Solo testo')
  await click('Diario')
  await click('Torna al diario')
  for (let i = 1; i <= 2; i++) {
    await menu('Senza appuntamento')
    await click('Inizia senza prenotazione')
    assert.equal(await q('.sc-entry').count(), 0)
    await click('Scrivi')
    await q('.sc-sheet textarea').fill('Appunto ' + i)
    await click('Salva appunto')
  }
  await menu('Cambia paziente')
  await q('.sc-return').first().click()
  await click('Riprendi 1 appunto')
  assert.match(await q('.sc-entry').innerText(), /Appunto 1/)
  await click('Rivedi')
  await click('Approvo la bozza')
  await click('Approvo il testo')
  await click('Trasferisci al PC')
  await click('Turno')
  await click('Simula scansione')
  await click('Conferma postazione')
  await click('Invia nota')
  await click('Cambia paziente')
  await click('Conferma chiusura')
  await click('Cambia paziente')
  await q('.sc-option').filter({ hasText: '18/11/1994' }).click()
  await click('Scrivi')
  await q('.sc-sheet textarea').fill('Altro studio')
  await click('Salva appunto')
  await click('Rivedi')
  await click('Approvo la bozza')
  await click('Approvo il testo')
  await click('Trasferisci al PC')
  await btn('Simula scansione').waitFor()
  assert.equal(await btn('Sblocca dal telefono').count(), 0)
  assert.deepEqual(errors, [])
  console.log('OK · sorgente, annulla e ripristina, bozza, conflitto, visite libere, revoca al cambio studio')
} finally {
  await browser.close()
}
