import type { BrowserContext, Route } from '@playwright/test'

/**
 * Un Supabase finto, in memoria, condiviso tra più «telefoni» (contesti del browser):
 * account con email+password, secondo fattore TOTP (accetta qualsiasi codice di 6 cifre
 * tranne 000000), tabelle vaults e records come le usa src/sync/cloud.ts.
 */
export const FAKE_SUPABASE = 'https://finto.supabase.co'

interface User { id: string; email: string; password: string; factors: { id: string; status: 'verified' | 'unverified' }[] }
interface Row { owner_id: string; tbl: string; id: string; updated_at: string; deleted: boolean; payload: unknown; rev: number }

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')

export function fakeSupabase() {
  const users = new Map<string, User>()
  const vaults = new Map<string, Record<string, unknown>>()
  const records: Row[] = []
  /** Link delle schede condivise (tabella shared_cards). `cardsDown` = la rete cade solo per loro. */
  const cards = new Map<string, Record<string, unknown>>()
  const state = { cardsDown: false }
  let rev = 0
  const requests: string[] = []

  const userJson = (u: User) => ({
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: new Date().toISOString(),
    app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString(),
    factors: u.factors.map((f) => ({ id: f.id, factor_type: 'totp', status: f.status, friendly_name: 'Agenda Igienista', created_at: '', updated_at: '' })),
  })
  const session = (u: User, aal: 'aal1' | 'aal2') => {
    const exp = Math.floor(Date.now() / 1000) + 3600
    const amr = [{ method: 'password', timestamp: exp - 3600 }, ...(aal === 'aal2' ? [{ method: 'totp', timestamp: exp - 3600 }] : [])]
    const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp, iat: exp - 3600, aal, amr, session_id: 's-' + u.id })}.c2lnbmF0dXJl`
    return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: `${u.id}|${aal}`, user: userJson(u) }
  }
  const whoFromAuth = (route: Route): { u?: User; aal?: string } => {
    const h = route.request().headers()['authorization'] ?? ''
    const parts = h.replace(/^Bearer /, '').split('.')
    if (parts.length !== 3) return {}
    try {
      const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString())
      return { u: [...users.values()].find((x) => x.id === p.sub), aal: p.aal }
    } catch { return {} }
  }
  const json = (route: Route, status: number, body: unknown, headers: Record<string, string> = {}) =>
    route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', ...headers }, body: body === undefined ? '' : JSON.stringify(body) })

  async function handle(route: Route) {
    const req = route.request()
    const url = new URL(req.url())
    const method = req.method()
    const path = url.pathname
    requests.push(`${method} ${path}${url.search}`)
    if (method === 'OPTIONS') {
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    }
    const body = req.postData() ? JSON.parse(req.postData()!) : undefined

    // --- auth ---
    if (path === '/auth/v1/signup') {
      if ([...users.values()].some((u) => u.email === body.email)) return json(route, 422, { code: 'user_already_exists', msg: 'User already registered' })
      const u: User = { id: crypto.randomUUID(), email: body.email, password: body.password, factors: [] }
      users.set(u.id, u)
      return json(route, 200, session(u, 'aal1'))
    }
    if (path === '/auth/v1/token') {
      const grant = url.searchParams.get('grant_type')
      if (grant === 'password') {
        const u = [...users.values()].find((x) => x.email === body.email && x.password === body.password)
        if (!u) return json(route, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials', msg: 'Invalid login credentials' })
        return json(route, 200, session(u, 'aal1'))
      }
      if (grant === 'refresh_token') {
        const [id, aal] = String(body.refresh_token).split('|')
        const u = users.get(id)
        if (!u) return json(route, 400, { error: 'invalid_grant', msg: 'Invalid Refresh Token' })
        return json(route, 200, session(u, aal as 'aal1' | 'aal2'))
      }
    }
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } })
    const { u, aal } = whoFromAuth(route)
    if (path === '/auth/v1/user') return u ? json(route, 200, userJson(u)) : json(route, 401, { msg: 'no user' })
    if (path === '/auth/v1/factors' && method === 'POST' && u) {
      const f = { id: crypto.randomUUID(), status: 'unverified' as const }
      u.factors.push(f)
      return json(route, 200, { id: f.id, type: 'totp', friendly_name: 'Agenda Igienista', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg xmlns="http://www.w3.org/2000/svg"/>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x' } })
    }
    let m = path.match(/^\/auth\/v1\/factors\/([^/]+)(\/challenge|\/verify)?$/)
    if (m && u) {
      const f = u.factors.find((x) => x.id === m![1])
      if (!f) return json(route, 404, { msg: 'factor not found' })
      if (method === 'DELETE') { u.factors = u.factors.filter((x) => x !== f); return json(route, 200, { id: f.id }) }
      if (m[2] === '/challenge') return json(route, 200, { id: crypto.randomUUID(), type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 })
      if (m[2] === '/verify') {
        if (!/^\d{6}$/.test(body.code) || body.code === '000000') return json(route, 422, { code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' })
        f.status = 'verified'
        return json(route, 200, session(u, 'aal2'))
      }
    }

    // --- tabelle (come con RLS: solo le righe del proprietario, e solo con aal2) ---
    // Protocollo minimo (migrazione 0014): l'app lo legge prima di scrivere.
    if (path === '/rest/v1/sync_config') {
      if (!u || aal !== 'aal2') return json(route, 401, { message: 'permission denied' })
      const row = { min_protocol: 1 }
      return /vnd\.pgrst\.object/.test(req.headers()['accept'] ?? '') ? json(route, 200, row) : json(route, 200, [row])
    }
    m = path.match(/^\/rest\/v1\/(vaults|records)$/)
    if (m) {
      if (!u || aal !== 'aal2') return json(route, 401, { message: 'permission denied' })
      const wantsObject = /vnd\.pgrst\.object/.test(req.headers()['accept'] ?? '')
      if (m[1] === 'vaults') {
        if (method === 'GET') {
          const v = vaults.get(u.id)
          if (wantsObject) return v ? json(route, 200, v) : json(route, 406, { code: 'PGRST116', details: 'The result contains 0 rows', message: 'JSON object requested, multiple (or no) rows returned' })
          return json(route, 200, v ? [v] : [])
        }
        const rows = Array.isArray(body) ? body : [body]
        for (const r of rows) vaults.set(u.id, { record: r.record, dek_check: r.dek_check, updated_at: r.updated_at })
        return json(route, 201, undefined)
      }
      if (method === 'GET') {
        const gt = Number((url.searchParams.get('rev') ?? 'gt.0').replace('gt.', ''))
        const limit = Number(url.searchParams.get('limit') ?? 1000)
        const out = records.filter((r) => r.owner_id === u.id && r.rev > gt).sort((a, b) => a.rev - b.rev).slice(0, limit)
          .map(({ tbl, id, updated_at, deleted, payload, rev: rv }) => ({ tbl, id, updated_at, deleted, payload, rev: rv }))
        return json(route, 200, out)
      }
      const rows = Array.isArray(body) ? body : [body]
      for (const r of rows) {
        const i = records.findIndex((x) => x.owner_id === u.id && x.tbl === r.tbl && x.id === r.id)
        // Come il trigger records_before_write: una versione più vecchia di quella salvata si ignora.
        if (i >= 0 && Date.parse(r.updated_at) < Date.parse(records[i].updated_at)) continue
        const row = { ...r, owner_id: u.id, rev: ++rev }
        if (i >= 0) records[i] = row
        else records.push(row)
      }
      return json(route, 201, undefined)
    }
    // --- link delle schede (come le regole della 0003 e 0004: zero righe toccate non è un errore) ---
    if (state.cardsDown && /shared_card/.test(path)) return route.abort('internetdisconnected')
    if (path === '/rest/v1/shared_cards') {
      const mine = [...cards.values()].filter((c) => aal === 'aal2' && c.owner_id === u?.id)
      if (method === 'POST') {
        if (!u || aal !== 'aal2') return json(route, 401, { message: 'permission denied' })
        cards.set(body.id, { created_at: new Date().toISOString(), opened_count: 0, last_opened_at: null, revoked: false, ...body })
        return json(route, 201, undefined)
      }
      // Senza id: tutti i propri link ancora aperti.
      if (method === 'GET' && !url.searchParams.has('id')) return json(route, 200, mine.filter((c) => !c.revoked && String(c.expires_at) > new Date().toISOString()))
      const ids = (url.searchParams.get('id') ?? '').replace(/^(eq\.|in\.\()|\)$/g, '').split(',')
      const hit = mine.filter((c) => ids.includes(String(c.id)))
      if (method === 'PATCH') hit.forEach((c) => Object.assign(c, body))
      return json(route, 200, hit)
    }
    if (path === '/rest/v1/rpc/open_shared_card') {
      const c = cards.get(body.p_id)
      if (!c || c.revoked) return json(route, 200, { status: 'gone' })
      return json(route, 200, { status: 'ok', ciphertext: c.ciphertext, left: 4 })
    }
    if (path.startsWith('/storage/v1/object/list/')) return json(route, 200, [])
    if (path.startsWith('/storage/v1/')) return json(route, 200, {})
    return json(route, 404, { message: `finto supabase: ${method} ${path} non gestito` })
  }

  return {
    users, vaults, records, requests, cards, state,
    async attach(ctx: BrowserContext) {
      await ctx.route(`${FAKE_SUPABASE}/**`, handle)
    },
  }
}
