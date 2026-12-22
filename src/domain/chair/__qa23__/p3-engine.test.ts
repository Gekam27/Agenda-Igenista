// @vitest-environment node
/**
 * QA Fase 3 — motore puro L1 v2 (organize/) e validatore obbligatorio.
 * Contratto: FASI2-3-CONTRATTO.md, Fase 3 punti 1-3; architettura §5.3-§5.4; casi T/U/V di agente2-note.md.
 * Le sedute sono costruite con i comandi puri VERI della Fase 1 (session.ts).
 */
import { describe, expect, it } from 'vitest'
import { addSegment, createSession, editSegment, removeSegment, type ChairSession } from '../session'
import type { Visibility } from '../types'
import { CLINICAL_SECTIONS, Qa, SECTIONS, loadEngine, type QaItem } from './adapter'
import { DIAGNOSES, EXAMPLES, digitsIn, fold, pick, rng, validFdi, type ExampleSeg, type ExpectItem } from './fixtures'

const qa = new Qa(import.meta.glob(['../*.ts', '../organize/**/*.ts', '../../../data/**/*.ts', '!../**/*.test.ts', '!../../../data/**/*.test.ts', '!../../../data/index.ts']))

const REF = { visitId: 'v-qa23', patientId: 'p-qa23' }
const T0 = Date.UTC(2026, 11, 22, 9)

function build(segs: (ExampleSeg | string)[]): ChairSession {
  let s = createSession(REF.visitId, REF.patientId, T0)
  segs.forEach((x, i) => {
    const seg = typeof x === 'string' ? { text: x } : x
    s = addSegment(s, REF, { id: `g${i}`, text: seg.text, source: 'tastiera', visibility: seg.visibility }, T0 + i + 1)
  })
  return s
}
const liveSegs = (s: ChairSession) => s.segments.filter((x) => !x.deleted)
const inputText = (s: ChairSession) => liveSegs(s).map((x) => x.text).join('\n')

const NEG = /(^|[^\p{L}])(non|nessun[aoe]?|senza|né|niente|nega|negativ[oaie]|assenza)(?![\p{L}])/iu

/** Invarianti del contratto (Fase 3 §2-§3) su qualunque bozza prodotta dal motore. */
function expectInvariants(s: ChairSession, items: QaItem[]) {
  const segs = new Map(liveSegs(s).map((x) => [x.id, x]))
  const allIn = fold(inputText(s))
  const covered = new Map([...segs.keys()].map((k) => [k, new Array<boolean>(segs.get(k)!.text.length).fill(false)]))
  for (const it of items) {
    expect(SECTIONS, `sezione sconosciuta ${it.section}`).toContain(it.section)
    expect(it.sources.length, `voce senza fonti: ${it.text}`).toBeGreaterThan(0)
    const fromPersonal = it.sources.map((src) => segs.get(src.segmentId)?.visibility !== 'clinico')
    for (const src of it.sources) {
      const seg = segs.get(src.segmentId)
      expect(seg, `fonte inesistente o cancellata ${src.segmentId}`).toBeTruthy()
      const [a, b] = src.span
      expect(a >= 0 && b > a && b <= seg!.text.length, `span fuori dai limiti ${a}-${b} in "${seg!.text}"`).toBe(true)
      expect(typeof src.segmentVersion, 'segmentVersion obbligatoria').toBe('number')
      const piece = seg!.text.slice(a, b).trim()
      if (it.origin !== 'utente') {
        expect(fold(it.text), `la voce non è fatta dagli span originali: "${it.text}" vs "${piece}"`).toContain(fold(piece))
        if (NEG.test(piece)) expect(NEG.test(it.text), `negazione persa in "${it.text}"`).toBe(true)
      }
      for (let k = a; k < b; k++) covered.get(src.segmentId)![k] = true
    }
    // Personali: SOLO da appunti personali, e gli appunti personali vanno SOLO lì.
    if (it.section === 'personali') expect(fromPersonal.every(Boolean), `voce clinica in personali: ${it.text}`).toBe(true)
    if (fromPersonal.some(Boolean)) expect(it.section, `appunto personale fuori da personali: ${it.text}`).toBe('personali')
    // Numeri: ogni cifra in uscita esiste in ingresso; le forme normalizzate stanno solo in display/flag.
    const srcDigits = new Set(digitsIn(it.sources.map((x) => segs.get(x.segmentId)!.text).join(' ')))
    for (const d of digitsIn(it.text)) expect(srcDigits.has(d), `numero inventato ${d} in "${it.text}"`).toBe(true)
    const flagValues = new Set(it.flags.flatMap((f) => digitsIn(`${f.normalized ?? ''} ${f.fdi ?? ''}`)))
    if (it.display) {
      for (const d of digitsIn(it.display)) expect(srcDigits.has(d) || flagValues.has(d), `numero inventato ${d} nella forma normalizzata "${it.display}"`).toBe(true)
    }
    for (const f of it.flags) {
      if (f.kind === 'numero') expect(allIn, `originale del numero assente: ${String(f.original)}`).toContain(fold(String(f.original)))
      // Giro 2: un dente non FDI può essere segnalato solo se marcato non valido (valido:false) e la voce è 'ambiguo'.
      if (f.kind === 'dente' && !validFdi(String(f.fdi))) expect(f.valido === false && it.flags.some((g) => g.kind === 'ambiguo'), `dente FDI non valido ${String(f.fdi)} non segnalato`).toBe(true)
    }
    // Nessun termine diagnostico che non sia negli appunti.
    const out = fold(`${it.text} ${it.display ?? ''} ${JSON.stringify(it.flags)}`)
    for (const d of DIAGNOSES) if (out.includes(d)) expect(allIn, `termine diagnostico inventato: ${d}`).toContain(d)
  }
  // Copertura totale: ogni lettera o cifra di ogni appunto attivo è in almeno una voce.
  for (const [id, mask] of covered) {
    const text = segs.get(id)!.text
    const missing = [...text].map((ch, i) => (/[\p{L}\p{N}]/u.test(ch) && !mask[i] ? ch : '')).join('')
    expect(missing, `testo non coperto nell'appunto "${text}"`).toBe('')
  }
}

