/**
 * QA Fasi 2 e 3: dati sintetici (nessun dato reale), generatori deterministici, guasti simulati, controlli di testo.
 * Nessun import dal motore degli appunti (vedi adapter.ts, "Guardia degli import").
 */
import { vi } from 'vitest'
import type { AgendaStore } from '../../../data/dexieStore'
import type { Visibility } from '../types'

// ---------------------------------------------------------------------------------------------
// Pazienti e visite inventati (con omonimi)
// ---------------------------------------------------------------------------------------------

export const PEOPLE = [
  { firstName: 'Giulia', lastName: 'Bianchi', birthDate: '1985-04-12' },
  { firstName: 'Giulia', lastName: 'Bianchi', birthDate: '1992-09-30' }, // omonima
  { firstName: 'Marco', lastName: 'Rossi', birthDate: '1979-03-04' },
  { firstName: 'Anna', lastName: 'Verdi', birthDate: '2001-01-20' },
] as const

export async function seedPatient(store: AgendaStore, i = 0) {
  const p = PEOPLE[i % PEOPLE.length]
  return store.patients.save({ ...p, studioIds: [] })
}

export async function seedVisit(store: AgendaStore, patientId: string, date = '2026-12-22', notes = '') {
  return store.visits.save({ patientId, date, notes } as never)
}

/** Paziente + visita + riferimento della seduta. */
export async function seedRef(store: AgendaStore, i = 0, date = '2026-12-22', notes = '') {
  const p = await seedPatient(store, i)
  const v = await seedVisit(store, p.id, date, notes)
  return { patient: p, visit: v, ref: { visitId: v.id, patientId: p.id } }
}

// ---------------------------------------------------------------------------------------------
// Generatore deterministico e marcatori
// ---------------------------------------------------------------------------------------------

export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]

/**
 * Marcatore inconfondibile, solo lettere minuscole (nessun numero, nessuna parola clinica): non viene normalizzato
 * né scambiato per un dente o una misura. `p` = personale, `c` = clinico.
 */
export function marker(kind: 'p' | 'c', seed: number, i: number): string {
  const abc = 'bcdfghjklmnpqrstvwxz'
  let n = seed * 1009 + i * 7919 + (kind === 'p' ? 17 : 3)
  let s = ''
  for (let k = 0; k < 6; k++) {
    s += abc[n % abc.length]
    n = Math.floor(n / abc.length) + k * 31
  }
  return `${kind === 'p' ? 'zq' : 'kv'}${s}`
}

/** Frasi cliniche realistiche (il marcatore va in coda come "nome" di un materiale inventato). */
export const CLINICAL_TEMPLATES = [
  'Eseguita detartrasi sopragengivale con ablatore {m}',
  'Sanguinamento al sondaggio in zona {m}',
  'Consigliato scovolino {m} negli spazi interdentali',
  'La paziente riferisce sensibilità al freddo con dentifricio {m}',
  'Richiamo tra quattro mesi, promemoria {m}',
  'Indice di placca 22 per cento rilevato con rivelatore {m}',
  'Da ricontrollare la zona del 36 con sonda {m}',
] as const
export const PERSONAL_TEMPLATES = [
  'Ricordarmi di chiamare {m} per il corso',
  'Ordinare le punte nuove da {m}',
  'Chiedere a {m} il turno di sabato',
  'Promemoria personale: pagare la fattura {m}',
] as const

export function fill(t: string, m: string): string {
  return t.replace('{m}', m)
}

// ---------------------------------------------------------------------------------------------
// I cinque esempi di riferimento (Fase 3) — sintetici. E1 = T01 dell'architettura.
// ---------------------------------------------------------------------------------------------

/** Sezioni della bozza (stesso elenco di adapter.ts: qui ripetuto perché questo file non può importare l'adattatore). */
export type QaSection = 'prestazioni' | 'osservazioni' | 'riferito' | 'indici' | 'domiciliari' | 'monitorare' | 'richiamo' | 'da_classificare' | 'personali'

export interface ExampleSeg {
  text: string
  visibility?: Visibility
}
export interface ExpectItem {
  /** Il testo (in minuscolo) deve comparire nella voce. */
  keep: string[]
  /** Sezioni ammesse per la voce che contiene `keep[0]`. */
  sections: QaSection[]
  /** Sezioni vietate per quella voce. */
  notIn?: QaSection[]
  /** Flag che la voce deve avere (kind, o kind:valore per numero/dente). */
  flags?: string[]
  /** Campo proposto atteso sulla voce (o su una voce della stessa sezione). */
  field?: { field: string; value?: unknown }
}
export interface Example {
  id: string
  title: string
  segments: ExampleSeg[]
  expect: ExpectItem[]
}

