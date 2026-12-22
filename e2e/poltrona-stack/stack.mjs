#!/usr/bin/env node
// In poltrona, Fase 4 — "Supabase" LOCALE e isolato per provare il trasferimento telefono → PC tra due browser.
//
//   Postgres (cartella temporanea, cancellata alla fine) + imitazione di Supabase (supabase/tests/00_shim_supabase.sql)
//   + migrazioni 0001…0015 (tranne 0006, pg_cron) + PostgREST vero + un piccolo proxy HTTP che si comporta come
//   https://<progetto>.supabase.co: /rest/v1/* → PostgREST (apikey/Authorization come il gateway di Supabase),
//   /auth/v1/* minimo (accesso con email e password di utenti SINTETICI, token già aal2 firmati con un segreto locale).
//
// Mai Supabase vero, mai dati reali, nessun servizio a pagamento. Documentazione: e2e/poltrona-stack/README.md.
//
// Uso da riga di comando:  node e2e/poltrona-stack/stack.mjs            (avvia, Ctrl-C per fermare e cancellare)
//                          node e2e/poltrona-stack/stack.mjs --env      (solo le variabili per la build, senza avviare)
// Uso da codice (Playwright globalSetup):  const stack = await startStack(); …; await stack.stop()
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { homedir, tmpdir, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOCAL_JWT_SECRET, anonKey, userJwt, verifyJwt } from './jwt.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const env = process.env

/** Utenti sintetici (nessuna persona reale). */
export const STACK_USERS = [
  { id: 'a1a1a1a1-0000-4000-8000-0000000000a1', email: 'telefono-a@prova.local', password: 'prova-poltrona-a' },
  { id: 'b2b2b2b2-0000-4000-8000-0000000000b2', email: 'telefono-b@prova.local', password: 'prova-poltrona-b' },
]

export const DEFAULTS = {
  port: Number(env.POLTRONA_STACK_PORT ?? 54321),
  pgrstPort: Number(env.POLTRONA_PGRST_PORT ?? 54331),
  pgPort: Number(env.POLTRONA_PG_PORT ?? 54332),
}