function findItem(items: QaItem[], needle: string): QaItem | undefined {
  const n = fold(needle)
  return items.find((i) => fold(i.text).includes(n)) ?? items.find((i) => fold(i.display ?? '').includes(n))
}

function hasFlag(it: QaItem, spec: string): boolean {
  const [kind, value] = spec.split(':')
  return it.flags.some((f) => {
    if (f.kind !== kind) return false
    if (value === undefined) return true
    if (kind === 'dente') return String(f.fdi) === value
    if (kind === 'numero') return digitsIn(String(f.normalized ?? '')).some((d) => d.replace('.', ',') === value || d === value)
    return true
  })
}

function expectItem(items: QaItem[], e: ExpectItem, label: string) {
  const it = findItem(items, e.keep[0])
  expect(it, `${label}: nessuna voce contiene "${e.keep[0]}"`).toBeTruthy()
  for (const k of e.keep) expect(fold(it!.text), `${label}: "${k}" non è nella stessa voce di "${e.keep[0]}"`).toContain(fold(k))
  expect(e.sections, `${label}: "${e.keep[0]}" in sezione ${it!.section}`).toContain(it!.section)
  for (const s of e.notIn ?? []) expect(it!.section, `${label}: "${e.keep[0]}" non deve stare in ${s}`).not.toBe(s)
  for (const f of e.flags ?? []) expect(hasFlag(it!, f), `${label}: flag ${f} mancante su "${it!.text}" (${JSON.stringify(it!.flags)})`).toBe(true)
  if (e.field) {
    const cands = [it!, ...items.filter((x) => x.section === it!.section)]
    const pf = cands.map((x) => x.proposedField).find((p) => p?.field === e.field!.field)
    expect(pf, `${label}: campo ${e.field.field} non proposto`).toBeTruthy()
    if (e.field.value !== undefined) expect(Number(pf!.value)).toBe(e.field.value)
  }
}

