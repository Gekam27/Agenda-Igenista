/**
 * Guardia di isolamento degli appunti "In poltrona" (visibilità "Solo personale").
 *
 * Funzione PURA su sorgenti in memoria (percorso → testo), usata da visibility.test.ts sul codice reale
 * (import.meta.glob) e su sonde sintetiche. Regola: fuori dal motore degli appunti nessun file può leggere la
 * seduta, se non è nell'elenco `allowed` (la schermata "In poltrona" di Codex, quando arriverà). Le uscite verso
 * terzi ricevono il testo solo da `forThirdParties` / `notesForVisit` tramite un file autorizzato.
 *
 * Cosa conta come violazione in un file CONTROLLATO:
 * - un import/export/import()/require/import.meta.glob il cui percorso, risolto (relativo, alias `@/`, `/src/`,
 *   `src/`; estensioni .ts/.tsx/.js/.jsx/.mjs/.cjs/.mts; `index`), cade in src/domain/chair fuori dai bersagli
 *   pubblici ({@link PUBLIC_CHAIR_TARGETS}: tipi e dettatura);
 * - un `import(...)` con argomento non letterale (non verificabile);
 * - una stringa che nomina `domain/chair/...` non pubblico (percorsi costruiti a pezzi);
 * - gli identificatori {@link FORBIDDEN_IDENTIFIERS} e l'accesso `.versions`.
 *
 * File controllati: tutti tranne i file interni conosciuti ({@link KNOWN_CHAIR_FILES}), i test (`*.test.*`,
 * non entrano nel build) e quelli in `allowed`. Un NUOVO file dentro src/domain/chair non censito è controllato:
 * un modulo di esportazione messo lì viene preso.
 *
 * Nessun tipo DOM né Node: compila con tsconfig.sw.
 */

const CHAIR = '/src/domain/chair/'

/**
 * La schermata "In poltrona": l'unica interfaccia che mostra la seduta, a chi l'ha scritta. Si passa come `allowed`.
 * Aggiungere qui SOLO file di quella schermata, mai qualcosa che esporta, invia o stampa.
 */
export const CHAIR_UI_FILES: readonly string[] = [
  '/src/pages/Chair.tsx',
  '/src/pages/chair/Compose.tsx',
  '/src/pages/chair/Documents.tsx',
  '/src/pages/chair/Panels.tsx',
  '/src/pages/chair/Review.tsx',
  '/src/pages/chair/review.ts',
  '/src/pages/chair/service.ts',
]

/** File interni del motore: possono usare la seduta. Aggiungere qui SOLO file del motore, mai esportazioni. */
export const KNOWN_CHAIR_FILES: readonly string[] = [
  '/src/domain/chair/types.ts',
  '/src/domain/chair/session.ts',
  '/src/domain/chair/manager.ts',
  '/src/domain/chair/drafts.ts',
  '/src/domain/chair/persistence.ts',
  '/src/domain/chair/dictation.ts',
  '/src/domain/chair/organize/types.ts',
  '/src/domain/chair/organize/sha256.ts',
  '/src/domain/chair/organize/text.ts',
  '/src/domain/chair/organize/classify.ts',
  '/src/domain/chair/organize/fields.ts',
  '/src/domain/chair/organize/engine.ts',
  '/src/domain/chair/organize/validate.ts',
  '/src/domain/chair/organize/draft.ts',
  '/src/domain/chair/organize/approve.ts',
  '/src/domain/chair/organize/outputs.ts',
  '/src/domain/chair/organize/composer.ts',
  '/src/domain/chair/testing/fakeRecognizer.ts',
  '/src/domain/chair/testing/importGuard.ts',
  '/src/domain/chair/testing/draftContract.ts',
  '/src/domain/chair/__qa__/adapter.ts',
  '/src/domain/chair/__qa__/fakes.ts',
  '/src/domain/chair/__qa__/harness.ts',
]

/** Bersagli in src/domain/chair importabili da chiunque (senza estensione): non contengono appunti. */
export const PUBLIC_CHAIR_TARGETS: readonly string[] = ['types', 'dictation', 'testing/fakeRecognizer']

/**
 * Fase 4 (trasferimento al PC): i file in src/transfer/ e src/pc/ possono importare SOLO questi moduli in più, che
 * leggono la nota APPROVATA (mai la seduta, le bozze o gli appunti personali). Sedute, bozze, manager, persistenza
 * e il resto del motore restano vietati. La guardia più stretta della pagina PC è in src/transfer/testing/isolation.ts.
 */
export const TRANSFER_CHAIR_TARGETS: readonly string[] = ['organize/types', 'organize/approve', 'organize/outputs']
const TRANSFER_DIRS = /^\/src\/(transfer|pc)\//

/** Identificatori che fuori dal motore indicano una lettura diretta degli appunti. */
export const FORBIDDEN_IDENTIFIERS: readonly string[] = [
  'activeSegments',
  'clinicalSegments',
  'personalSegments',
  'personalText',
  'rawText',
  'ChairSegment',
  'ChairSession',
  'ChairSessionManager',
]

export interface GuardViolation {
  file: string
  reason: string
}

export interface GuardOptions {
  /** File fuori dal motore autorizzati a leggere la seduta (percorsi come le chiavi delle sorgenti). */
  allowed?: readonly string[]
}

