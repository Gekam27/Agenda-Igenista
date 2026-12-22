/// <reference types="vite/client" />
/**
 * Isolamento della pagina PC e del trasferimento: guardia sugli import (codice reale + sonde sintetiche).
 */
import { describe, expect, it } from 'vitest'
import { checkChairIsolation } from '../domain/chair/testing/importGuard'
import { checkPcIsolation, pcReachable } from './testing/isolation'

const app = import.meta.glob(['/src/**/*.{ts,tsx,js,jsx,mjs,mts}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const html = import.meta.glob(['/pc.html', '/index.html'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const all = { ...app, ...html }

describe('guardia di src/transfer e src/pc verso il motore degli appunti', () => {
  it('il codice reale di src/transfer e src/pc non viola la guardia', () => {
    const mine = Object.fromEntries(Object.entries(app).filter(([f]) => /^\/src\/(transfer|pc)\//.test(f)))
    expect(Object.keys(mine).length).toBeGreaterThan(3)
    expect(checkChairIsolation(mine)).toEqual([])
  })

  const allowed: [string, string][] = [
    ['/src/transfer/x.ts', "import { verifyApprovedNote } from '../domain/chair/organize/approve'"],
    ['/src/transfer/x.ts', "import { notaStudio } from '../domain/chair/organize/outputs'"],
    ['/src/pc/x.ts', "import { SECTION_TITLES } from '../domain/chair/organize/types'"],
  ]
  for (const [f, src] of allowed) it(`consentito: ${src}`, () => expect(checkChairIsolation({ [f]: src })).toEqual([]))

  const denied: [string, string][] = [
    ['/src/transfer/x.ts', "import { activeSegments } from '../domain/chair/session'"],
    ['/src/transfer/x.ts', "import { ChairSessionManager } from '../domain/chair/manager'"],
    ['/src/transfer/x.ts', "import { openChairPersistence } from '../domain/chair/persistence'"],
    ['/src/transfer/x.ts', "import { saveDraft } from '../domain/chair/drafts'"],
    ['/src/transfer/x.ts', "import { composeDraft } from '../domain/chair/organize/draft'"],
    ['/src/transfer/x.ts', "import { openChairComposer } from '../domain/chair/organize/composer'"],
    ['/src/transfer/x.ts', "import { organizeItems } from '../domain/chair/organize/engine'"],
    ['/src/pc/x.ts', "import { promemoriaPersonali } from '../domain/chair/organize/composer'"],
    ['/src/pc/x.ts', "const t = personalText(s)"],
    // l'eccezione vale solo per src/transfer e src/pc
    ['/src/share/x.ts', "import { notaStudio } from '../domain/chair/organize/outputs'"],
  ]
  for (const [f, src] of denied) it(`vietato in ${f}: ${src}`, () => expect(checkChairIsolation({ [f]: src }).length).toBeGreaterThan(0))
})

describe('guardia della pagina PC (import raggiunti, API di memorizzazione)', () => {
  it('il codice reale della pagina PC non viola la guardia', () => {
    expect(checkPcIsolation(all)).toEqual([])
  })

  it('se la pagina PC esiste, la guardia la percorre davvero', () => {
    const reach = pcReachable(all)
    if (!('/pc.html' in html)) return // la pagina arriva dal ramo dell'agente 1
    expect(reach).toContain('/pc.html')
    expect(reach.some((f) => f.startsWith('/src/pc/'))).toBe(true)
    expect(reach.some((f) => f.startsWith('/src/transfer/'))).toBe(true)
  })

  const base = { '/src/pc/main.ts': "import { x } from '../transfer/pc'", '/src/transfer/pc.ts': "import type { Visit } from '../data/types'\nexport const x = 1" }
  it('di base: nessuna violazione (anche con import di solo tipo)', () => expect(checkPcIsolation(base)).toEqual([]))

  const probes: [string, Record<string, string>][] = [
    ['Dexie indiretto', { ...base, '/src/transfer/pc.ts': "import { db } from '../data/db'\nexport const x = 1" }],
    ['dexieStore', { '/src/pc/main.ts': "import { createDexieStore } from '../data/dexieStore'" }],
    ['sincronizzazione', { '/src/pc/main.ts': "import { sync } from '../sync/engine'" }],
    ['piattaforma', { '/src/pc/main.ts': "import { x } from '@/platform/native'" }],
    ['supabase-js', { '/src/pc/main.ts': "import { createClient } from '@supabase/supabase-js'" }],
    ['supabase-js indiretto', { ...base, '/src/transfer/pc.ts': "export { createClient } from '@supabase/supabase-js'" }],
    ['dexie pacchetto', { '/src/pc/main.ts': "import Dexie from 'dexie'" }],
    ['service worker', { '/src/pc/main.ts': "import { registerSW } from 'virtual:pwa-register'" }],
    ['motore della Fase 3', { '/src/pc/main.ts': "import { buildTransferPayload } from '../transfer/payload'", '/src/transfer/payload.ts': "import { verifyApprovedNote } from '../domain/chair/organize/approve'" }],
    ['localStorage', { '/src/pc/main.ts': "localStorage.setItem('k', 'v')" }],
    ['sessionStorage indiretto', { ...base, '/src/transfer/pc.ts': "window.sessionStorage.k = 1\nexport const x = 1" }],
    ['indexedDB', { '/src/pc/main.ts': "indexedDB.open('x')" }],
    ['cookie', { '/src/pc/main.ts': "document.cookie = 'a=1'" }],
    ['Cache API', { '/src/pc/main.ts': "await caches.open('x')" }],
    ['serviceWorker', { '/src/pc/main.ts': "navigator.serviceWorker.register('/sw.js')" }],
    ['import non letterale', { '/src/pc/main.ts': "const m = await import(name)" }],
    ['script di pc.html', { '/pc.html': '<script type="module" src="/src/pc/main.ts"></script>', '/src/pc/main.ts': "import { db } from '../data/db'" }],
  ]
  for (const [name, src] of probes) it(`sonda presa: ${name}`, () => expect(checkPcIsolation(src).length, name).toBeGreaterThan(0))

  it('i commenti non contano', () => {
    expect(checkPcIsolation({ '/src/pc/main.ts': '// niente localStorage qui\n/* né indexedDB */\nexport {}' })).toEqual([])
  })
})