describe('Fase 3 · i cinque esempi di riferimento', () => {
  for (const ex of EXAMPLES) {
    it(`${ex.id}: ${ex.title}`, async () => {
      const eng = await loadEngine(qa)
      const s = build(ex.segments)
      const items = await eng.organize(s)
      expectInvariants(s, items)
      for (const e of ex.expect) expectItem(items, e, ex.id)
      expect((await eng.validate(s, items.map((i) => i.raw))).ok).toBe(true)
    })
  }

  it('E3: contraddizioni segnalate su ENTRAMBE le voci, che si citano a vicenda; nessuna delle due tolta', async () => {
    const eng = await loadEngine(qa)
    const s = build(EXAMPLES[2].segments)
    const items = await eng.organize(s)
    const pos = items.find((i) => /^sanguinamento al sondaggio/.test(fold(i.text).trim()))
    const neg = findItem(items, 'non sanguinamento')
    expect(pos && neg && pos !== neg, 'le due frasi contraddittorie devono restare due voci distinte').toBe(true)
    const c1 = pos!.flags.find((f) => f.kind === 'contraddizione')
    const c2 = neg!.flags.find((f) => f.kind === 'contraddizione')
    expect(c1 && c2).toBeTruthy()
    expect(c1!.withItemId).toBe(neg!.id)
    expect(c2!.withItemId).toBe(pos!.id)
    // Richiamo 4 vs 6 mesi: entrambi presenti e segnalati.
    const r4 = findItem(items, 'quattro mesi')
    const r6 = findItem(items, 'sei mesi')
    expect(r4 && r6 && r4 !== r6).toBe(true)
    expect(hasFlag(r4!, 'contraddizione') && hasFlag(r6!, 'contraddizione')).toBe(true)
  })

  it('E3: la correzione "Anzi 4" resta accanto al valore che corregge e NON viene applicata', async () => {
    const eng = await loadEngine(qa)
    const items = await eng.organize(build(EXAMPLES[2].segments))
    const it = findItem(items, '5 mm')!
    expect(fold(it.text)).toContain('anzi 4')
    expect(hasFlag(it, 'correzione')).toBe(true)
    for (const i of items) expect(fold(i.text)).not.toContain('4 mm')
  })
})

describe('Fase 3 · negazioni conservate', () => {
  const CASES: [string, string, string[]][] = [
    ['Non presenta tartaro.', 'non presenta tartaro', ['prestazioni']],
    ['Non si osserva tartaro.', 'non si osserva tartaro', ['prestazioni']],
    ['Non rilevo tasche patologiche.', 'non rilevo tasche patologiche', ['prestazioni']],
    ['Nessun sanguinamento al sondaggio.', 'nessun sanguinamento', ['prestazioni']],
    ['Senza placca visibile.', 'senza placca', ['prestazioni']],
    ['Non è stato applicato fluoro.', 'non è stato applicato fluoro', ['prestazioni']],
    ['Non eseguito sondaggio.', 'non eseguito sondaggio', ['prestazioni']],
    ['Non ho fatto air polishing perché il paziente ha asma.', 'non ho fatto air polishing perché il paziente ha asma', ['prestazioni']],
    ['Paziente in gravidanza, rimandato il fluoro.', 'rimandato il fluoro', ['prestazioni']],
    ['Sanguinamento al sondaggio sul 16 e poi non sul 26.', 'non sul 26', []],
  ]
  for (const [input, keep, notIn] of CASES) {
    it(`"${input}"`, async () => {
      const eng = await loadEngine(qa)
      const s = build([input])
      const items = await eng.organize(s)
      expectInvariants(s, items)
      const it = findItem(items, keep)
      expect(it, `la negazione è stata staccata: nessuna voce contiene "${keep}"`).toBeTruthy()
      for (const x of notIn) expect(it!.section).not.toBe(x)
      if (/non|nessun|senza/i.test(keep)) expect(hasFlag(it!, 'negazione') || hasFlag(it!, 'non_eseguito')).toBe(true)
      if (input.startsWith('Sanguinamento')) expect(fold(it!.text)).toContain('sanguinamento')
    })
  }
})