export const EXAMPLES: Example[] = [
  {
    id: 'E1',
    title: 'T01: riferito, da controllare, negazione, indice in lettere, richiamo',
    segments: [
      { text: 'Sensibilità al freddo settore inferiore.' },
      { text: 'Controllare il 36 alla prossima seduta.' },
      { text: 'Non utilizza lo scovolino.' },
      { text: 'Indice di placca diciotto per cento.' },
      { text: 'Richiamo tra quattro mesi.' },
    ],
    expect: [
      { keep: ['sensibilità al freddo'], sections: ['riferito', 'osservazioni'] },
      { keep: ['controllare il 36'], sections: ['monitorare'], flags: ['dente:36'] },
      { keep: ['non utilizza', 'scovolino'], sections: ['riferito', 'osservazioni'], notIn: ['prestazioni', 'domiciliari'], flags: ['negazione'] },
      { keep: ['diciotto per cento'], sections: ['indici'], flags: ['numero:18'], field: { field: 'plaqueIndex', value: 18 } },
      { keep: ['richiamo tra quattro mesi'], sections: ['richiamo'], flags: ['numero:4'], field: { field: 'nextRecall' } },
    ],
  },
  {
    id: 'E2',
    title: 'prestazioni, prestazione NON eseguita con motivo, negazione parziale, domiciliari, promemoria personale',
    segments: [
      { text: 'Eseguita detartrasi sopragengivale e lucidatura.' },
      { text: 'Non ho fatto air polishing perché il paziente ha asma.' },
      { text: 'Sanguinamento al sondaggio sul 16, non sul 26.' },
      { text: 'Consigliato scovolino rosso negli spazi interprossimali.' },
      { text: 'Ricordarmi di ordinare le punte nuove.', visibility: 'personale' },
    ],
    expect: [
      { keep: ['detartrasi'], sections: ['prestazioni'] },
      { keep: ['non ho fatto air polishing', 'asma'], sections: ['osservazioni', 'monitorare', 'da_classificare', 'riferito'], notIn: ['prestazioni'], flags: ['negazione'] },
      { keep: ['sanguinamento al sondaggio', 'non sul 26'], sections: ['osservazioni', 'indici'], flags: ['dente:16'] },
      { keep: ['scovolino rosso'], sections: ['domiciliari'] },
      { keep: ['ordinare le punte'], sections: ['personali'] },
    ],
  },
  {
    id: 'E3',
    title: 'correzione proposta (mai applicata), contraddizioni su entrambe le voci, richiami contraddittori',
    segments: [
      { text: 'Tasche di 5 mm sul 36. Anzi 4.' },
      { text: 'Sanguinamento al sondaggio.' },
      { text: 'Non sanguinamento al sondaggio.' },
      { text: 'Richiamo tra quattro mesi.' },
      { text: 'Richiamo tra sei mesi.' },
    ],
    expect: [
      { keep: ['5 mm', 'anzi 4'], sections: ['osservazioni', 'indici', 'da_classificare'], flags: ['correzione', 'dente:36'] },
      { keep: ['non sanguinamento al sondaggio'], sections: ['osservazioni', 'indici', 'da_classificare'], flags: ['negazione', 'contraddizione'] },
    ],
  },
  {
    id: 'E4',
    title: 'numeri e denti: cifre spezzate, decimali detti, dente in cifre separate, prefissi numerici, BOP',
    segments: [
      { text: 'Indice di placca 1 8 per cento.' },
      { text: 'Tasca di quattro virgola cinque millimetri sul quarantasei.' },
      { text: 'Dente 4 7 tasca di 6.' },
      { text: 'Placca 1. Placca 18.' },
      { text: 'Indice di sanguinamento 22 per cento.' },
    ],
    expect: [
      { keep: ['1 8 per cento'], sections: ['indici', 'da_classificare'], flags: ['numero'] },
      { keep: ['quattro virgola cinque millimetri'], sections: ['osservazioni', 'indici'], flags: ['numero:4,5'] },
      { keep: ['dente 4 7'], sections: ['osservazioni', 'indici', 'da_classificare'] },
      { keep: ['sanguinamento 22 per cento'], sections: ['indici'], flags: ['numero:22'], field: { field: 'bleedingIndex', value: 22 } },
    ],
  },
  {
    id: 'E5',
    title: 'riferito dal paziente, rifiuto, istruzioni domiciliari, incertezza da monitorare, prossimo appuntamento, personale',
    segments: [
      { text: 'La paziente riferisce dolore quando mangia cose fredde.' },
      { text: 'Il paziente rifiuta il fluoro.' },
      { text: 'Usare il filo interdentale una volta al giorno.' },
      { text: 'Forse tasca sul 47 da ricontrollare.' },
      { text: 'Chiedere a Laura del corso ECM.', visibility: 'personale' },
    ],
    expect: [
      { keep: ['riferisce dolore'], sections: ['riferito'] },
      { keep: ['rifiuta il fluoro'], sections: ['riferito', 'osservazioni'], notIn: ['prestazioni'] },
      { keep: ['filo interdentale'], sections: ['domiciliari'] },
      { keep: ['forse tasca sul 47'], sections: ['monitorare', 'osservazioni'], flags: ['incertezza', 'dente:47'] },
      { keep: ['corso ecm'], sections: ['personali'] },
    ],
  },
]

