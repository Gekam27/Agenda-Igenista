import { chromium, expect, test, type BrowserContext, type Route } from '@playwright/test'
import { FakeTransferServer } from '../src/transfer/fakeRemote'
import { TransferError } from '../src/transfer/types'
import { FAKE_SUPABASE, fakeSupabase } from './fakeSupabase'
import { go, loadDemo, setUpVault, watchErrors } from './helpers'

/**
 * In poltrona, Fase 4 — trasferimento telefono → PC tra DUE PROCESSI Chromium separati (due browser indipendenti),
 * sulla build con il cloud finto (progetto «sync»). Il server finto delle tabelle/RPC della 0015 è il
 * FakeTransferServer dell'agente 2 (stessa semantica della SQL); l'accesso cloud (aal2) è quello di fakeSupabase.
 * Solo dati sintetici: la nota sintetica in memoria della pagina di prova. Nessun Supabase vero.
 * NON dimostra: Safari/iPhone, fotocamera, rete dello studio, PostgREST/RLS reali (vedi la prova sullo stack locale).
 */
const EMAIL = 'prova-poltrona@example.com'
const CLOUD_PW = 'password del cloud lunga'
const ANON = 'finta' // VITE_SUPABASE_ANON_KEY della build e2e-sync
const MARKER = 'PERSONALE-SINTETICO-NON-INVIARE'

function poltronaServer() {
  const server = new FakeTransferServer()
  const pcRequests: { url: string; method: string; auth: string; apikey: string; cookie?: string; body: string }[] = []
  const bodies: string[] = []

  const user = (route: Route) => {
    const h = route.request().headers()['authorization'] ?? ''
    try {
      const p = JSON.parse(Buffer.from(h.replace(/^Bearer /, '').split('.')[1], 'base64url').toString())
      return p.sub ? { id: String(p.sub), aal: p.aal === 'aal2' ? ('aal2' as const) : ('aal1' as const) } : undefined
    } catch {
      return undefined
    }
  }
  const hex = (s: string) => Uint8Array.from(Buffer.from(String(s).replace(/^\\x/, ''), 'hex'))
  const reply = (route: Route, status: number, body?: unknown) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: body === undefined ? '' : JSON.stringify(body),
    })
  const fail = (route: Route, e: unknown) =>
    reply(route, e instanceof TransferError && e.code === 'non-autenticato' ? 401 : 400, {
      message: e instanceof TransferError ? e.code : String(e),
    })

  async function handle(route: Route) {
    const req = route.request()
    if (req.method() === 'OPTIONS') {
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    }
    const url = new URL(req.url())
    const path = url.pathname
    const raw = req.postData() ?? ''
    bodies.push(raw)
    const body = raw ? JSON.parse(raw) : {}
    try {
      if (path.startsWith('/rest/v1/rpc/poltrona_pc_')) {
        const h = req.headers()
        pcRequests.push({ url: req.url(), method: req.method(), auth: h['authorization'] ?? '', apikey: h['apikey'] ?? '', cookie: h['cookie'], body: raw })
        const pc = server.client()
        if (path.endsWith('poltrona_pc_poll')) {
          const r = await pc.pcPoll(body.p_session, body.p_secret)
          return reply(route, 200, r.status === 'paired' ? { status: 'paired', expires_at: r.expiresAt, phone_pub: Buffer.from(r.phonePub).toString('base64'), pending: r.pending } : r)
        }
        if (path.endsWith('poltrona_pc_take')) return reply(route, 200, await pc.pcTake(body.p_session, body.p_secret, body.p_transfer))
        if (path.endsWith('poltrona_pc_end')) {
          await pc.pcEnd(body.p_session, body.p_secret)
          return reply(route, 200, { status: 'gone' })
        }
      }
      const phone = server.client(user(route))
      if (path === '/rest/v1/rpc/poltrona_phone_status') {
        const s = await phone.phoneStatus(body.p_session)
        return reply(route, 200, s ? { revoked: s.revoked, expires_at: s.expiresAt, pc_seen_at: s.pcSeenAt ?? null, taken_at: s.takenAt ?? null, pending: s.pending } : null)
      }
      if (path === '/rest/v1/poltrona_sessions' && req.method() === 'POST') {
        await phone.createSession({ id: body.id, pcSecretHash: hex(body.pc_secret_hash), phonePub: hex(body.phone_pub), expiresAt: body.expires_at })
        return reply(route, 201)
      }
      if (path === '/rest/v1/poltrona_sessions' && req.method() === 'PATCH') {
        await phone.revoke(String(url.searchParams.get('id')).replace(/^eq\./, ''))
        return reply(route, 204)
      }
      if (path === '/rest/v1/poltrona_transfers' && req.method() === 'POST') {
        await phone.putTransfer({ id: body.id, sessionId: body.session_id, seq: body.seq, ciphertext: body.ciphertext })
        return reply(route, 201)
      }
      return reply(route, 404, { message: 'non previsto' })
    } catch (e) {
      return fail(route, e)
    }
  }
  return {
    server,
    pcRequests,
    bodies,
    async attach(ctx: BrowserContext) {
      await ctx.route(`${FAKE_SUPABASE}/rest/v1/poltrona_**`, handle)
      await ctx.route(`${FAKE_SUPABASE}/rest/v1/rpc/poltrona_**`, handle)
    },
  }
}