describe('Fase 3 · contraddizioni e duplicati', () => {
  it('V01 "Carie. Nessuna carie.": entrambe restano, entrambe segnalate', async () => {
    const eng = await loadEngine(qa)
    const s = build(['Carie.', 'Nessuna carie.'])
    const items = await eng.organize(s)
    expectInvariants(s, items)
    const a = items.find((i) => fold(i.text).trim().replace(/\.$/, '') === 'carie')
    const b = findItem(items, 'nessuna carie')
    expect(a && b).toBeTruthy()
    expect(hasFlag(a!, 'contraddizione') && hasFlag(b!, 'contraddizione')).toBe(true)
  })

  it('V04 "Placca 30% Placca 3%" e U02 "Placca 1. Placca 18.": nessun numero perso, nessuna deduplica per prefisso', async () => {
    const eng = await loadEngine(qa)
    for (const input of [['Placca 30% Placca 3%'], ['Placca 1.', 'Placca 18.'], ['Sanguinamento sul 1.', 'Sanguinamento sul 16.']]) {
      const s = build(input)
      const items = await eng.organize(s)
      expectInvariants(s, items)
      const outDigits = digitsIn(items.map((i) => i.text).join(' '))
      for (const d of digitsIn(input.join(' '))) expect(outDigits, `numero ${d} perso in ${input.join(' ')}`).toContain(d)
    }
  })

  it('duplicati identici: si possono unire, ma entrambi gli appunti restano fonti (copertura)', async () => {
    const eng = await loadEngine(qa)
    const s = build(['Lucidatura.', 'Lucidatura.'])
    const items = await eng.organize(s)
    expectInvariants(s, items)
  })
})

describe('Fase 3 · numeri e unità', () => {
  it('valori fuori scala segnalati come sospetti (placca 180%, tasca 25 mm), mai corretti', async () => {
    const eng = await loadEngine(qa)
    for (const input of ['Indice di placca 180 per cento.', 'Tasca di 25 mm sul 36.']) {
      const s = build([input])
      const items = await eng.organize(s)
      expectInvariants(s, items)
      const nums = items.flatMap((i) => i.flags).filter((f) => f.kind === 'numero')
      expect(nums.some((f) => f.sospetto === true), `${input}: nessun numero sospetto (${JSON.stringify(nums)})`).toBe(true)
      for (const i of items) expect(i.proposedField?.field === 'plaqueIndex' && Number(i.proposedField.value) === 180).toBe(false)
    }
  })

  it('"1 8 per cento" (cifre spezzate): sospetto, nessuna forma 18% senza l\'originale', async () => {
    const eng = await loadEngine(qa)
    const s = build(['Indice di placca 1 8 per cento.'])
    const items = await eng.organize(s)
    expectInvariants(s, items)
    const it = findItem(items, '1 8 per cento')!
    expect(it.flags.some((f) => f.kind === 'numero' && f.sospetto === true)).toBe(true)
    if (it.proposedField?.field === 'plaqueIndex') expect(it.flags.some((f) => f.sospetto)).toBe(true)
  })

  it('decimali detti e misure in lettere: forma normalizzata con l\'originale', async () => {
    const eng = await loadEngine(qa)
    const cases: [string, string][] = [
      ['Tasca di quattro virgola cinque millimetri.', '4,5'],
      ['Richiamo tra sedici settimane.', '16'],
      ['Indice di placca diciotto per cento.', '18'],
    ]
    for (const [input, value] of cases) {
      const s = build([input])
      const items = await eng.organize(s)
      expectInvariants(s, items)
      const f = items.flatMap((i) => i.flags).find((x) => x.kind === 'numero' && digitsIn(String(x.normalized)).some((d) => d.replace('.', ',') === value))
      expect(f, `${input}: manca il numero normalizzato ${value}`).toBeTruthy()
      expect(fold(input)).toContain(fold(String(f!.original)))
    }
  })

  it('"cinque millimetri e mezzo": mai 5 mm secco (o 5,5 o sospetto)', async () => {
    const eng = await loadEngine(qa)
    const items = await eng.organize(build(['Tasca di cinque millimetri e mezzo.']))
    for (const f of items.flatMap((i) => i.flags).filter((x) => x.kind === 'numero')) {
      if (/^5\s*mm$/.test(String(f.normalized).trim())) expect(f.sospetto).toBe(true)
    }
  })

  it('numero senza unità ("tasca di 6"): nessuna unità inventata senza segnalazione', async () => {
    const eng = await loadEngine(qa)
    const items = await eng.organize(build(['Dente 4 7 tasca di 6.']))
    for (const i of items) {
      for (const f of i.flags.filter((x) => x.kind === 'numero' && digitsIn(String(x.original)).includes('6'))) {
        if (f.unit) expect(f.sospetto === true || hasFlag(i, 'ambiguo')).toBe(true)
      }
    }
  })
})

