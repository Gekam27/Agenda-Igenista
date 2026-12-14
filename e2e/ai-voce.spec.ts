import { expect, test } from '@playwright/test'
import { loadDemo, setUpVault, watchErrors } from './helpers'

test('esporta per la tua AI: testo anonimo copiato', async ({ page }) => {
  const errors = watchErrors(page)
  // appunti finti: funziona uguale su Chrome e Safari
  await page.addInitScript(() => {
    const w = window as unknown as { __copied: string }
    w.__copied = ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { w.__copied = t }, readText: async () => w.__copied } })
  })
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00'))
  await setUpVault(page)
  await loadDemo(page)
  await page.goto('./#/')
  await page.getByRole('link', { name: /Per la tua AI/ }).click()
  const preview = page.getByRole('region', { name: 'Anteprima' })
  await expect(preview).toContainText('14')
  await page.getByRole('button', { name: 'Copia il testo' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __copied: string }).__copied.length)).toBeGreaterThan(0)
  const text = await page.evaluate(() => (window as unknown as { __copied: string }).__copied)
  expect(text.length).toBeGreaterThan(200)
  // anonimo: niente nomi e cognomi dei pazienti del giorno, niente telefoni
  for (const nome of ['Barbieri', 'Rinaldi', 'Moretti', 'Rossi', 'Giorgio', 'Alessia']) expect(text).not.toContain(nome)
  expect(text).not.toMatch(/\d{3}\s?\d{3}\s?\d{4}/)

  await page.getByRole('radio', { name: 'Settimana' }).click()
  await expect(preview).toContainText(/14.*20|dic/)
  // dalla scheda di un paziente: storia anonima
  await page.goto('./#/pazienti')
  await page.getByText(/Barbieri Giorgio/).click()
  const pid = page.url().split('#/pazienti/')[1]
  await page.goto(`./#/esporta-ai?paziente=${pid}`)
  await page.getByRole('radio', { name: 'Paziente' }).click()
  await expect(preview).not.toContainText('Barbieri')
  await expect(preview).toContainText(/placca|Placca/)
  expect(errors).toEqual([])
})

test('giornale parlato: legge la giornata con la voce italiana', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(() => {
    const said: string[] = []
    ;(window as unknown as { __said: string[] }).__said = said
    class U { text: string; lang = ''; rate = 1; voice = null; onend?: () => void; onerror?: () => void; onstart?: () => void
      constructor(t: string) { this.text = t } }
    const synth = {
      speaking: false, pending: false, paused: false,
      getVoices: () => [{ name: 'Alice', lang: 'it-IT', localService: true, default: true, voiceURI: 'Alice' }],
      speak(u: U) { said.push(u.text); this.speaking = true; u.onstart?.(); setTimeout(() => { this.speaking = false; u.onend?.() }, 300) },
      cancel() { this.speaking = false }, pause() {}, resume() {},
      addEventListener() {}, removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: U, configurable: true })
  })
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00'))
  await setUpVault(page)
  await loadDemo(page)
  await page.goto('./#/')
  await page.getByRole('button', { name: /Ascolta il giornale/ }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' '))).toMatch(/Studio 1/)
  const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said.join(' '))
  expect(said).toMatch(/quattro|4/i)
  expect(said).not.toMatch(/undefined|NaN|\{/)
  expect(errors).toEqual([])
})