test('due browser indipendenti: QR (invito incollato), codice, conferma, anteprima, invio, ritiro, Ho finito', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const cloud = fakeSupabase()
  const poltrona = poltronaServer()
  const base = info.project.use.baseURL!

  // TELEFONO: browser del progetto, cassaforte + accesso cloud con secondo fattore (aal2)
  const phoneCtx = await browser.newContext(info.project.use)
  await cloud.attach(phoneCtx)
  await poltrona.attach(phoneCtx)
  const phone = await phoneCtx.newPage()
  const phoneErrors = watchErrors(phone)
  await setUpVault(phone)
  await go(phone, '#/impostazioni#sincronizzazione')
  await phone.getByRole('button', { name: 'Attiva la sincronizzazione' }).click()
  const sheet = phone.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Non ho ancora un account' }).click()
  await sheet.getByLabel('Email').fill(EMAIL)
  await sheet.getByLabel(/Password del cloud/).fill(CLOUD_PW)
  await sheet.getByRole('button', { name: 'Crea account' }).click()
  await sheet.getByLabel('Codice').fill('123456')
  await sheet.getByRole('button', { name: 'Conferma' }).click()
  await expect(phone.getByText('Sincronizzazione attiva')).toBeVisible({ timeout: 30_000 })

  // PC: un SECONDO PROCESSO Chromium, senza account, senza service worker
  const pcBrowser = await chromium.launch()
  const pcCtx = await pcBrowser.newContext({ baseURL: base, locale: 'it-IT', serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] })
  // il PC non deve chiamare altro del cloud (niente auth, niente tabelle)
  const pcOther: string[] = []
  await pcCtx.route(`${FAKE_SUPABASE}/**`, (r) => {
    pcOther.push(r.request().url())
    return r.fulfill({ status: 403, body: '' })
  })
  await poltrona.attach(pcCtx) // registrate dopo: hanno la precedenza sul blocco qui sopra
  const pc = await pcCtx.newPage()
  const pcErrors = watchErrors(pc)
  await pc.goto('./pc.html')
  await pc.getByLabel(/Nome della postazione/).fill('Poltrona 2')
  await pc.getByRole('button', { name: 'Mostra il codice QR' }).click()
  await expect(pc.getByRole('img', { name: /Codice QR/ })).toBeVisible()
  await pc.getByText('Non riesci a inquadrare?').click()
  const invite = (await pc.getByTestId('invito').textContent())!.trim()
  expect(invite).toMatch(/^AIP1\.[A-Za-z0-9_-]+$/)

  // TELEFONO: modalità di test dalle Impostazioni, poi nota sintetica, invito incollato (niente fotocamera nel test)
  await go(phone, '#/prova/invia-pc')
  await expect(phone.getByTestId('modalita-test-spenta')).toBeVisible()
  await go(phone, '#/impostazioni')
  await expect(phone.getByRole('link', { name: 'Prova invio della nota al PC' })).toHaveCount(0)
  await phone.getByLabel('Modalità di test').check()
  await phone.getByRole('link', { name: 'Prova invio della nota al PC' }).click()
  await expect(phone).toHaveURL(/#\/prova\/invia-pc$/)
  await phone.getByRole('button', { name: /nota sintetica di prova/ }).click()
  await phone.getByLabel(/incolla l’invito/).fill(invite)
  await phone.getByRole('button', { name: 'Usa l’invito' }).click()
  const phoneCode = (await phone.getByTestId('codice-telefono').textContent())!.replace(/\s/g, '')
  expect(phoneCode).toMatch(/^\d{6}$/)
  await expect(phone.getByText('Poltrona 2')).toBeVisible()

  // PC: stesso codice
  await expect(pc.getByTestId('codice')).toBeVisible({ timeout: 15_000 })
  expect((await pc.getByTestId('codice').textContent())!.replace(/\s/g, '')).toBe(phoneCode)

  // TELEFONO: conferma, anteprima, esclude «Richiamo», invia
  await phone.getByRole('button', { name: 'Sì, è lo stesso codice' }).click()
  await expect(phone.getByRole('region', { name: 'Anteprima' })).toBeVisible()
  await expect(phone.getByText('P.S.')).toBeVisible()
  await phone.getByRole('checkbox', { name: 'Richiamo' }).uncheck()
  await phone.getByRole('button', { name: /Invia al PC/ }).click()
  await expect(phone.getByTestId('stato-invio')).toContainText(/Inviata|Ritirata dal PC/, { timeout: 15_000 })

  // PC: nota ricevuta, testo NON nel DOM finché non si clicca
  await expect(pc.getByRole('button', { name: 'Mostra nota' })).toBeVisible({ timeout: 15_000 })
  expect(await pc.content()).not.toContain('ablazione')
  await pc.getByRole('button', { name: 'Mostra nota' }).click()
  await expect(pc.getByText(/ablazione del tartaro/)).toBeVisible()
  await expect(pc.getByText('Indice di placca 18%')).toBeVisible()
  const html = await pc.content()
  expect(html).not.toContain(MARKER)
  expect(html).not.toContain('Richiamo tra 4 mesi')
  expect(await pc.locator('input, textarea, [contenteditable]').count()).toBe(0)
  await pc.getByRole('button', { name: 'Copia tutta la nota' }).click()
  const copied = await pc.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain('Prestazioni effettuate')
  expect(copied).not.toContain(MARKER)
  await pc.getByRole('button', { name: 'Ho finito' }).click()
  await expect(pc.getByText(/Collegamento chiuso/)).toBeVisible()
  expect(await pc.content()).not.toContain('ablazione')

  // TELEFONO: «ritirata dal PC», mai «letta»
  await expect(phone.getByTestId('stato-invio')).toContainText('Ritirata dal PC', { timeout: 15_000 })
  await expect(phone.getByTestId('stato-invio')).not.toContainText(/letta|aperta/i)

  // Il PC non ha mai usato l'account: solo POST anonimi alle RPC, segreto mai nell'indirizzo, niente cookie
  expect(pcOther).toEqual([])
  expect(poltrona.pcRequests.length).toBeGreaterThan(2)
  for (const r of poltrona.pcRequests) {
    expect(r.method).toBe('POST')
    expect(r.auth).toBe(`Bearer ${ANON}`)
    expect(r.apikey).toBe(ANON)
    expect(r.cookie).toBeUndefined()
    expect(new URL(r.url).search).toBe('')
  }
  // il server ha visto solo testo cifrato
  const seen = poltrona.bodies.join('\n')
  expect(seen).not.toContain('ablazione')
  expect(seen).not.toContain(MARKER)
  expect(await pc.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ''])

  expect(phoneErrors).toEqual([])
  expect(pcErrors).toEqual([])
  await pcBrowser.close()
  await phoneCtx.close()
})

