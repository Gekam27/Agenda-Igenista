// Crea bundle/server/index.js: un solo file con tutte le dipendenze, pronto
// per Claude Desktop (che ha già Node.js al suo interno).
import { build } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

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
  logLevel: 'info',
})
await copyFile('../LICENSE', 'bundle/LICENSE').catch(() => {})
console.log('Pronto: bundle/server/index.js')