// E1b (giro 2): i cinque esempi di Mario (testi confermati dal coordinatore) dettati come UN solo appunto.
EXAMPLES.push({
  id: 'E1b',
    title: 'i cinque esempi di Mario dettati come UN solo appunto (stesse attese di E1)',
    segments: [
      {
        text: 'Sensibilità al freddo settore inferiore. Controllare il 36 alla prossima seduta. Non utilizza lo scovolino. Indice di placca diciotto per cento. Richiamo tra quattro mesi.',
      },
    ],
    expect: [],
})
EXAMPLES[5].expect = EXAMPLES[0].expect

/** Termini diagnostici che il motore non deve mai introdurre se non sono negli appunti. */
export const DIAGNOSES = [
  'gengivite',
  'parodontite',
  'perimplantite',
  'carie',
  'ascesso',
  'pulpite',
  'mucosite',
  'recessione',
  'malocclusione',
  'bruxismo',
  'diabete',
  'infezione',
  'infiammazione',
  'lesione',
  'diagnosi',
]

// ---------------------------------------------------------------------------------------------
// Controlli di testo
// ---------------------------------------------------------------------------------------------

export const fold = (s: string) => s.toLowerCase().normalize('NFC').replace(/’/g, "'")

/** Tutti i numeri scritti in cifre (con decimali a virgola o punto). */
export function digitsIn(s: string): string[] {
  return s.match(/\d+(?:[.,]\d+)?/g) ?? []
}

/** Denti FDI validi in dentatura permanente (11-18, 21-28, 31-38, 41-48) e decidua (51-55 … 81-85). */
export function validFdi(code: string): boolean {
  if (!/^\d\d$/.test(code)) return false
  const q = Number(code[0])
  const t = Number(code[1])
  if (q >= 1 && q <= 4) return t >= 1 && t <= 8
  if (q >= 5 && q <= 8) return t >= 1 && t <= 5
  return false
}

/** Testo serializzato di qualunque cosa, per cercare marcatori ovunque (anche dentro oggetti annidati). */
export function dump(x: unknown): string {
  if (typeof x === 'string') return x
  try {
    return JSON.stringify(x, (_k, v) => (v instanceof Uint8Array ? `[bytes ${v.length}]` : v instanceof Map ? [...v.entries()] : v)) ?? ''
  } catch {
    return String(x)
  }
}

/** Testo di un PDF generato da PdfDoc (testo non compresso, stringhe PDF con escape ottali). */
export function pdfText(bytes: Uint8Array): string {
  const raw = new TextDecoder('latin1').decode(bytes)
  return raw.replace(/\\([0-7]{3})/g, (_m, o: string) => String.fromCharCode(parseInt(o, 8))).replace(/\\([()\\])/g, '$1')
}

// ---------------------------------------------------------------------------------------------
// Guasti simulati sulle tabelle Dexie (quota piena, transazione interrotta)
// ---------------------------------------------------------------------------------------------

const WRITE_METHODS = ['put', 'bulkPut', 'add', 'bulkAdd', 'update', 'bulkUpdate', 'upsert', 'bulkDelete', 'delete'] as const

export interface Fault {
  /** Quante scritture sono fallite finora. */
  readonly hits: number
  /** Toglie il guasto. */
  heal(): void
}

/**
 * Fa fallire le scritture (put/bulkPut/add/… e delete se `includeDelete`) sulle tabelle indicate, con l'errore dato,
 * finché non si chiama heal(). Agisce sul prototipo di Table filtrando per nome: copre db.table(x), db[x] e le
 * tabelle usate dentro una transazione.
 */
export function failWrites(store: AgendaStore, tables: readonly string[], error: () => Error, opts: { includeDelete?: boolean; times?: number } = {}): Fault {
  const anyTable = store.db.tables[0] as unknown as Record<string, unknown>
  const proto = Object.getPrototypeOf(anyTable) as Record<string, (...a: unknown[]) => unknown>
  let hits = 0
  let active = true
  const spies = WRITE_METHODS.filter((k) => typeof proto[k] === 'function' && (opts.includeDelete || !/delete/i.test(k))).map((k) => {
    const orig = proto[k]
    return vi.spyOn(proto, k).mockImplementation(function (this: { name?: string }, ...args: unknown[]) {
      if (active && this?.name && tables.includes(this.name) && (opts.times === undefined || hits < opts.times)) {
        hits++
        return Promise.reject(error())
      }
      return orig.apply(this, args)
    })
  })
  return {
    get hits() {
      return hits
    },
    heal() {
      active = false
      for (const s of spies) s.mockRestore()
    },
  }
}

/** Registra tutto ciò che passa dalla console durante `fn` (senza stamparlo). */
export async function captureConsole<T>(fn: () => Promise<T>): Promise<{ value: T; logs: string }> {
  const out: string[] = []
  const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((k) =>
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void out.push(a.map(dump).join(' '))),
  )
  try {
    const value = await fn()
    return { value, logs: out.join('\n') }
  } finally {
    for (const s of spies) s.mockRestore()
  }
}