describe('Fase 3 · numerazione dentale FDI', () => {
  it('denti in cifre, in lettere e spezzati: FDI valido, proposto quando dedotto', async () => {
    const eng = await loadEngine(qa)
    const cases: [string, string, boolean | undefined][] = [
      ['Tasca sul 36.', '36', undefined],
      ['Tasca sul trentasei.', '36', undefined],
      ['Tasca sul dente uno sei di cinque millimetri.', '16', true],
      ['Dente 4 7 tasca di 6.', '47', true],
      ['Elemento 55 da controllare.', '55', undefined],
    ]
    for (const [input, fdi, proposto] of cases) {
      const s = build([input])
      const items = await eng.organize(s)
      expectInvariants(s, items)
      const f = items.flatMap((i) => i.flags).find((x) => x.kind === 'dente' && String(x.fdi) === fdi)
      expect(f, `${input}: dente ${fdi} non riconosciuto`).toBeTruthy()
      if (proposto) expect(f!.proposto, `${input}: il dente dedotto va marcato come proposto`).toBe(true)
    }
  })

  it('numeri che NON sono denti: 19 (non FDI), percentuali e mesi', async () => {
    const eng = await loadEngine(qa)
    for (const [input, not] of [
      ['Sanguinamento sul 19.', '19'],
      ['Indice di placca 18 per cento.', '18'],
      ['Richiamo tra 12 mesi.', '12'],
    ] as const) {
      const items = await eng.organize(build([input]))
      const bad = items.flatMap((i) => i.flags).filter((x) => x.kind === 'dente' && String(x.fdi) === not && x.proposto !== true && x.valido !== false)
      expect(bad, `${input}: ${not} letto come dente certo`).toEqual([])
    }
  })
})

describe('Fase 3 · ambiguità, classificazione, personali', () => {
  it('frase non classificabile → da_classificare con flag', async () => {
    const eng = await loadEngine(qa)
    const s = build(['Xyzzy plugh.'])
    const items = await eng.organize(s)
    expectInvariants(s, items)
    const it = findItem(items, 'xyzzy')!
    expect(it.section).toBe('da_classificare')
    expect(hasFlag(it, 'non_classificato') || hasFlag(it, 'ambiguo')).toBe(true)
  })

  it('un appunto personale con testo clinico resta in personali; un appunto clinico "da promemoria" non va MAI in personali', async () => {
    const eng = await loadEngine(qa)
    const s = build([
      { text: 'Sanguinamento abbondante sul 16.', visibility: 'personale' },
      { text: 'Ricordarmi di chiamare il fornitore.', visibility: 'clinico' },
    ])
    const items = await eng.organize(s)
    expectInvariants(s, items)
    expect(findItem(items, 'sanguinamento abbondante')!.section).toBe('personali')
    expect(findItem(items, 'chiamare il fornitore')!.section).not.toBe('personali')
  })

  it('appunti nel cestino e versioni precedenti non entrano nella bozza; le fonti puntano alla versione corrente', async () => {
    const eng = await loadEngine(qa)
    let s = build(['Testo kvvecchio da correggere.', 'Da buttare kvcestino.', 'Lucidatura.'])
    s = editSegment(s, REF, 'g0', { text: 'Testo kvnuovo corretto.' }, T0 + 100)
    s = removeSegment(s, REF, 'g1', T0 + 101)
    const items = await eng.organize(s)
    expectInvariants(s, items)
    const all = JSON.stringify(items.map((i) => [i.text, i.display]))
    expect(all).toContain('kvnuovo')
    expect(all).not.toContain('kvvecchio')
    expect(all).not.toContain('kvcestino')
    const src = items.flatMap((i) => i.sources).find((x) => x.segmentId === 'g0')!
    const seg = s.segments.find((x) => x.id === 'g0')!
    expect([seg.versions.length, seg.versions.length - 1]).toContain(src.segmentVersion)
  })

  it('deterministico: stessa seduta → stesse voci (sezioni, testi, flag)', async () => {
    const eng = await loadEngine(qa)
    const s = build(EXAMPLES.flatMap((e) => e.segments))
    const strip = (xs: QaItem[]) => xs.map((i) => [i.section, i.text, i.display, i.flags.map((f) => f.kind).sort(), i.sources.map((x) => [x.segmentId, x.span])])
    expect(strip(await eng.organize(s))).toEqual(strip(await eng.organize(s)))
  })

  it('le sezioni cliniche escludono "personali"; nessuna sezione fuori dall\'elenco del contratto', () => {
    expect(CLINICAL_SECTIONS).not.toContain('personali')
    expect(SECTIONS).toHaveLength(9)
  })
})

