import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { go, setUpVault, watchErrors } from './helpers'
import { QA_PORTS } from './poltrona-qa/global'

/**
 * In poltrona, Fase 4 (QA, agente 3) — trasferimento telefono → PC tra DUE PROCESSI Chromium separati
 * (chromium.launch() due volte) sullo STACK LOCALE: Postgres 16 + migrazioni 0001…0015 + PostgREST veri, /auth/v1
 * sintetico con token aal2 firmati in locale (e2e/poltrona-stack). Build che parla solo con http://localhost:54371.
 * Solo dati sintetici (nota sintetica in memoria della pagina di prova, utente telefono-a@prova.local).
 *
 *   E2E_POLTRONA_STACK=1 npx playwright test -c e2e/poltrona-qa.config.ts --trace off
 *
 * NON dimostra: Safari/iPhone, fotocamera/scanner, rete dello studio, Supabase ospitato (gateway, Auth vero, pg_cron).
 */
test.skip(!process.env.E2E_POLTRONA_STACK, 'serve lo stack locale: E2E_POLTRONA_STACK=1 (vedi e2e/poltrona-qa.config.ts)')

const WEB = `http://localhost:${QA_PORTS.web}`
const STACK = `http://localhost:${QA_PORTS.port}`
const MARKER = 'PERSONALE-SINTETICO-NON-INVIARE'
const USER = { email: 'telefono-a@prova.local', password: 'prova-poltrona-a' }
// Righe cliniche della nota sintetica (src/transfer/synthetic.ts): non devono mai viaggiare in chiaro.
const CLINICAL_PROBES = ['ablazione', 'sensibilità al freddo', 'filo interdentale']

interface Seen {
  side: 'telefono' | 'pc'
  method: string
  url: string
  headers: Record<string, string>
  body: string
  response?: string
}

