// Crea bundle/server/index.js: un solo file con tutte le dipendenze, pronto
// per Claude Desktop (che ha già Node.js al suo interno).
import { build } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'

// Indirizzo e chiave pubblica del cloud dall'app (.env.production), se ci sono.
const env = {}
try {
  for (const line of readFileSync('../.env.production', 'utf8').split('\n')) {
    const m = line.match(/^\s*(VITE_SUPABASE_URL|VITE_SUPABASE_ANON_KEY)\s*=\s*(.*)\s*$/)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {
  /* nessuna configurazione cloud: il pacchetto la legge dalle impostazioni */
}

await mkdir('bundle/server', { recursive: true })
await build({
  entryPoints: ['src/main.ts'],
  outfile: 'bundle/server/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  legalComments: 'linked',
  // Alcune dipendenze CommonJS usano require(): lo rendiamo disponibile in ESM.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  // Il codice condiviso con l'app (../src) prende le dipendenze da qui.
  nodePaths: [resolve('node_modules')],
  define: {
    __SUPABASE_URL__: JSON.stringify(env.VITE_SUPABASE_URL ?? ''),
    __SUPABASE_KEY__: JSON.stringify(env.VITE_SUPABASE_ANON_KEY ?? ''),
  },
  logLevel: 'info',
})
await copyFile('../LICENSE', 'bundle/LICENSE').catch(() => {})
console.log('Pronto: bundle/server/index.js')