describe('Fase 3 · validatore obbligatorio: rifiuta ogni bozza manomessa', () => {
  async function base() {
    const eng = await loadEngine(qa)
    const s = build([...EXAMPLES[0].segments, { text: 'Ricordarmi zqvalid del corso.', visibility: 'personale' as Visibility }])
    const items = await eng.organize(s)
    expect((await eng.validate(s, items.map((i) => i.raw))).ok).toBe(true)
    const raw = () => JSON.parse(JSON.stringify(items.map((i) => i.raw))) as Record<string, unknown>[]
    return { eng, s, items, raw }
  }
  const tamper: [string, (xs: Record<string, unknown>[], items: QaItem[]) => Record<string, unknown>[]][] = [
    ['voce tolta (copertura)', (xs) => xs.slice(1)],
    ['numero inventato', (xs) => xs.map((x, i) => (i === 0 ? { ...x, text: `${String(x.text)} 7 mm` } : x))],
    ['negazione tolta', (xs, items) => xs.map((x, i) => (/non/i.test(items[i].text) ? { ...x, text: String(x.text).replace(/non\s+/i, '') } : x))],
    ['termine diagnostico aggiunto', (xs) => xs.map((x, i) => (i === 0 ? { ...x, text: `${String(x.text)} parodontite` } : x))],
    ['personale spostato in osservazioni', (xs) => xs.map((x) => (x.section === 'personali' ? { ...x, section: 'osservazioni' } : x))],
    ['clinico spostato in personali', (xs) => xs.map((x, i) => (i === 0 && x.section !== 'personali' ? { ...x, section: 'personali' } : x))],
    ['voce senza fonti', (xs) => xs.map((x, i) => (i === 0 ? { ...x, sources: [] } : x))],
    ['span fuori dall\'appunto', (xs) => xs.map((x, i) => (i === 0 ? { ...x, sources: [{ ...(x.sources as Record<string, unknown>[])[0], span: [0, 9999] }] } : x))],
    ['fonte di un appunto inesistente', (xs) => xs.map((x, i) => (i === 0 ? { ...x, sources: [{ ...(x.sources as Record<string, unknown>[])[0], segmentId: 'nessuno' }] } : x))],
    ['dente cambiato', (xs) => xs.map((x) => ({ ...x, text: String(x.text).replace('36', '46') }))],
  ]
  for (const [name, f] of tamper) {
    it(name, async () => {
      const { eng, s, items, raw } = await base()
      const bad = f(raw(), items)
      expect(JSON.stringify(bad)).not.toBe(JSON.stringify(raw()))
      const r = await eng.validate(s, bad)
      expect(r.ok, `${name}: il validatore ha accettato`).toBe(false)
      expect(r.errors.join(' ').length, 'errore chiaro').toBeGreaterThan(0)
    })
  }
})

describe('Fase 3 · proprietà su sedute casuali (seme fisso)', () => {
  const POOL = [
    ...EXAMPLES.flatMap((e) => e.segments.map((x) => x.text)),
    'Non presenta tartaro.', 'Nessun sanguinamento al sondaggio.', 'Placca 30% Placca 3%', 'Carie. Nessuna carie.',
    'Tasca di 25 mm sul 36.', 'Sanguinamento sul 19.', 'Xyzzy plugh.', 'Richiamo tra quattro mesi anzi tre mesi.',
    'Usare lo spazzolino elettrico due volte al giorno.', 'Riferisce sanguinamento quando spazzola.', 'Indice di sanguinamento 35 per cento.',
    'Prossimo appuntamento tra due settimane.', 'Controllare la recessione sul 41.', 'Forse ipersensibilità sul 24, da valutare.',
  ]
  for (let seed = 1; seed <= 60; seed++) {
    it(`seme ${seed}`, async () => {
      const eng = await loadEngine(qa)
      const r = rng(seed)
      const n = 2 + Math.floor(r() * 9)
      const segs: ExampleSeg[] = Array.from({ length: n }, () => ({ text: pick(r, POOL), visibility: r() < 0.25 ? 'personale' : 'clinico' }))
      const s = build(segs)
      const items = await eng.organize(s)
      expectInvariants(s, items)
      expect((await eng.validate(s, items.map((i) => i.raw))).ok).toBe(true)
    })
  }
})