const log = (...a) => env.POLTRONA_STACK_QUIET || console.error('[poltrona-stack]', ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- Postgres ----------
function pgBinDir() {
  if (env.PG_BIN) return env.PG_BIN
  try {
    const d = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim()
    if (existsSync(join(d, 'initdb'))) return d
  } catch {
    /* pg_config assente */
  }
  for (const d of ['/usr/lib/postgresql/16/bin', '/usr/lib/postgresql/17/bin', '/opt/homebrew/opt/postgresql@16/bin', '/usr/local/opt/postgresql@16/bin'])
    if (existsSync(join(d, 'initdb'))) return d
  throw new Error('PostgreSQL non trovato: installa PostgreSQL 16 (es. brew install postgresql@16) o imposta PG_BIN')
}

// Postgres non parte come root: in un container si usa l'utente "postgres".
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0
const asPg = (cmd, args) => (isRoot ? ['runuser', ['-u', 'postgres', '--', cmd, ...args]] : [cmd, args])

function run(cmd, args, opts = {}) {
  const [c, a] = asPg(cmd, args)
  const r = spawnSync(c, a, { encoding: 'utf8', ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}\n${r.stdout}\n${r.stderr}`)
  return r.stdout
}

// ---------- PostgREST ----------
function which(name) {
  const r = spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : undefined
}

/**
 * Trova PostgREST: POSTGREST_BIN, poi il PATH (brew install postgrest), poi Nix (cache.nixos.org, pacchetti firmati e
 * verificati da Nix), poi la release di GitHub (POSTGREST_URL, controllo con POSTGREST_SHA256 se impostato).
 */
export function findPostgrest() {
  if (env.POSTGREST_BIN) return env.POSTGREST_BIN
  const inPath = which('postgrest')
  if (inPath) return inPath
  if (which('nix')) {
    log('PostgREST non nel PATH: lo prendo da nixpkgs (cache.nixos.org)…')
    const r = spawnSync('nix', ['--extra-experimental-features', 'nix-command flakes', 'build', '--no-link', '--print-out-paths', 'nixpkgs#postgrest'], {
      encoding: 'utf8',
      timeout: 600_000,
    })
    for (const p of (r.stdout ?? '').split('\n').filter(Boolean)) if (existsSync(join(p, 'bin/postgrest'))) return join(p, 'bin/postgrest')
  }
  const url = env.POSTGREST_URL ?? 'https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz'
  const dir = join(env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'poltrona-stack', createHash('sha256').update(url).digest('hex').slice(0, 16))
  const bin = join(dir, 'postgrest')
  if (existsSync(bin)) return bin
  log(`scarico PostgREST da ${url}`)
  mkdirSync(dir, { recursive: true })
  const archive = join(dir, 'postgrest.tar.xz')
  const dl = spawnSync('curl', ['-fsSL', '-o', archive, url], { stdio: 'inherit' })
  if (dl.status !== 0) throw new Error('Download di PostgREST non riuscito: installalo (brew install postgrest) o imposta POSTGREST_BIN')
  const sum = createHash('sha256').update(readFileSync(archive)).digest('hex')
  if (env.POSTGREST_SHA256 && env.POSTGREST_SHA256 !== sum) throw new Error(`SHA-256 di PostgREST diverso: ${sum}`)
  if (!env.POSTGREST_SHA256) log(`SHA-256 dell'archivio: ${sum} (impostare POSTGREST_SHA256 per verificarlo)`)
  execFileSync('tar', ['-xJf', archive, '-C', dir])
  chmodSync(bin, 0o755)
  return bin
}

// ---------- proxy "Supabase" ----------
const USER_JSON = (u) => ({
  id: u.id,
  aud: 'authenticated',
  role: 'authenticated',
  email: u.email,
  email_confirmed_at: '2026-12-01T00:00:00Z',
  app_metadata: { provider: 'email' },
  user_metadata: {},
  created_at: '2026-12-01T00:00:00Z',
  factors: [{ id: `fattore-${u.id}`, factor_type: 'totp', status: 'verified', friendly_name: 'Agenda Igienista', created_at: '', updated_at: '' }],
})

function session(u, secret) {
  const token = userJwt(u, 'aal2', secret)
  const exp = Math.floor(Date.now() / 1000) + 24 * 3600
  return { access_token: token, token_type: 'bearer', expires_in: 24 * 3600, expires_at: exp, refresh_token: `locale|${u.id}`, user: USER_JSON(u) }
}

function readBody(req) {
  return new Promise((ok, ko) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => ok(Buffer.concat(chunks)))
    req.on('error', ko)
  })
}

