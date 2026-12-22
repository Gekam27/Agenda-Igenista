#!/usr/bin/env node
// In poltrona, Fase 4 — controllo della pagina PC sul codice COMPILATO (dopo `vite build`).
// Uso: node scripts/check-pc-bundle.mjs [cartella, predefinita dist]
// Verifica che pc.html e TUTTI i file JS che carica (anche indirettamente) non usino memorizzazione persistente
// (localStorage, sessionStorage, IndexedDB, cookie, Cache API), service worker o l'autenticazione di supabase-js;
// che pc.html abbia la CSP, nessun manifest, e che il service worker non la metta in cache.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

const dist = process.argv[2] ?? 'dist'
const errors = []
const fail = (m) => errors.push(m)
const read = (p) => readFileSync(join(dist, p), 'utf8')

if (!existsSync(join(dist, 'pc.html'))) {
  console.error(`check-pc-bundle: ${dist}/pc.html non trovato (esegui prima vite build)`)
  process.exit(1)
}
const html = read('pc.html')

// 1. pc.html
if (!/<meta http-equiv="Content-Security-Policy" content="[^"]*default-src 'self'/.test(html)) fail('pc.html: manca la CSP')
if (!/connect-src 'self'/.test(html)) fail('pc.html: CSP senza connect-src')
if (/rel="manifest"/.test(html)) fail('pc.html: contiene il manifest (la pagina PC non è un\'app installabile)')
if (/registerSW|serviceWorker/.test(html)) fail('pc.html: registra un service worker')
if (!/<meta name="referrer" content="no-referrer"/.test(html)) fail('pc.html: manca referrer no-referrer')
if (/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(html)) fail('pc.html: script in linea')

// 2. file JS raggiunti da pc.html (script, modulepreload, import statici e dinamici tra chunk)
const start = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="\.?\/?(assets\/[^"]+\.js)"/g)].map((m) => m[1])
if (!start.some((f) => /assets\/pc-/.test(f))) fail('pc.html: chunk pc-*.js non trovato')
const seen = new Set()
const queue = [...start]
while (queue.length) {
  const f = queue.shift()
  if (seen.has(f)) continue
  seen.add(f)
  if (!existsSync(join(dist, f))) {
    fail(`file mancante: ${f}`)
    continue
  }
  const src = read(f)
  for (const m of src.matchAll(/(?:from|import)\s*\(?\s*["'`](\.{1,2}\/[^"'`]+\.js)["'`]/g)) queue.push(normalize(join(dirname(f), m[1])))
}

const FORBIDDEN = [
  [/\blocalStorage\b/, 'localStorage'],
  [/\bsessionStorage\b/, 'sessionStorage'],
  [/\bindexedDB\b/, 'indexedDB'],
  [/\bIDBFactory\b|\bIDBDatabase\b/, 'IndexedDB'],
  [/document\.cookie/, 'document.cookie'],
  [/\bcaches\.(open|match|keys|delete|has)\b/, 'Cache API'],
  [/\bnavigator\.serviceWorker\b|\.serviceWorker\.register\b/, 'service worker'],
  [/GoTrueClient|persistSession|autoRefreshToken|auth-token|\/auth\/v1\//, 'autenticazione supabase-js'],
  [/\bDexie\b/, 'Dexie'],
  [/\bworkbox\b/i, 'workbox'],
]
for (const f of seen) {
  const src = read(f)
  for (const [re, name] of FORBIDDEN) if (re.test(src)) fail(`${f}: usa ${name}`)
}

// 3. service worker: pc.html e il chunk pc mai in precache
if (existsSync(join(dist, 'sw.js'))) {
  const sw = read('sw.js')
  if (/["']pc\.html["']|assets\/pc-/.test(sw)) fail('sw.js: pc.html o il chunk pc in precache')
}

// 4. _headers (indirizzo dedicato): pc.html no-store
if (existsSync(join(dist, '_headers'))) {
  const h = read('_headers')
  if (!/\/pc\.html\n\s+Cache-Control: no-store/.test(h)) fail('_headers: manca Cache-Control: no-store per /pc.html')
}

if (errors.length) {
  console.error('check-pc-bundle: pagina PC NON isolata:\n- ' + errors.join('\n- '))
  process.exit(1)
}
console.log(`check-pc-bundle: ok (${seen.size} file JS controllati: ${[...seen].join(', ')})`)