function sql(q: string): string {
  const r = spawnSync('psql', ['-h', '127.0.0.1', '-p', String(QA_PORTS.pgPort), '-U', 'postgres', '-d', 'poltrona', '-tAc', q], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  return r.stdout.trim()
}

function capture(ctx: BrowserContext, side: Seen['side'], seen: Seen[]) {
  ctx.on('request', (req) => {
    if (!req.url().startsWith(STACK)) return
    seen.push({ side, method: req.method(), url: req.url(), headers: req.headers(), body: req.postData() ?? '' })
  })
  ctx.on('response', async (res) => {
    if (!res.url().startsWith(STACK)) return
    const entry = [...seen].reverse().find((s) => s.url === res.url() && s.response === undefined)
    try {
      if (entry) entry.response = await res.text()
    } catch {
      if (entry) entry.response = ''
    }
  })
}

async function launchPc(seen: Seen[]): Promise<{ browser: Browser; ctx: BrowserContext; page: Page; errors: string[] }> {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ locale: 'it-IT', viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
  capture(ctx, 'pc', seen)
  const page = await ctx.newPage()
  const errors = watchErrors(page)
  return { browser, ctx, page, errors }
}

async function launchPhone(seen: Seen[]): Promise<{ browser: Browser; ctx: BrowserContext; page: Page; errors: string[] }> {
  // Solo stack locale: ogni prova parte da un account senza agenda nel cloud e senza postazioni attive.
  sql('delete from public.records; delete from public.vaults; update public.poltrona_sessions set revoked = true where not revoked')
  const browser = await chromium.launch()
  const ctx = await browser.newContext({
    baseURL: `${WEB}/`,
    locale: 'it-IT',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  capture(ctx, 'telefono', seen)
  const page = await ctx.newPage()
  const errors = watchErrors(page)
  await setUpVault(page)
  // Accesso al cloud LOCALE: /auth/v1 sintetico dello stack, token aal2 firmato in locale (PostgREST lo verifica).
  await go(page, '#/impostazioni#sincronizzazione')
  await page.getByRole('button', { name: 'Attiva la sincronizzazione' }).click()
  const sheet = page.getByRole('dialog')
  const already = sheet.getByRole('button', { name: /Ho già un account|Uso già l'app/ })
  if (await already.count()) await already.first().click()
  await sheet.getByLabel('Email').fill(USER.email)
  await sheet.getByLabel(/Password del cloud/).fill(USER.password)
  await sheet.getByRole('button', { name: 'Accedi' }).click()
  await expect(page.getByText('Sincronizzazione attiva')).toBeVisible({ timeout: 30_000 })
  return { browser, ctx, page, errors }
}

async function pcInvite(pc: Page, label: string): Promise<string> {
  await pc.goto(`${WEB}/pc.html`)
  await pc.getByLabel(/Nome della postazione/).fill(label)
  await pc.getByRole('button', { name: 'Mostra il codice QR' }).click()
  await expect(pc.getByRole('img', { name: /Codice QR/ })).toBeVisible()
  await pc.getByText('Non riesci a inquadrare?').click()
  return (await pc.getByTestId('invito').textContent())!.trim()
}

async function phonePair(phone: Page, invite: string): Promise<string> {
  await phone.evaluate(() => localStorage.setItem('modalita-test', '1'))
  await go(phone, '#/prova/invia-pc')
  await phone.getByRole('button', { name: /nota sintetica di prova/ }).click()
  await phone.getByLabel(/incolla l’invito/).fill(invite)
  await phone.getByRole('button', { name: 'Usa l’invito' }).click()
  await expect(phone.getByTestId('codice-telefono')).toBeVisible()
  return (await phone.getByTestId('codice-telefono').textContent())!.replace(/\D/g, '')
}

async function pcStorage(pc: Page) {
  return pc.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    idb: (await indexedDB.databases()).length,
    cookie: document.cookie,
    sw: (await navigator.serviceWorker?.getRegistrations())?.length ?? 0,
    controlled: !!navigator.serviceWorker?.controller,
  }))
}

test('W1 due browser indipendenti sullo stack locale: codice, invio, nota nascosta, Mostra, solo cifrato sul server', async () => {
  const seen: Seen[] = []
  const P = await launchPc(seen)
  const F = await launchPhone(seen)
  try {
    // due processi distinti
    const pids = [P.browser, F.browser].map((b) => (b as unknown as { process?: () => { pid?: number } | null }).process?.()?.pid)
    if (pids[0] && pids[1]) expect(pids[0]).not.toBe(pids[1])

    const invite = await pcInvite(P.page, 'Poltrona QA')
    expect(invite.startsWith('AIP1.')).toBe(true)
    const phoneCode = await phonePair(F.page, invite)
    expect(phoneCode).toMatch(/^\d{6}$/)
    await expect(F.page.getByText('Poltrona QA')).toBeVisible()
    await expect(P.page.getByTestId('codice')).toBeVisible({ timeout: 15_000 })
    expect((await P.page.getByTestId('codice').textContent())!.replace(/\D/g, '')).toBe(phoneCode)

    // conferma esplicita della postazione, anteprima (sezioni intere), invio
    await F.page.getByRole('button', { name: 'Sì, è lo stesso codice' }).click()
    const preview = F.page.getByRole('region', { name: 'Anteprima' })
    await expect(preview).toBeVisible()
    await expect(preview).not.toContainText(MARKER)
    const previewLines = (await preview.locator('li').allTextContents()).map((s) => s.trim())
    expect(previewLines.length).toBeGreaterThan(2)
    await F.page.getByRole('button', { name: /Invia al PC/ }).click()

    // PC: "Nota ricevuta", testo NON nel DOM finché non si clicca
    await expect(P.page.getByText('Nota ricevuta')).toBeVisible({ timeout: 20_000 })
    const before = await P.page.content()
    for (const l of previewLines) expect(before).not.toContain(l)
    expect(before).not.toContain(MARKER)
    await P.page.getByRole('button', { name: 'Mostra nota' }).click()
    const note = P.page.getByRole('region', { name: 'Nota' })
    await expect(note).toBeVisible()
    const shown = (await note.locator('li').allTextContents()).map((s) => s.trim())
    expect(shown).toEqual(previewLines)
    const after = await P.page.content()
    expect(after).not.toContain(MARKER)
    expect(await P.page.locator('textarea').count()).toBe(0)
    expect(await note.locator('input, textarea, [contenteditable]').count()).toBe(0)
    expect(await note.evaluate((el) => el.closest('[spellcheck="false"]') !== null)).toBe(true)

    // telefono: "ritirata", mai "letta"
    await expect(F.page.getByTestId('stato-invio')).toContainText('Ritirata dal PC', { timeout: 15_000 })
    expect((await F.page.getByTestId('stato-invio').textContent()) ?? '').not.toMatch(/\b(è stata letta|letta dal|aperta)\b/i)

    // copia solo su clic
    await P.page.getByRole('button', { name: 'Copia tutta la nota' }).click()
    const clip = await P.page.evaluate(() => navigator.clipboard.readText())
    for (const l of previewLines) expect(clip).toContain(l)
    expect(clip).not.toContain(MARKER)

    // RETE: il server vede solo testo cifrato; il PC usa solo le RPC anonime in POST, senza account
    const all = seen.map((s) => `${s.url}\n${s.body}\n${s.response ?? ''}`).join('\n')
    expect(all).not.toContain(MARKER)
    for (const p of CLINICAL_PROBES) expect(all.toLowerCase()).not.toContain(p.toLowerCase())
    expect(all).not.toContain('Poltrona QA') // l'etichetta resta nel QR e sul telefono
    const pcReq = seen.filter((s) => s.side === 'pc')
    expect(pcReq.length).toBeGreaterThan(0)
    for (const r of pcReq) {
      expect(r.method === 'POST' || r.method === 'OPTIONS').toBe(true)
      expect(new URL(r.url).pathname).toMatch(/^\/rest\/v1\/rpc\/poltrona_pc_(poll|take|end)$/)
      expect(new URL(r.url).search).toBe('')
      const auth = r.headers['authorization'] ?? ''
      if (auth) expect(auth).toBe(`Bearer ${process.env.POLTRONA_QA_ANON ?? r.headers['apikey']}`)
      expect(r.headers['cookie']).toBeUndefined()
    }
    expect(pcReq.some((r) => r.url.includes('/auth/v1'))).toBe(false)
    const put = seen.find((s) => s.side === 'telefono' && s.method === 'POST' && s.url.includes('/rest/v1/poltrona_transfers'))
    expect(put).toBeDefined()
    const ct = JSON.parse(put!.body)
    expect(Object.keys(ct).sort()).toEqual(['ciphertext', 'id', 'seq', 'session_id'])
    expect(ct.ciphertext).toMatch(/^[A-Za-z0-9_-]{100,}$/)
    for (const r of seen) expect(new URL(r.url).search).not.toMatch(/secret|p_secret/i)

    // DB: nessuna riga in attesa, sessione chiusa dal PC, taken_at presente; nessun testo in chiaro in nessuna colonna
    const sid = JSON.parse(seen.find((s) => s.side === 'telefono' && s.url.includes('/rest/v1/poltrona_sessions') && s.method === 'POST')!.body).id
    expect(sql(`select count(*) from public.poltrona_transfers where session_id = '${sid}'`)).toBe('0')
    expect(sql(`select revoked, taken_at is not null from public.poltrona_sessions where id = '${sid}'`)).toBe('t|t')
    expect(sql(`select count(*) from public.poltrona_sessions s where s::text ilike '%${MARKER}%'`)).toBe('0')

    // PC: niente storage, niente service worker
    expect(await pcStorage(P.page)).toEqual({ local: 0, session: 0, idb: 0, cookie: '', sw: 0, controlled: false })

    // "Ho finito": DOM della nota vuoto
    await P.page.getByRole('button', { name: 'Ho finito' }).click()
    const end = await P.page.content()
    for (const l of previewLines) expect(end).not.toContain(l)

    expect(P.errors).toEqual([])
    expect(F.errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([])
  } finally {
    await P.browser.close()
    await F.browser.close()
  }
})

test('W2 revoca dal telefono prima del ritiro: il PC non riceve nulla, la riga sparisce dal server', async () => {
  const seen: Seen[] = []
  const P = await launchPc(seen)
  const F = await launchPhone(seen)
  try {
    const invite = await pcInvite(P.page, 'Poltrona QA 2')
    const code = await phonePair(F.page, invite)
    await expect(P.page.getByTestId('codice')).toBeVisible({ timeout: 15_000 })
    expect((await P.page.getByTestId('codice').textContent())!.replace(/\D/g, '')).toBe(code)
    // il PC perde la rete: la nota resta in attesa sul server
    await P.ctx.setOffline(true)
    await F.page.getByRole('button', { name: 'Sì, è lo stesso codice' }).click()
    await F.page.getByRole('button', { name: /Invia al PC/ }).click()
    await expect(F.page.getByTestId('stato-invio')).toContainText('Inviata', { timeout: 15_000 })
    const sid = JSON.parse(seen.find((s) => s.side === 'telefono' && s.url.includes('/rest/v1/poltrona_sessions') && s.method === 'POST')!.body).id
    expect(sql(`select count(*) from public.poltrona_transfers where session_id = '${sid}'`)).toBe('1')
    await F.page.getByRole('button', { name: 'Revoca il collegamento' }).click()
    await expect(F.page.getByTestId('stato-invio')).toContainText('Collegamento chiuso', { timeout: 15_000 })
    expect(sql(`select count(*) from public.poltrona_transfers where session_id = '${sid}'`)).toBe('0')
    expect(sql(`select revoked from public.poltrona_sessions where id = '${sid}'`)).toBe('t')
    await P.ctx.setOffline(false)
    await expect(P.page.getByText(/Il telefono ha chiuso il collegamento/)).toBeVisible({ timeout: 20_000 })
    expect(await P.page.getByRole('button', { name: 'Mostra nota' }).count()).toBe(0)
    expect(await P.page.getByTestId('codice').count()).toBe(0)
    expect(seen.some((s) => s.side === 'pc' && s.url.endsWith('poltrona_pc_take'))).toBe(false)
  } finally {
    await P.browser.close()
    await F.browser.close()
  }
})

test('W3 scadenza della nota sul PC (orologio della pagina PC): dopo 5 minuti la nota sparisce dal DOM', async () => {
  const seen: Seen[] = []
  const P = await launchPc(seen)
  const F = await launchPhone(seen)
  try {
    await P.page.clock.install()
    const invite = await pcInvite(P.page, 'Poltrona QA 3')
    // con l'orologio finto i timer della pagina PC avanzano solo a comando
    const code = await phonePair(F.page, invite)
    for (let i = 0; i < 20 && !(await P.page.getByTestId('codice').count()); i++) {
      await P.page.clock.runFor(2_000)
      await P.page.waitForTimeout(150)
    }
    expect((await P.page.getByTestId('codice').textContent())!.replace(/\D/g, '')).toBe(code)
    await F.page.getByRole('button', { name: 'Sì, è lo stesso codice' }).click()
    await F.page.getByRole('button', { name: /Invia al PC/ }).click()
    for (let i = 0; i < 20 && !(await P.page.getByRole('button', { name: 'Mostra nota' }).count()); i++) {
      await P.page.clock.runFor(2_000)
      await P.page.waitForTimeout(150)
    }
    await P.page.getByRole('button', { name: 'Mostra nota' }).click()
    const lines = await P.page.getByRole('region', { name: 'Nota' }).locator('li').allTextContents()
    expect(lines.length).toBeGreaterThan(0)
    await P.page.clock.runFor(5 * 60_000 + 3_000)
    await P.page.waitForTimeout(300)
    await expect(P.page.getByText(/Tempo scaduto/)).toBeVisible()
    const html = await P.page.content()
    for (const l of lines) expect(html).not.toContain(l.trim())
  } finally {
    await P.browser.close()
    await F.browser.close()
  }
})

test('W4 isolamento della pagina PC: rifiuta l\'iframe; il service worker dell\'app non la serve', async () => {
  const seen: Seen[] = []
  const P = await launchPc(seen)
  try {
    // in un iframe la pagina non parte
    await P.page.goto(`${WEB}/pc.html`)
    await P.page.setContent(`<iframe src="${WEB}/pc.html" width="600" height="400"></iframe>`)
    const frame = P.page.frameLocator('iframe')
    await expect(frame.getByRole('alert')).toContainText('non si può aprire dentro')
    await expect(frame.getByRole('button', { name: 'Mostra il codice QR' })).toHaveCount(0)

    // stesso browser con l'app installata (service worker attivo): pc.html va comunque alla rete
    await P.page.goto(`${WEB}/`)
    await P.page.evaluate(async () => {
      await navigator.serviceWorker?.ready
    })
    await P.page.reload()
    expect(await P.page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    const res = await P.page.goto(`${WEB}/pc.html`)
    expect(res!.fromServiceWorker()).toBe(false)
    const cached = await P.page.evaluate(async () => {
      const out: string[] = []
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url)
      return out.filter((u) => /pc(\.html)?$|assets\/pc-/.test(u))
    })
    expect(cached).toEqual([])
  } finally {
    await P.browser.close()
  }
})