test('revoca dal telefono dopo l’abbinamento: il PC si azzera', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const cloud = fakeSupabase()
  const poltrona = poltronaServer()
  const phoneCtx = await browser.newContext(info.project.use)
  await cloud.attach(phoneCtx)
  await poltrona.attach(phoneCtx)
  const phone = await phoneCtx.newPage()
  await setUpVault(phone)
  await go(phone, '#/impostazioni#sincronizzazione')
  await phone.getByRole('button', { name: 'Attiva la sincronizzazione' }).click()
  const sheet = phone.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Non ho ancora un account' }).click()
  await sheet.getByLabel('Email').fill(EMAIL)
  await sheet.getByLabel(/Password del cloud/).fill(CLOUD_PW)
  await sheet.getByRole('button', { name: 'Crea account' }).click()
  await sheet.getByLabel('Codice').fill('123456')
  await sheet.getByRole('button', { name: 'Conferma' }).click()
  await expect(phone.getByText('Sincronizzazione attiva')).toBeVisible({ timeout: 30_000 })

  const pcBrowser = await chromium.launch()
  const pcCtx = await pcBrowser.newContext({ baseURL: info.project.use.baseURL, serviceWorkers: 'block' })
  await poltrona.attach(pcCtx)
  const pc = await pcCtx.newPage()
  await pc.goto('./pc.html')
  await pc.getByRole('button', { name: 'Mostra il codice QR' }).click()
  await pc.getByText('Non riesci a inquadrare?').click()
  const invite = (await pc.getByTestId('invito').textContent())!.trim()

  await phone.evaluate(() => localStorage.setItem('modalita-test', '1'))
  await go(phone, '#/prova/invia-pc')
  await phone.getByRole('button', { name: /nota sintetica di prova/ }).click()
  await phone.getByLabel(/incolla l’invito/).fill(invite)
  await phone.getByRole('button', { name: 'Usa l’invito' }).click()
  await expect(phone.getByTestId('codice-telefono')).toBeVisible()
  await expect(pc.getByTestId('codice')).toBeVisible({ timeout: 15_000 })
  await phone.getByRole('button', { name: 'Sì, è lo stesso codice' }).click()
  await expect(phone.getByRole('region', { name: 'Anteprima' })).toBeVisible()
  await phone.getByRole('button', { name: 'Revoca il collegamento' }).click()
  await expect(phone.getByTestId('stato-invio')).toContainText('Collegamento chiuso')
  await expect(pc.getByText('Il telefono ha chiuso il collegamento')).toBeVisible({ timeout: 15_000 })
  await expect(pc.getByTestId('codice')).toHaveCount(0)
  expect(poltrona.server.admin.transfers.size).toBe(0)
  await pcBrowser.close()
  await phoneCtx.close()
})

