/**
 * In poltrona, Fase 4 (QA, agente 3) — preparazione della prova tra due browser sullo STACK LOCALE:
 * Postgres + migrazioni 0001…0015 + PostgREST veri (e2e/poltrona-stack, agente 2), build dell'app che parla SOLO con
 * lo stack (http://localhost:54371), server statico su http://localhost:4176. Mai Supabase vero, solo dati sintetici.
 * Si attiva solo con E2E_POLTRONA_STACK=1 (vedi e2e/poltrona-qa.config.ts).
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error modulo .mjs senza tipi
import { startStack } from '../poltrona-stack/stack.mjs'

export const QA_PORTS = { port: 54371, pgrstPort: 54372, pgPort: 54373, web: 4176 }
export const QA_DIST = 'dist-poltrona-qa'

function productionOrigin(): string {
  try {
    const m = /VITE_SUPABASE_URL=(\S+)/.exec(readFileSync('.env.production', 'utf8'))
    return m ? new URL(m[1]).host : ''
  } catch {
    return ''
  }
}

export default async function globalSetup() {
  if (!process.env.E2E_POLTRONA_STACK) return
  const stack = await startStack({ port: QA_PORTS.port, pgrstPort: QA_PORTS.pgrstPort, pgPort: QA_PORTS.pgPort })
  const url = new URL(stack.url)
  if (url.hostname !== 'localhost') throw new Error(`stack non locale: ${stack.url}`)
  if (!process.env.POLTRONA_QA_SKIP_BUILD || !existsSync(QA_DIST)) {
    const r = spawnSync('npx', ['vite', 'build', '--outDir', QA_DIST, '--emptyOutDir'], {
      env: { ...process.env, VITE_SUPABASE_URL: stack.url, VITE_SUPABASE_ANON_KEY: stack.anonKey },
      stdio: 'inherit',
    })
    if (r.status !== 0) throw new Error('build per lo stack locale fallita')
  }
  // La build NON deve contenere l'indirizzo di produzione.
  const prod = productionOrigin()
  if (prod) {
    for (const f of readdirSync(join(QA_DIST, 'assets'))) {
      if (readFileSync(join(QA_DIST, 'assets', f), 'utf8').includes(prod)) throw new Error(`la build contiene ${prod} (${f})`)
    }
    for (const f of ['index.html', 'pc.html']) {
      if (readFileSync(join(QA_DIST, f), 'utf8').includes(prod)) throw new Error(`la build contiene ${prod} (${f})`)
    }
  }
  const web = spawn('node', ['e2e/serve.mjs', QA_DIST, String(QA_PORTS.web)], { stdio: 'ignore' })
  for (let i = 0; i < 50; i++) {
    const ok = await fetch(`http://localhost:${QA_PORTS.web}/pc.html`).then((r) => r.ok, () => false)
    if (ok) break
    await new Promise((r) => setTimeout(r, 100))
  }
  process.env.POLTRONA_QA_STACK_URL = stack.url
  process.env.POLTRONA_QA_ANON = stack.anonKey
  return async () => {
    web.kill()
    await stack.stop()
  }
}
