import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({
  configFile: 'vite.playground.config.ts',
  server: { port: 5192 },
  plugins: [
    {
      name: 'test',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/main.tsx'))
          return `import {createRoot} from 'react-dom/client'
 import './fonts.css'
 import './chair/chair.css'
  import {createElement as h} from 'react'
 import {Transfer} from '/chair/Transfer.tsx'
 import {contexts} from '/chair/context.ts'
 import {palette} from '/specimens.ts'
 document.body.style.margin=0
 const style=Object.fromEntries(Object.entries(palette).map(([k,v])=>['--'+k,v[innerWidth===390?0:1]]))
 createRoot(document.getElementById('root')).render(h("div",{className:"seat",style},h("div",{className:"sc-wrap"},h(Transfer,{patient:contexts[0],note:"Indice — Placca 18%.\\nDente — Controllare il 36.\\nRichiamo — Quattro mesi.",close:()=>{},next:()=>{}}))))
`
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined })
try {
  for (const width of [390, 1180]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(2300)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    const origin = 'http://127.0.0.1:5192'
    await page.route('**/*', async (r) => {
      if (
        !r
          .request()
          .url()
          .startsWith(origin + '/')
      )
        return r.abort()
      return r.continue()
    })
    await page.clock.install()
    await page.goto(origin)
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    const shot = async (n) => {
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: 'design-artifacts/chair-contract/' + width + n + '.png' })
    }
    await page.locator('.xf').waitFor()
    const q = (s) => page.locator(s)
    const hidden = async () => {
      assert.equal(await q('.xf-note').count(), 0)
      assert.doesNotMatch(await q('.xf-pc').innerText(), /Marta|Bellini|1988|Placca|Quattro mesi/)
    }
    await click('Computer')
    await shot('invite')
    await page.clock.fastForward(121000)
    await click('Telefono')
    assert.equal(await q('.xf h1').innerText(), 'QR scaduto')
    await click('Nuovo codice')
    await click('Simula scansione')
    await shot('phone')
    const code = await q('.xf-code b').innerText()
    assert.match(code, /^\d{3} \d{3}$/)
    await click('Computer')
    await shot('pc')
    assert.equal(await q('.xf-code b').innerText(), code)
    await hidden()
    await click('Telefono')
    await click('Conferma postazione')
    await q('.xf-lines input').nth(1).uncheck()
    await shot('preview')
    await click('Invia nota')
    await click('Computer')
    await hidden()
    await shot('hidden')
    await click('Mostra nota')
    assert.equal(await q('.xf-note').innerText(), 'Indice — Placca 18%.\nRichiamo — Quattro mesi.')
    assert.equal(await q('.xf-pc input,.xf-pc textarea').count(), 0)
    assert.equal(await q('.xf-note').getAttribute('spellcheck'), 'false')
    await shot('reveal')
    await click('Simula copia')
    await page.clock.fastForward(301000)
    await hidden()
    await click('Telefono')
    await click('Nuova sessione')
    await click('Turno')
    await click('Simula scansione')
    await click('Conferma postazione')
    await click('Invia nota')
    await click('Computer')
    await hidden()
    await click('Mostra nota')
    await click('Blocca ora')
    await hidden()
    await click('Telefono')
    await click('Sblocca dal telefono')
    await click('Invia nota')
    await click('Computer')
    await hidden()
    await click('Mostra nota')
    await page.getByLabel('Simula errore').selectOption({ label: 'Copia non disponibile' })
    assert.equal(await q('.xf [role=alert]').count(), 1)
    await click('Telefono')
    await click('Revoca accesso')
    await click('Computer')
    await hidden()
    await click('Telefono')
    await click('Nuova sessione')
    for (const e of [
      'QR non valido',
      'QR scaduto',
      'Sessione scaduta',
      'Accesso richiesto',
      'Cloud non configurato',
      'Bozza non valida',
      'Connessione interrotta',
      'Postazione errata',
      'Trasferimento fallito',
      'Sessione interrotta',
    ]) {
      await page.getByLabel('Simula errore').selectOption({ label: e })
      assert.equal(await q('.xf h1').innerText(), e)
      await click('Nuovo codice')
    }
    assert.deepEqual(errors, [])
    console.log('passed', width)
  }
} finally {
  await browser.close()
  await server.close()
}