function startProxy({ port, pgrstPort, secret, users, anon, requests }) {
  const cors = (req) => ({
    'access-control-allow-origin': req.headers.origin ?? '*',
    'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*',
    'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'access-control-expose-headers': 'content-range, content-profile, x-total-count',
    'access-control-max-age': '600',
    vary: 'Origin',
  })
  const json = (req, res, status, body) => {
    res.writeHead(status, { ...cors(req), 'content-type': 'application/json' })
    res.end(body === undefined ? '' : JSON.stringify(body))
  }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`)
    // Registro delle richieste: metodo e percorso con la query, MAI corpi o intestazioni (per verificare che
    // segreti e id non finiscano negli indirizzi, come nei log di Supabase).
    requests.push({ method: req.method, path: url.pathname + url.search, at: Date.now() })
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors(req))
      return res.end()
    }
    try {
      if (url.pathname === '/__stack/health') return json(req, res, 200, { ok: true })
      if (url.pathname === '/__stack/requests') return json(req, res, 200, requests)
      if (url.pathname.startsWith('/auth/v1/')) {
        const path = url.pathname.slice('/auth/v1'.length)
        const body = req.method === 'POST' ? JSON.parse((await readBody(req)).toString() || '{}') : {}
        if (path === '/token') {
          const grant = url.searchParams.get('grant_type')
          const u =
            grant === 'password'
              ? users.find((x) => x.email === String(body.email ?? '').toLowerCase() && x.password === body.password)
              : grant === 'refresh_token'
                ? users.find((x) => `locale|${x.id}` === body.refresh_token)
                : undefined
          if (!u) return json(req, res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' })
          return json(req, res, 200, session(u, secret))
        }
        const claims = verifyJwt((req.headers.authorization ?? '').replace(/^Bearer /i, ''), secret)
        const me = claims && users.find((x) => x.id === claims.sub)
        if (path === '/user') return me ? json(req, res, 200, USER_JSON(me)) : json(req, res, 401, { msg: 'invalid JWT' })
        if (path === '/logout') return json(req, res, 204)
        if (path === '/signup') return json(req, res, 403, { msg: 'Signups not allowed for this instance' })
        if (path === '/settings') return json(req, res, 200, { external: { email: true }, disable_signup: true, mfa_enabled: true })
        return json(req, res, 404, { msg: 'non disponibile nello stack locale' })
      }
      if (url.pathname.startsWith('/rest/v1/') || url.pathname === '/rest/v1') {
        const target = url.pathname.slice('/rest/v1'.length) || '/'
        const headers = { ...req.headers }
        delete headers.host
        delete headers.apikey
        delete headers.origin
        delete headers.referer
        delete headers['content-length']
        // Come il gateway di Supabase: senza un JWT valido (o con una chiave "publishable") si è "anon".
        const bearer = (req.headers.authorization ?? '').replace(/^Bearer /i, '')
        if (!bearer || bearer.split('.').length !== 3) headers.authorization = `Bearer ${anon}`
        const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req)
        const up = http.request({ host: '127.0.0.1', port: pgrstPort, method: req.method, path: target + url.search, headers }, (r) => {
          res.writeHead(r.statusCode ?? 502, { ...r.headers, ...cors(req) })
          r.pipe(res)
        })
        up.on('error', (e) => json(req, res, 502, { message: `PostgREST non raggiungibile: ${e.message}` }))
        if (body?.length) up.write(body)
        return up.end()
      }
      return json(req, res, 404, { message: 'non disponibile nello stack locale' })
    } catch (e) {
      return json(req, res, 500, { message: String(e?.message ?? e) })
    }
  })
  return new Promise((ok, ko) => {
    server.once('error', ko)
    server.listen(port, '127.0.0.1', () => ok(server))
  })
}

// ---------- avvio ----------
export async function startStack(opts = {}) {
  const { port, pgrstPort, pgPort } = { ...DEFAULTS, ...opts }
  const secret = opts.jwtSecret ?? LOCAL_JWT_SECRET
  const users = opts.users ?? STACK_USERS
  const anon = anonKey(secret)
  const bin = pgBinDir()
  const postgrest = findPostgrest()
  const dir = mkdtempSync(join(tmpdir(), 'poltrona-stack-'))
  if (isRoot) execFileSync('chown', ['-R', 'postgres', dir])
  const data = join(dir, 'data')
  const children = []
  let proxy
  let pgStarted = false
  const requests = []

  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    proxy?.close()
    for (const c of children.reverse()) {
      if (c.exitCode === null) {
        c.kill('SIGINT')
        await Promise.race([new Promise((r) => c.once('exit', r)), sleep(5000)])
        if (c.exitCode === null) c.kill('SIGKILL')
      }
    }
    if (pgStarted) {
      try {
        run(join(bin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'])
      } catch (e) {
        log(`arresto di Postgres non riuscito: ${e.message}`)
      }
    }
    rmSync(dir, { recursive: true, force: true })
  }

  try {
    log(`Postgres in ${dir} (porta ${pgPort})`)
    run(join(bin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres', '-E', 'UTF8', '--no-locale'])
    // pg_ctl (non un processo figlio): si ferma in modo pulito anche quando gira come utente "postgres".
    const logfile = join(dir, 'postgres.log')
    run(join(bin, 'pg_ctl'), ['-D', data, '-l', logfile, '-w', '-t', '30', '-o', `-p ${pgPort} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off -c timezone=UTC`, 'start'])
    pgStarted = true
    const psqlArgs = ['-h', dir, '-p', String(pgPort), '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1']
    const psql = (sql, db = 'poltrona') => run(join(bin, 'psql'), [...psqlArgs, '-d', db, '-tA', '-c', sql])
    const psqlFile = (file) => run(join(bin, 'psql'), [...psqlArgs, '-d', 'poltrona', '-f', file])
    psql('create database poltrona', 'postgres')

    // Stesso ordine di supabase/tests/run.sh (senza i dati di prova e senza la 0006, che vuole pg_cron).
    psqlFile(join(ROOT, 'supabase/tests/00_shim_supabase.sql'))
    const migrations = readdirSync(join(ROOT, 'supabase/migrations')).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()
    for (const f of migrations) {
      if (f.startsWith('0006')) continue
      psqlFile(join(ROOT, 'supabase/migrations', f))
    }
    const setup = join(dir, 'setup.sql')
    writeFileSync(
      setup,
      `-- Solo stack locale: ruolo di accesso di PostgREST e utenti sintetici.
create role authenticator login password 'locale' noinherit;
grant anon, authenticated, service_role to authenticator;
-- Gli aiuti dei test del DB non servono qui: non devono essere chiamabili via HTTP.
revoke execute on function public.test_login(uuid, text), public.test_expect_denied(text, text) from public, anon, authenticated;
${users.map((u) => `insert into auth.users (id, email) values ('${u.id}', '${u.email}');`).join('\n')}
`,
    )
    if (isRoot) execFileSync('chown', ['postgres', setup])
    psqlFile(setup)
    log(`migrazioni applicate in locale: ${migrations.filter((f) => !f.startsWith('0006')).join(', ')}`)

    // PostgREST
    const rest = spawn(postgrest, [], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...env,
        PGRST_DB_URI: `postgres://authenticator:locale@127.0.0.1:${pgPort}/poltrona`,
        PGRST_DB_SCHEMAS: 'public',
        PGRST_DB_ANON_ROLE: 'anon',
        PGRST_JWT_SECRET: secret,
        PGRST_SERVER_HOST: '127.0.0.1',
        PGRST_SERVER_PORT: String(pgrstPort),
        PGRST_DB_POOL: '5',
        PGRST_LOG_LEVEL: env.POLTRONA_PGRST_LOG ?? 'error',
        PGRST_OPENAPI_MODE: 'disabled',
      },
    })
    children.push(rest)
    let restOut = ''
    rest.stdout.on('data', (d) => (restOut += d))
    rest.stderr.on('data', (d) => (restOut += d))
    for (let i = 0; ; i++) {
      const ok = await new Promise((r) => {
        const q = http.get({ host: '127.0.0.1', port: pgrstPort, path: '/poltrona_sessions?limit=0' }, (res) => {
          res.resume()
          r(res.statusCode !== undefined && res.statusCode < 500 && res.statusCode !== 503)
        })
        q.on('error', () => r(false))
      })
      if (ok) break
      if (rest.exitCode !== null || i > 150) throw new Error(`PostgREST non è partito:\n${restOut}`)
      await sleep(100)
    }
    proxy = await startProxy({ port, pgrstPort, secret, users, anon, requests })
    const url = `http://localhost:${port}`
    log(`pronto: ${url} (PostgREST ${pgrstPort}, Postgres ${pgPort})`)
    return {
      url,
      anonKey: anon,
      users,
      jwtFor: (user, aal = 'aal2') => userJwt(user, aal, secret),
      /** Query SQL come amministratore (per verificare le righe dalle prove). */
      sql: (q) => psql(q),
      requests,
      dir,
      stop,
    }
  } catch (e) {
    await stop()
    throw e
  }
}

/** Variabili per una build dell'app che punta allo stack locale. */
export function buildEnv(port = DEFAULTS.port, secret = LOCAL_JWT_SECRET) {
  return { VITE_SUPABASE_URL: `http://localhost:${port}`, VITE_SUPABASE_ANON_KEY: anonKey(secret) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--env')) {
    for (const [k, v] of Object.entries(buildEnv())) console.log(`${k}=${v}`)
    process.exit(0)
  }
  const stack = await startStack()
  console.log(
    JSON.stringify(
      {
        url: stack.url,
        anonKey: stack.anonKey,
        users: stack.users.map((u) => ({ email: u.email, password: u.password, aal2Token: stack.jwtFor(u) })),
        build: `VITE_SUPABASE_URL=${stack.url} VITE_SUPABASE_ANON_KEY=${stack.anonKey} npx vite build --outDir dist-poltrona`,
        utente: userInfo().username,
      },
      null,
      2,
    ),
  )
  const bye = async () => {
    await stack.stop()
    process.exit(0)
  }
  process.on('SIGINT', bye)
  process.on('SIGTERM', bye)
}
