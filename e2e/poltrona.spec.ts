import { expect, test, type Page } from '@playwright/test'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

/** In poltrona, Nordic Clinical sui motori delle Fasi 1, 2 e 3. Solo dati sintetici, microfono simulato. */

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` })
}

/** Nessun contenuto della seduta esce di lato. */
async function fits(page: Page) {
  const wide = await page.evaluate(() =>
    [...document.querySelectorAll('.seat, .sc-wrap, .sc-diary, .sc-feed, .rv-page article, .rv-check, .sc-sheet')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.className),
  )
  expect(wide).toEqual([])
}

/** Dal primo appuntamento di oggi. Restituisce l'indirizzo della seduta. */
async function openSeat(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-14T08:30:00'))
  await setUpVault(page)
  await loadDemo(page)
  await go(page, '#/')
  const url = (await page.getByRole('link', { name: 'In poltrona' }).first().getAttribute('href'))!
  await page.getByRole('link', { name: 'In poltrona' }).first().click()
  await expect(page.getByRole('button', { name: 'Esci dalla seduta' })).toBeVisible()
  return url
}

const sheet = (page: Page, name: string) => page.getByRole('dialog', { name })

async function write(page: Page, text: string) {
  await page.getByRole('button', { name: 'Scrivi', exact: true }).click()
  const field = sheet(page, 'Scrivi appunto').getByRole('textbox', { name: 'Appunto' })
  await expect(field).toBeFocused() // senza fuoco nel campo l'iPhone non apre la tastiera
  await field.fill(text)
  await page.getByRole('button', { name: 'Salva appunto' }).click()
  await expect(page.locator('.sc-entry', { hasText: text })).toBeVisible()
}

test('in poltrona: diario, revisione, approvazione e fine seduta', async ({ page }) => {
  const errors = watchErrors(page)
  const url = await openSeat(page)
  const who = (await page.getByRole('heading', { level: 1 }).textContent())!
  await shot(page, '1-vuota')
  await fits(page)

  await write(page, 'La paziente riferisce sensibilità al freddo')
  await write(page, 'Non sanguina al sondaggio sul 26')
  // frase rapida
  await page.getByRole('button', { name: 'Frasi rapide', exact: true }).click()
  await page.getByRole('button', { name: '+ Placca interprossimale abbondante' }).click()
  // indici
  await page.getByRole('button', { name: 'Indici e sondaggio' }).click()
  await page.getByLabel('Placca (%)').fill('20')
  await shot(page, '2-rilevazioni')
  await page.getByRole('button', { name: 'Inserisci indici' }).click()
  await expect(page.locator('.sc-entry', { hasText: 'Placca 20%' })).toBeVisible()
  // solo personale: blocco separato
  await page.getByRole('button', { name: 'Altri strumenti' }).click()
  await page.getByRole('button', { name: 'Promemoria personale' }).click()
  await sheet(page, 'Promemoria personale').getByRole('textbox', { name: 'Appunto' }).fill('Ama parlare del suo cane Argo')
  await page.getByRole('button', { name: 'Salva appunto' }).click()
  await expect(page.getByRole('region', { name: 'Solo personali' })).toContainText('Argo')
  // correzione di un appunto, con l'originale conservato
  await page.locator('.sc-entry', { hasText: 'Non sanguina' }).click()
  await sheet(page, 'Correggi appunto').getByRole('textbox', { name: 'Appunto' }).fill('Non sanguina al sondaggio sul 36')
  await shot(page, '3-correzione')
  await page.getByRole('button', { name: 'Salva appunto' }).click()
  await expect(page.locator('.sc-entry', { hasText: 'sul 36' }).locator('.sc-denial')).toBeVisible()
  // annulla ultimo e ripristina
  await page.getByRole('button', { name: 'Annulla ultimo' }).click()
  await expect(page.getByText('Argo')).toBeHidden()
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click()
  await expect(page.getByText('Argo')).toBeVisible()
  await shot(page, '4-diario')
  await fits(page)

  // revisione
  await page.getByRole('button', { name: 'Rivedi', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Rivedi la bozza' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Bozza completa' })).toContainText('Informazioni riferite dal paziente')
  await shot(page, '5-revisione')
  await fits(page)
  const approve = page.getByRole('button', { name: 'Approvo la nota' })
  const confirm = page.getByRole('button', { name: /^(Verificato|Lascia senza sezione|Confermo il dato)$/ })
  for (let i = 0; i < 12 && !(await approve.isVisible() && (await approve.isEnabled())); i++) {
    if (await confirm.first().isVisible()) await confirm.first().click()
    await page.waitForTimeout(150)
  }
  await shot(page, '6-pronta')
  await approve.click()

  // documenti: la nota per lo studio non contiene il personale
  await expect(page.getByRole('heading', { name: 'Nota clinica per lo studio' })).toBeVisible()
  await expect(page.locator('.sc-doc')).toContainText('Non sanguina al sondaggio sul 36')
  await expect(page.locator('.sc-doc')).not.toContainText('Argo')
  await expect(page.locator('.sc-doc')).toContainText('Indice di placca · 20%')
  await shot(page, '7-documenti')
  await page.getByRole('button', { name: 'Paziente', exact: true }).click()
  await expect(page.locator('.sc-doc')).not.toContainText('Argo')
  await page.getByRole('button', { name: 'Personale', exact: true }).click()
  await expect(page.locator('.sc-doc')).toContainText('Argo')
  await page.getByRole('button', { name: 'Fine', exact: true }).click()
  await page.getByRole('button', { name: 'Fine seduta' }).click()
  await expect(page.getByText('Seduta salvata')).toBeVisible()

  // in cartella: nota approvata e placca, mai il personale
  await go(page, '#/pazienti')
  await page.getByRole('searchbox').fill(who.split(' ')[1])
  await page.getByText(new RegExp(who.split(' ')[1])).first().click()
  await expect(page.getByText(/Non sanguina al sondaggio sul 36/).first()).toBeVisible()
  await expect(page.getByText(/Argo/)).toHaveCount(0)
  // riaprendo, la seduta è chiusa e di sola lettura
  await go(page, url)
  await expect(page.getByText(/Seduta chiusa/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Scrivi', exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('in poltrona: il sondaggio completo si salva da solo e resta con le note', async ({ page }) => {
  const errors = watchErrors(page)
  const url = await openSeat(page)
  const openChart = async () => {
    await page.getByRole('button', { name: 'Indici e sondaggio' }).click()
    await page.getByRole('button', { name: 'Sondaggio parodontale completo' }).click()
  }
  await openChart()
  for (const n of ['6', '12']) {
    const b = (await page.locator('.perio-key', { hasText: new RegExp(`^${n}$`) }).boundingBox())!
    expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
  // 18 e 17: 12 siti a raffica, sanguinamento sull'ultimo
  const seq = [3, 2, 3, 4, 2, 3, 5, 3, 2, 3, 2, 6]
  for (const n of seq) await page.locator('.perio-key', { hasText: new RegExp(`^${n}$`) }).click()
  await page.getByRole('button', { name: /Sanguina/ }).first().click()
  await shot(page, '8-sondaggio')
  await page.getByRole('button', { name: 'Torna al diario' }).click()
  await write(page, 'Sondaggio eseguito')
  // fine senza approvare: gli appunti restano sul dispositivo e non entrano in cartella
  await page.getByRole('button', { name: 'Esci dalla seduta' }).click()
  await shot(page, '9-uscita')
  await page.getByRole('button', { name: 'Fine seduta, rivedo la nota dopo' }).click()
  await expect(page.getByText('La nota resta da rivedere')).toBeVisible()

  await go(page, url)
  await expect(sheet(page, 'Riprendi bozza')).toBeVisible()
  await shot(page, '10-ripresa')
  await page.getByRole('button', { name: 'Riprendi 1 appunto' }).click()
  await expect(page.locator('.sc-entry', { hasText: 'Sondaggio eseguito' })).toBeVisible()
  await openChart()
  for (const [i, n] of seq.slice(0, 6).entries()) {
    await expect(page.getByRole('group', { name: 'Siti del dente' }).getByRole('button').nth(i)).toHaveAccessibleName(new RegExp(`: ${n}$`))
  }
  expect(errors).toEqual([])
})

test('in poltrona: ambiguità da risolvere prima di approvare', async ({ page }) => {
  const errors = watchErrors(page)
  await openSeat(page)
  await write(page, 'Placca 20%')
  await write(page, 'Placca 35%')
  await page.getByRole('button', { name: 'Rivedi', exact: true }).click()
  await expect(page.getByText('2 da chiarire')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approvo la nota' })).toBeHidden() // sul telefono compare quando è pronta
  await shot(page, '11-contraddizione')
  await page.getByRole('button', { name: 'Tieni solo #2' }).click()
  await expect(page.getByText('Escluso', { exact: true })).toBeVisible()
  // annulla e ripeti la modifica della bozza
  await page.getByRole('button', { name: 'Annulla modifica' }).click()
  await page.getByRole('button', { name: 'Ripeti modifica' }).click()
  const verified = page.getByRole('button', { name: 'Verificato' })
  if (await verified.isVisible()) await verified.click()
  await page.getByRole('button', { name: 'Approvo la nota' }).click()
  await expect(page.locator('.sc-doc')).toContainText('Placca 35%')
  await expect(page.locator('.sc-doc')).not.toContainText('20%')
  expect(errors).toEqual([])
})

test('in poltrona: dettatura, pausa, scarto e ripresa dopo un ricaricamento', async ({ page }) => {
  test.skip(test.info().project.name === 'iphone', 'Safari non offre il riconoscimento sul dispositivo: lì si usa la tastiera')
  const errors = watchErrors(page)
  // Riconoscitore finto sul dispositivo: nessun microfono e nessun audio.
  await page.addInitScript(() => {
    class Fake {
      onresult?: (e: unknown) => void
      onend?: () => void
      onstart?: () => void
      processLocally = false
      static available = async () => 'available'
      static install = async () => true
      start() {
        ;(window as unknown as { voce: Fake }).voce = this
        setTimeout(() => this.onstart?.(), 0)
      }
      stop() {
        setTimeout(() => this.onend?.(), 0)
      }
      abort() {
        setTimeout(() => this.onend?.(), 0)
      }
      say(text: string, isFinal: boolean) {
        const r = Object.assign([{ transcript: text, confidence: 0.9 }], { isFinal })
        this.onresult?.({ resultIndex: 0, results: [r] })
      }
    }
    const w = window as unknown as Record<string, unknown>
    w.SpeechRecognition = Fake
    w.webkitSpeechRecognition = Fake
  })
  const say = (t: string, end = true) =>
    page.evaluate(([text, fin]) => (window as unknown as { voce: { say(t: string, f: boolean): void } }).voce.say(text as string, fin as boolean), [t, end] as const)
  const url = await openSeat(page)
  await page.getByRole('button', { name: 'Detta', exact: true }).click()
  await page.getByRole('button', { name: 'Ho capito, inizia a dettare' }).click()
  await expect(page.getByText('In ascolto')).toBeVisible()
  await say('gengiva arrossata nel quinto sestante')
  await expect(page.locator('.sc-entry', { hasText: 'Gengiva arrossata' })).toBeVisible()
  // scarta: la frase in corso sparisce, quella già inserita resta
  await say('frase sbagliata', false)
  await expect(page.locator('.sc-live')).toContainText('frase sbagliata')
  await shot(page, '12-ascolto')
  await page.getByRole('button', { name: 'Scarta', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Detta', exact: true })).toBeVisible()
  await expect(page.locator('.sc-entry')).toHaveCount(1)
  // pausa a metà: la frase resta, segnata come interrotta
  await page.getByRole('button', { name: 'Detta', exact: true }).click()
  await say('tasca 5 mm sul', false)
  await page.getByRole('button', { name: 'Pausa voce' }).click()
  await expect(page.getByText('Dettatura in pausa')).toBeVisible()
  await expect(page.locator('.sc-entry', { hasText: 'Frase interrotta' })).toBeVisible()
  await page.getByRole('button', { name: 'Ferma', exact: true }).click()
  expect(errors).toEqual([])
  // app chiusa e riaperta: gli appunti ci sono ancora
  await page.reload()
  await go(page, url)
  await page.getByRole('button', { name: 'Riprendi 2 appunti' }).click()
  await expect(page.locator('.sc-entry')).toHaveCount(2)
})
