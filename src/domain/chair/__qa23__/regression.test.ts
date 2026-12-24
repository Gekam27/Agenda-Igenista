// @vitest-environment node
/**
 * QA Fasi 2 e 3 — regressioni e vincoli della missione.
 * - Fase 0: le uscite di tidyNotes / tidyNotesReport / tidyDictation / spokenPunctuation / classify sui 216 casi
 *   sono IDENTICHE a prima (impronte calcolate su 6d8a64f in phase0-golden.json): l'estrazione degli helper
 *   condivisi della Fase 3 non deve cambiare nulla.
 * - PR 40–46: le loro suite esistono ancora (lo stato verde si verifica eseguendo l'intera suite, vedi FASI2-3-QA.md).
 * - Vincoli: min_protocol / SYNC_PROTOCOL invariati, LEGACY_BLOB_WRITE attivo, nessuna migrazione SQL nuova,
 *   nessun modello generativo né rete nel motore, nessun modulo di esportazione che legga la seduta o la bozza.
 */
import { describe, expect, it } from 'vitest'
import data from '../../__fixtures__/tidyNotes-cases.json'
import golden from './phase0-golden.json'
import { classify, tidyNotes, tidyNotesReport } from '../../tidyNotes'
import { tidyDictation } from '../../tidyDictation'
import { spokenPunctuation } from '../../spokenPunctuation'
import { LEGACY_BLOB_WRITE, SYNC_PROTOCOL } from '../../../sync/engine'
import { SYNC_TABLES } from '../../../data/dexieStore'
import { CHAIR_UI_FILES, checkChairIsolation } from '../testing/importGuard'

const cases = (data as unknown as { cases: { id: string; input: string }[] }).cases
const prints = (golden as unknown as { count: number; cases: Record<string, string> }).cases

async function sha16(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16)
}

describe('regressione · Fase 0 (216 casi)', () => {
  it('la fixture ha ancora 216 casi, gli stessi id', () => {
    expect(cases).toHaveLength(216)
    expect(cases.map((c) => c.id).sort()).toEqual(Object.keys(prints).sort())
  })
  it('uscite identiche, caso per caso', async () => {
    const changed: string[] = []
    for (const c of cases) {
      const d = tidyDictation(c.input)
      const v = JSON.stringify([tidyNotes(c.input), tidyNotesReport(c.input), d, tidyNotes(d), spokenPunctuation(c.input), classify(c.input)])
      if ((await sha16(v)) !== prints[c.id]) changed.push(c.id)
    }
    expect(changed, 'casi della Fase 0 con uscita cambiata').toEqual([])
  })
})

describe('regressione · suite delle PR 40–46 presenti', () => {
  const tests = import.meta.glob(['/src/**/*.test.ts', '/src/**/*.test.tsx'], { query: '?raw', import: 'default' })
  const files = Object.keys(tests)
  for (const f of [
    '/src/sync/consolidation.test.ts', // PR 40
    '/src/sync/conflicts.test.ts', // PR 41
    '/src/sync/patient-delete.test.ts', // PR 42
    '/src/sync/file-versions.test.ts', // PR 43
    '/src/sync/restore-snapshot.test.ts', // PR 44
    '/src/domain/tidyNotes.cases.test.ts', // PR 45
    '/src/domain/chair/visibility.test.ts', // PR 46
    '/src/domain/chair/__qa__/isolation.test.ts', // PR 46 (QA)
  ])
    it(f, () => expect(files).toContain(f))
})

describe('vincoli della missione', () => {
  it('protocollo di sincronizzazione invariato e LEGACY_BLOB_WRITE attivo', () => {
    expect(SYNC_PROTOCOL).toBe(3)
    expect(LEGACY_BLOB_WRITE).toBe(true)
  })

  it('nessuna nuova migrazione SQL (nessuna modifica diretta a Supabase)', () => {
    // La 0016 (permessi espliciti) non riguarda la seduta.
    const sql = Object.keys(import.meta.glob('/supabase/migrations/*.sql', { query: '?raw', import: 'default' })).filter((f) => !f.includes('/0016_'))
    expect(sql).toHaveLength(14)
    expect(sql.some((f) => f.includes('0014_protocollo_sincronizzazione'))).toBe(true)
  })

  it('le tabelle sincronizzate: le tabelle di lavoro della seduta non ci sono, solo la loro copia cifrata', () => {
    expect([...SYNC_TABLES].sort()).toEqual(
      ['studios', 'treatmentTypes', 'patients', 'appointments', 'visits', 'photos', 'shares', 'consents', 'aiNotes', 'payments', 'ecm', 'deadlines', 'docs', 'conflicts', 'worked', 'chairNotes'].sort(),
    )
  })

  const app = import.meta.glob(['/src/**/*.{ts,tsx,js,jsx,mjs,cjs,mts}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const mcp = import.meta.glob(['/mcp/src/**/*.{ts,tsx,js,mjs}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

  it('il motore (organize/) non usa rete, modelli generativi o servizi esterni', () => {
    const engine = Object.entries(app).filter(([f]) => f.startsWith('/src/domain/chair/organize/') && !/\.test\./.test(f))
    expect(engine.length, 'src/domain/chair/organize/ non esiste ancora').toBeGreaterThan(0)
    for (const [f, src] of engine) {
      expect(src, f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon|supabase|openai|anthropic|@google|ollama|transformers|onnx|tensorflow|webllm|createClient/i)
      expect(src, `${f}: niente DOM nel motore puro`).not.toMatch(/\bdocument\.|\bwindow\.|localStorage|sessionStorage/)
    }
  })

  it('nessun modulo di esportazione (AI, giornale, brief, PDF, link, consegna, MCP) legge seduta o bozza', () => {
    const exportFiles = Object.entries({ ...app, ...mcp }).filter(
      ([f]) => /^\/(src\/domain\/(aiExport|brief|giornale|recap)|src\/share\/|mcp\/src\/)/.test(f) && !/\.test\./.test(f),
    )
    for (const [f, src] of exportFiles) expect(/domain\/chair|chairSessions|chairDrafts|chairNotes|organize\//.test(src), f).toBe(false)
  })

  it('la guardia di isolamento della Fase 1 resta verde con i file delle Fasi 2 e 3', () => {
    expect(checkChairIsolation({ ...app, ...mcp }, { allowed: CHAIR_UI_FILES })).toEqual([])
  })

  it('nessun file dell\'app scrive appunti o bozze in localStorage/sessionStorage (architettura §9.3)', () => {
    for (const [f, src] of Object.entries(app)) {
      if (/\.test\.|\/__qa|\/testing\//.test(f)) continue
      if (/^\/src\/(domain\/chair\/|data\/chair)/.test(f)) expect(src, f).not.toMatch(/localStorage|sessionStorage/)
    }
  })
})
