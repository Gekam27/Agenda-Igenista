/**
 * In poltrona, Fase 4 — guardia della pagina PC (pc.html + src/pc/). Funzione PURA su sorgenti in memoria
 * (percorso → testo), usata da isolation.test.ts sul codice reale (import.meta.glob) e su sonde sintetiche.
 *
 * Il PC dello studio è un ambiente non fidato e senza account. Partendo da ogni file di src/pc/ (e dagli script di
 * pc.html) si seguono gli import NON di solo tipo, anche indiretti. Violazioni:
 * - un modulo raggiunto in src/data/ (Dexie, cassaforte; ammesso solo src/data/types, senza codice), src/sync/,
 *   src/platform/, src/ui/, src/pages/, src/share/, src/domain/ (tranne src/domain/chair/organize/types, la
 *   tabella delle sezioni);
 * - un pacchetto esterno vietato: dexie, @supabase/* (niente supabase-js né la sua sessione salvata), idb*,
 *   localforage, workbox-* (niente service worker);
 * - in un file raggiunto: localStorage, sessionStorage, indexedDB, document.cookie, caches, serviceWorker,
 *   BroadcastChannel, import() non letterale.
 * La prova sul codice COMPILATO (dist/assets del pc) è in scripts/check-pc-bundle.mjs.
 *
 * Nessun tipo DOM né Node.
 */

export interface PcViolation {
  file: string
  reason: string
}

/** Risolve uno specificatore relativo/alias a un percorso assoluto senza estensione; undefined = pacchetto esterno. */
export function resolveSpecifier(from: string, spec: string): string | undefined {
  let p: string
  if (spec.startsWith('.')) p = from.slice(0, from.lastIndexOf('/') + 1) + spec
  else if (spec.startsWith('@/') || spec.startsWith('~/')) p = '/src/' + spec.slice(2)
  else if (spec.startsWith('/')) p = spec
  else if (spec.startsWith('src/')) p = '/' + spec
  else return undefined
  const parts: string[] = []
  for (const part of p.replace(/[?#].*$/, '').split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return ('/' + parts.join('/')).replace(/\.(tsx?|jsx?|mjs|cjs|mts|cts)$/, '').replace(/\/index$/, '')
}

const EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts']
const ALLOWED_INTERNAL = ['/src/data/types', '/src/domain/chair/organize/types']
const FORBIDDEN_DIRS = ['/src/data/', '/src/sync/', '/src/platform/', '/src/ui/', '/src/pages/', '/src/share/', '/src/domain/', '/src/sw/']
const FORBIDDEN_PACKAGES = [/^dexie/, /^@supabase\//, /^idb/, /^localforage/, /^workbox-/, /^virtual:pwa/]
export const FORBIDDEN_PC_APIS: readonly [RegExp, string][] = [
  [/\blocalStorage\b/, 'localStorage'],
  [/\bsessionStorage\b/, 'sessionStorage'],
  [/\bindexedDB\b/, 'indexedDB'],
  [/\bdocument\.cookie\b/, 'document.cookie'],
  [/\bcaches\s*\./, 'Cache API'],
  [/\bserviceWorker\b/, 'serviceWorker'],
  [/\bBroadcastChannel\b/, 'BroadcastChannel'],
]

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
}

/** Import con effetto a runtime (esclusi `import type` / `export type`). */
function valueImports(src: string): string[] {
  const out: string[] = []
  const re = /\b(import|export)\s+(type\s+)?(?:[^'"`;]*?\sfrom\s*)?['"`]([^'"`]+)['"`]/g
  for (const m of src.matchAll(re)) if (!m[2]) out.push(m[3])
  for (const m of src.matchAll(/\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) out.push(m[1])
  for (const m of src.matchAll(/<script[^>]*\ssrc\s*=\s*['"]([^'"]+)['"]/g)) out.push(m[1])
  return out
}

function findSource(sources: Record<string, string>, resolved: string): string | undefined {
  if (resolved in sources) return resolved
  for (const e of EXTS) if (resolved + e in sources) return resolved + e
  for (const e of EXTS) if (`${resolved}/index${e}` in sources) return `${resolved}/index${e}`
  return undefined
}

const noExt = (f: string) => f.replace(/\.(tsx?|jsx?|mjs|mts)$/, '')

/** Applica la guardia della pagina PC. `entries` predefinite: i file di src/pc/ (non test) e /pc.html. */
export function checkPcIsolation(sources: Record<string, string>, entries?: string[]): PcViolation[] {
  const isTest = (f: string) => /\.test\.[cm]?[jt]sx?$/.test(f) || f.includes('/testing/')
  const start = entries ?? Object.keys(sources).filter((f) => (f.startsWith('/src/pc/') && !isTest(f)) || f === '/pc.html')
  const out: PcViolation[] = []
  const seen = new Set<string>()
  const queue = [...start]
  while (queue.length) {
    const file = queue.shift()!
    if (seen.has(file)) continue
    seen.add(file)
    const raw = sources[file]
    if (raw === undefined) continue
    const src = file.endsWith('.html') ? raw : stripComments(raw)
    if (!file.endsWith('.html')) {
      for (const [re, name] of FORBIDDEN_PC_APIS) if (re.test(src)) out.push({ file, reason: `usa ${name}` })
      if (/\bimport\s*\(\s*(?!['"`])/.test(src)) out.push({ file, reason: 'import dinamico con argomento non letterale' })
    }
    for (const spec of valueImports(src)) {
      const r = resolveSpecifier(file, spec)
      if (r === undefined) {
        if (FORBIDDEN_PACKAGES.some((p) => p.test(spec))) out.push({ file, reason: `importa il pacchetto ${spec}` })
        continue
      }
      const base = noExt(r)
      if (!ALLOWED_INTERNAL.includes(base) && FORBIDDEN_DIRS.some((d) => base.startsWith(d) || base + '/' === d)) {
        out.push({ file, reason: `raggiunge ${base}` })
        continue
      }
      const next = findSource(sources, r)
      if (next) queue.push(next)
    }
  }
  return out
}

/** File raggiunti dalla pagina PC (per le prove: la guardia non deve essere vuota). */
export function pcReachable(sources: Record<string, string>, entries?: string[]): string[] {
  const start = entries ?? Object.keys(sources).filter((f) => (f.startsWith('/src/pc/') && !/\.test\./.test(f)) || f === '/pc.html')
  const seen = new Set<string>()
  const queue = [...start]
  while (queue.length) {
    const f = queue.shift()!
    if (seen.has(f) || sources[f] === undefined) continue
    seen.add(f)
    const src = f.endsWith('.html') ? sources[f] : stripComments(sources[f])
    for (const spec of valueImports(src)) {
      const r = resolveSpecifier(f, spec)
      const next = r && findSource(sources, r)
      if (next) queue.push(next)
    }
  }
  return [...seen]
}