test('dalla seduta In poltrona: approvo la nota, Trasferisci al PC (modalità di test), il PC riceve solo la nota approvata', async ({ browser }, info) => {
  test.setTimeout(180_000)
  const cloud = fakeSupabase()
  const poltrona = poltronaServer()
  const base = info.project.use.baseURL!
  const phoneCtx = await browser.newContext(info.project.use)
  await cloud.attach(phoneCtx)
  await poltrona.attach(phoneCtx)
  const phone = await phoneCtx.newPage()
  const phoneErrors = watchErrors(phone)
  await setUpVault(phone)
  await go(phone, '#/impostazioni#sincronizzazione')
  await phone.getByRole('button', { name: 'Attiva la sincronizzazione' }).click()
  const sheet = phone.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Non ho ancora un account' }).click()
  await sheet.getByLabel('Email').fill(EMAIL)
  await sheet.getByLabel(/Password del cloud/).fill(CLOUD_PW)
  await sheet.getByRole('button', { name: 'Crea account' }).click()
  await sheet.getByLabel('Codice').fill('123456')
  await sheet.getByRole('button', { name: 'Conferma' }).click()
  await expect(phone.getByText('Sincronizzazione attiva')).toBeVisible({ timeout: 30_000 })
  await loadDemo(phone)
  await phone.evaluate(() => localStorage.setItem('modalita-test', '1'))

  // Seduta vera: un appunto clinico e uno "Solo personale", revisione, approvazione
  await go(phone, '#/')
  await phone.getByRole('link', { name: 'In poltrona' }).first().click()
  await expect(phone.getByRole('button', { name: 'Esci dalla seduta' })).toBeVisible()
  const write = async (text: string) => {
    await phone.getByRole('button', { name: 'Scrivi', exact: true }).click()
    const dlg = phone.getByRole('dialog', { name: 'Scrivi appunto' })
    await dlg.getByRole('textbox', { name: 'Appunto' }).fill(text)
    await phone.getByRole('button', { name: 'Salva appunto' }).click()
    await expect(phone.locator('.sc-entry', { hasText: text })).toBeVisible()
  }
  await write('Placca 35%')
  await write('Sensibilità al freddo settore inferiore')
  await phone.getByRole('button', { name: 'Rivedi', exact: true }).click()
  await phone.getByRole('button', { name: 'Confermo il dato' }).click() // placca proposta come campo strutturato
  const verified = phone.getByRole('button', { name: 'Verificato' })
  if (await verified.isVisible()) await verified.click()
  await phone.getByRole('button', { name: 'Approvo la nota' }).click()
  await expect(phone.locator('.sc-doc')).toContainText('Placca 35%')

  // PC
  const pcBrowser = await chromium.launch()
  const pcCtx = await pcBrowser.newContext({ baseURL: base, locale: 'it-IT', serviceWorkers: 'block' })
  await poltrona.attach(pcCtx)
  const pc = await pcCtx.newPage()
  const pcErrors = watchErrors(pc)
  await pc.goto('./pc.html')
  await pc.getByLabel(/Nome della postazione/).fill('Riunito 02')
  await pc.getByRole('button', { name: 'Mostra il codice QR' }).click()
  await pc.getByText('Non riesci a inquadrare?').click()
  const invite = (await pc.getByTestId('invito').textContent())!.trim()

  // TELEFONO: Documenti › Trasferisci al PC (design del laboratorio)
  await phone.getByRole('button', { name: 'Trasferisci al PC' }).click()
  await expect(phone.getByRole('heading', { name: 'Associa il computer' })).toBeVisible()
  await phone.getByText('Non riesci a inquadrare?').click()
  await phone.getByLabel(/Incolla l’invito/).fill(invite)
  await phone.getByRole('button', { name: 'Usa l’invito' }).click()
  await expect(phone.getByRole('heading', { name: 'Verifica il codice' })).toBeVisible()
  const phoneCode = (await phone.getByTestId('xf-codice').textContent())!.replace(/\s/g, '')
  await expect(pc.getByTestId('codice')).toBeVisible({ timeout: 15_000 })
  expect((await pc.getByTestId('codice').textContent())!.replace(/\s/g, '')).toBe(phoneCode)
  await phone.getByRole('button', { name: /Conferma postazione/ }).click()
  await expect(phone.getByRole('heading', { name: 'Controlla la nota' })).toBeVisible()
  await phone.getByRole('button', { name: /Invia nota/ }).click()
  await expect(phone.getByRole('heading', { name: /Nota in attesa|Ritirata dal PC/ })).toBeVisible({ timeout: 15_000 })

  await expect(pc.getByRole('button', { name: 'Mostra nota' })).toBeVisible({ timeout: 15_000 })
  expect(await pc.content()).not.toContain('35%')
  await pc.getByRole('button', { name: 'Mostra nota' }).click()
  await expect(pc.getByText(/Placca 35%/)).toBeVisible()
  await expect(phone.getByRole('heading', { name: 'Ritirata dal PC' })).toBeVisible({ timeout: 15_000 })
  expect(poltrona.bodies.join('\n')).not.toContain('35%')

  expect(phoneErrors).toEqual([])
  expect(pcErrors).toEqual([])
  await pcBrowser.close()
  await phoneCtx.close()
})