const EXT = /\.(tsx?|jsx?|mjs|cjs|mts|cts)$/

function dirname(p: string): string {
  return p.slice(0, p.lastIndexOf('/') + 1)
}

function normalize(p: string): string {
  const out: string[] = []
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return '/' + out.join('/')
}

/** Risolve uno specificatore a un percorso assoluto senza estensione, o undefined per i moduli esterni. */
export function resolveSpecifier(from: string, spec: string): string | undefined {
  let p: string
  if (spec.startsWith('.')) p = dirname(from) + spec
  else if (spec.startsWith('@/')) p = '/src/' + spec.slice(2)
  else if (spec.startsWith('/')) p = spec
  else if (spec.startsWith('src/')) p = '/' + spec
  else if (spec.startsWith('~/')) p = '/src/' + spec.slice(2)
  else return undefined
  p = normalize(p.replace(/[?#].*$/, '')).replace(EXT, '')
  return p.replace(/\/index$/, '')
}

/** true se il percorso risolto (senza estensione) è un bersaglio vietato dentro src/domain/chair. */
function isRestricted(resolved: string, from = ''): boolean {
  const base = CHAIR.slice(0, -1)
  if (resolved === base) return true // index della cartella
  if (!resolved.startsWith(CHAIR)) return false
  const target = resolved.slice(CHAIR.length)
  if (TRANSFER_DIRS.test(from) && TRANSFER_CHAIR_TARGETS.includes(target)) return false
  return !PUBLIC_CHAIR_TARGETS.includes(target)
}

/** Glob con caratteri jolly: vietato se la parte fissa cade in src/domain/chair (o la contiene). */
function globHitsChair(resolvedPattern: string): boolean {
  const fixed = resolvedPattern.split(/[*{[]/)[0]
  return fixed.startsWith(CHAIR) || CHAIR.startsWith(fixed) || isRestricted(resolvedPattern)
}

const Q = `['"\`]`
const SPEC = `${Q}([^'"\`]+)${Q}`
const PATTERNS: RegExp[] = [
  new RegExp(`\\bfrom\\s*${SPEC}`, 'g'), // import … from / export … from
  new RegExp(`\\bimport\\s*${SPEC}`, 'g'), // import 'x'
  new RegExp(`\\bimport\\s*\\(\\s*${SPEC}`, 'g'), // import('x')
  new RegExp(`\\brequire\\s*\\(\\s*${SPEC}`, 'g'), // require('x')
]
const GLOB = new RegExp(`import\\.meta\\.glob\\s*(?:<[^>]*>)?\\s*\\(\\s*(\\[[^\\]]*\\]|${SPEC})`, 'g')
const DYNAMIC_NON_LITERAL = /\bimport\s*\(\s*(?!['"`])/g
const STRING_LIT = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g

/** Toglie i commenti (i nomi citati nella documentazione non sono letture). Approssimato ma prudente. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
}

function checkFile(file: string, raw: string): string[] {
  const src = stripComments(raw)
  const reasons: string[] = []
  for (const re of PATTERNS) {
    for (const m of src.matchAll(re)) {
      const r = resolveSpecifier(file, m[1])
      if (r && isRestricted(r, file)) reasons.push(`importa ${m[1]}`)
    }
  }
  for (const m of src.matchAll(GLOB)) {
    const specs = m[2] !== undefined ? [m[2]] : [...m[1].matchAll(/['"`]!?([^'"`]+)['"`]/g)].map((x) => x[1])
    for (const spec of specs) {
      const r = resolveSpecifier(file, spec)
      if (r && globHitsChair(r)) reasons.push(`import.meta.glob su ${spec}`)
    }
  }
  if (DYNAMIC_NON_LITERAL.test(src)) reasons.push('import() con argomento non letterale')
  DYNAMIC_NON_LITERAL.lastIndex = 0
  const transfer = TRANSFER_DIRS.test(file)
  for (const m of src.matchAll(STRING_LIT)) {
    if (transfer && /domain\/chair\/organize\/(types|approve|outputs)(\.\w+)?$/.test(m[2])) continue
    if (/domain\/chair\b/.test(m[2]) && !/domain\/chair\/(types|dictation|testing\/fakeRecognizer)(\.\w+)?$/.test(m[2])) {
      if (!reasons.some((x) => x.includes(m[2]))) reasons.push(`stringa che nomina ${m[2]}`)
    }
  }
  for (const id of FORBIDDEN_IDENTIFIERS) if (new RegExp(`\\b${id}\\b`).test(src)) reasons.push(`usa ${id}`)
  if (/\.versions\b/.test(src)) reasons.push('accede a .versions')
  return reasons
}

/** Applica la guardia: restituisce le violazioni (vuoto = tutto a posto). */
export function checkChairIsolation(sources: Record<string, string>, options: GuardOptions = {}): GuardViolation[] {
  const allowed = new Set(options.allowed ?? [])
  const out: GuardViolation[] = []
  for (const [file, src] of Object.entries(sources)) {
    if (KNOWN_CHAIR_FILES.includes(file) || allowed.has(file) || /\.test\.[cm]?[jt]sx?$/.test(file)) continue
    for (const reason of checkFile(file, src)) out.push({ file, reason })
  }
  return out
}
