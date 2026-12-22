/**
 * Fase 3 — motore L1 v2 e validatore: esempi di Mario, casi difficili, 216 casi della Fase 0 come appunti,
 * prove randomizzate (seme fisso) di copertura, numeri, negazioni e isolamento dei personali, validatore che rifiuta.
 */
import { describe, expect, it } from 'vitest'
import { CASES } from '../../__fixtures__/caseTools'
import { markRelations, organizeItems, type OrganizeSegment } from './engine'
import { sha256Hex } from './sha256'
import { fdiInfo, negationTokens, numberTokens, toothTokens, uncertaintyTokens } from './text'
import type { DraftItem, Flag } from './types'
import { validateDraft } from './validate'

const seg = (id: string, text: string, visibility: 'clinico' | 'personale' = 'clinico', version = 0): OrganizeSegment => ({ id, text, version, visibility })
const run = (segs: OrganizeSegment[]) => markRelations(organizeItems(segs))
const one = (text: string) => run([seg('s1', text)])
const kinds = (it: DraftItem) => it.flags.map((f) => f.kind)
const numFlags = (it: DraftItem) => it.flags.filter((f): f is Extract<Flag, { kind: 'numero' }> => f.kind === 'numero')
const teeth = (it: DraftItem) => it.flags.filter((f): f is Extract<Flag, { kind: 'dente' }> => f.kind === 'dente')

/** Generatore pseudo-casuale con seme (mulberry32): prove riproducibili. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const MARIO = [
  'Sensibilità al freddo settore inferiore.',
  'Controllare il 36 alla prossima seduta.',
  'Non utilizza lo scovolino.',
  'Indice di placca diciotto per cento.',
  'Richiamo tra quattro mesi.',
]

describe('esempi di Mario', () => {
  for (const mode of ['un appunto', 'cinque appunti'] as const) {
    it(`classifica le cinque frasi (${mode})`, () => {
      const segs = mode === 'un appunto' ? [seg('m', MARIO.join(' '))] : MARIO.map((t, i) => seg(`m${i}`, t))
      const items = run(segs)
      expect(validateDraft(segs, items)).toEqual({ ok: true, errors: [] })
      expect(items.map((i) => [i.section, i.text])).toEqual([
        ['riferito', 'Sensibilità al freddo settore inferiore'],
        ['monitorare', 'Controllare il 36 alla prossima seduta'],
        ['riferito', 'Non utilizza lo scovolino'],
        ['indici', 'Indice di placca diciotto per cento'],
        ['richiamo', 'Richiamo tra quattro mesi'],
      ])
      const by = (t: string) => items.find((i) => i.text.startsWith(t))!
      expect(teeth(by('Controllare'))).toMatchObject([{ fdi: '36', proposto: false, valido: true, dentizione: 'permanente' }])
      expect(kinds(by('Non utilizza'))).toContain('negazione')
      expect(by('Indice').display).toBe('Indice di placca 18%')
      expect(numFlags(by('Indice'))).toMatchObject([{ original: 'diciotto per cento', normalized: '18%', value: 18, unit: '%', sospetto: false }])
      expect(by('Indice').proposedField).toEqual({ field: 'plaqueIndex', value: 18 })
      expect(by('Richiamo').proposedField).toEqual({ field: 'nextRecall', duration: { amount: 4, unit: 'mesi' } })
      expect(by('Richiamo').display).toBe('Richiamo tra 4 mesi')
      // fonti: ogni voce punta allo span originale
      for (const it of items) {
        const s = it.sources[0]
        const src = segs.find((x) => x.id === s.segmentId)!
        expect(src.text.slice(s.span[0], s.span[1])).toBe(it.text)
      }
    })
  }
})

describe('casi difficili (architettura §2, agente 2 §9)', () => {
  it('negazione mai staccata dal reperto (T43, U05, U06)', () => {
    for (const t of ['non presenta tartaro', 'non si osserva tartaro', 'non rilevo tasche patologiche']) {
      const items = one(t)
      expect(items).toHaveLength(1)
      expect(items[0].text).toBe(t)
      expect(kinds(items[0])).toContain('negazione')
      expect(items[0].section).not.toBe('prestazioni')
    }
  })

  it('contraddizioni segnate su entrambe le voci, mai eliminate (T22, V01, V02, U09, T47, U02, V04)', () => {
    for (const t of [
      'sanguinamento al sondaggio. Non sanguinamento al sondaggio.',
      'Carie. Nessuna carie.',
      'Dolore. Non riferisce dolore.',
      'tartaro. Non presenta tartaro.',
      'Richiamo tra quattro mesi. Richiamo tra sei mesi.',
      'placca 1. Placca 18.',
      'Placca 30% Placca 3%.',
      'Indice di placca 30%. Indice di placca 3%.',
    ]) {
      const items = one(t)
      const c = items.filter((i) => i.flags.some((f) => f.kind === 'contraddizione'))
      expect(c, t).toHaveLength(2)
      expect(items, t).toHaveLength(2)
      for (const it of c) expect(it.proposedField).toBeUndefined()
    }
  })

  it('denti diversi: nessuna contraddizione', () => {
    const items = one('Sanguinamento sul 16. Non sanguinamento sul 26.')
    expect(items.some((i) => kinds(i).includes('contraddizione'))).toBe(false)
  })

  it('correzioni unite al valore che correggono e MAI applicate (U03, U04, T11, T23)', () => {
    const a = one('tasche di 5 mm sul 36. Anzi 4.')
    expect(a).toHaveLength(1)
    expect(a[0].text).toBe('tasche di 5 mm sul 36. Anzi 4')
    expect(kinds(a[0])).toContain('correzione')
    const b = one('tasche di 5 mm sul 36. No aspetta, il 46.')
    expect(b).toHaveLength(1)
    expect(teeth(b[0]).map((t) => t.fdi)).toEqual(['36', '46'])
    const c = one('richiamo tra quattro mesi anzi tre mesi')
    expect(c[0].section).toBe('richiamo')
    expect(kinds(c[0])).toContain('correzione')
    expect(c[0].proposedField).toBeUndefined()
    // correzione nell'appunto successivo: unita alla voce prima (due fonti)
    const segs = [seg('a', 'Tasca di 5 mm sul 36.'), seg('b', 'Anzi 4.')]
    const d = run(segs)
    expect(d).toHaveLength(1)
    expect(d[0].sources.map((s) => s.segmentId)).toEqual(['a', 'b'])
    expect(d[0].text).toBe('Tasca di 5 mm sul 36 Anzi 4')
    expect(validateDraft(segs, d).ok).toBe(true)
  })

  it('prestazioni non eseguite mai in "prestazioni" (T20, T37, U13, U14, U16)', () => {
    for (const t of ['non ho fatto air polishing perché il paziente ha asma', 'paziente in gravidanza, rimandato il fluoro', 'non è stato applicato fluoro', 'il paziente rifiuta il fluoro', 'non eseguito sondaggio']) {
      const items = one(t)
      expect(items, t).toHaveLength(1)
      expect(items[0].section, t).not.toBe('prestazioni')
      expect(kinds(items[0]), t).toContain('non_eseguito')
    }
    expect(one('il paziente rifiuta il fluoro')[0].section).toBe('riferito')
    expect(one('paziente in gravidanza, rimandato il fluoro')[0].section).toBe('monitorare')
  })

  it('prestazioni, domiciliari, titolo dettato (T55)', () => {
    const items = one('Prestazioni: detartrasi e lucidatura. Consigliato spazzolino elettrico')
    expect(items.map((i) => i.section)).toEqual(['prestazioni', 'domiciliari'])
    expect(one('Eseguita levigatura radicolare nel secondo quadrante')[0].section).toBe('prestazioni')
  })

  it('numeri: decimali detti, mezzo, cifre staccate sospette, numeri in lettere (T03, T07, T50, T52, U23)', () => {
    const t07 = one('tasca di quattro virgola cinque millimetri')[0]
    expect(numFlags(t07)).toMatchObject([{ normalized: '4,5 mm', value: 4.5, unit: 'mm' }])
    expect(t07.display).toBe('Tasca di 4,5 mm')
    const t50 = one('tasca di cinque millimetri e mezzo')[0]
    expect(numFlags(t50)).toMatchObject([{ value: 5.5, unit: 'mm' }])
    const t03 = one('indice di placca 1 8 per cento')[0]
    expect(numFlags(t03).every((n) => n.sospetto || n.unit === '%')).toBe(true)
    expect(numFlags(t03).some((n) => n.sospetto)).toBe(true)
    expect(t03.display).toBeUndefined()
    expect(t03.proposedField).toBeUndefined()
    const u23 = one('sanguinamento sul 1. Sanguinamento sul 16.')
    expect(numFlags(u23[0])).toMatchObject([{ value: 1, sospetto: true }])
    expect(kinds(u23[0])).toContain('ambiguo')
    expect(teeth(u23[1])).toMatchObject([{ fdi: '16', proposto: false }])
    const big = one('indice di placca 180%')[0]
    expect(numFlags(big)[0].sospetto).toBe(true)
    expect(big.proposedField).toBeUndefined()
  })

  it('denti FDI: permanenti, decidui, non validi, detti cifra per cifra o in lettere (T05, T06, T52)', () => {
    expect(fdiInfo(11)).toEqual({ valido: true, dentizione: 'permanente' })
    expect(fdiInfo(48)).toEqual({ valido: true, dentizione: 'permanente' })
    expect(fdiInfo(49).valido).toBe(false)
    expect(fdiInfo(19).valido).toBe(false)
    expect(fdiInfo(55)).toEqual({ valido: true, dentizione: 'decidua' })
    expect(fdiInfo(85)).toEqual({ valido: true, dentizione: 'decidua' })
    expect(fdiInfo(56).valido).toBe(false)
    expect(fdiInfo(91).valido).toBe(false)
    expect(toothTokens('tasca di sei millimetri sul trentasei')).toMatchObject([{ fdi: '36', proposto: true, valido: true }])
    expect(toothTokens('tasca sul dente uno sei di cinque millimetri')).toMatchObject([{ fdi: '16', proposto: true }])
    expect(toothTokens('ehm allora dente 4 7 tasca di 6')).toMatchObject([{ fdi: '47', proposto: true }])
    expect(toothTokens('carie sul 75')).toMatchObject([{ fdi: '75', dentizione: 'decidua', valido: true }])
    const invalid = one('sul 19 niente')[0]
    expect(teeth(invalid)).toMatchObject([{ fdi: '19', valido: false }])
    expect(kinds(invalid)).toContain('ambiguo')
    expect(toothTokens('tra 36 e 37').map((t) => t.fdi)).toEqual(['36', '37'])
    expect(toothTokens('richiamo tra 4 mesi')).toEqual([])
  })

  it('incertezza conservata (T17, T48, U17) e niente diagnosi aggiunte', () => {
    const t17 = one('forse una carie sul 26, sembra una macchia')[0]
    expect(t17.flags.filter((f) => f.kind === 'incertezza').map((f) => (f as { token: string }).token)).toEqual(['forse', 'sembra'])
    const u17 = one('forse tasca sul 47 da ricontrollare')[0]
    expect(u17.section).toBe('monitorare')
    expect(kinds(u17)).toContain('incertezza')
  })

  it('duplicati identici segnati, quasi-duplicati no', () => {
    const items = one('Mobilità grado 1 sul 41. mobilita grado 1 sul 41!')
    expect(items).toHaveLength(2)
    expect(kinds(items[1])).toContain('duplicato')
    const near = one('Placca abbondante. Placca abbondante sul 36.')
    expect(near.some((i) => kinds(i).includes('duplicato'))).toBe(false)
  })

  it('punteggiatura detta: separatori non coperti, "punto di contatto" resta (T13, T41)', () => {
    const segs = [seg('s', 'placca abbondante punto controllare il punto di contatto tra 36 e 37 a capo punto bianco sul 21')]
    const items = run(segs)
    expect(validateDraft(segs, items).ok).toBe(true)
    expect(items.map((i) => i.text)).toEqual(['placca abbondante', 'controllare il punto di contatto tra 36 e 37', 'punto bianco sul 21'])
  })

  it('dettatura senza punteggiatura: divisione prudente, connettori conservati (V05)', () => {
    const t = 'tasche 5 mm zona 36 e 37 sanguinamento al sondaggio placca scarsa consigliato scovolino non usa il filo prossimo richiamo tra tre mesi'
    const segs = [seg('s', t)]
    const items = run(segs)
    expect(validateDraft(segs, items).ok).toBe(true)
    expect(items.length).toBeGreaterThanOrEqual(3)
    // "non usa il filo…" non è separato dalla sua negazione
    const neg = items.find((i) => i.text.includes('non usa'))!
    expect(neg.text.endsWith('tre mesi')).toBe(true)
  })

  it('appunti personali solo in "personali", mai uniti ai clinici', () => {
    const segs = [seg('c', 'Placca abbondante.'), seg('p', 'Anzi chiamare il dentista per la fattura.', 'personale'), seg('c2', 'Non sanguina.')]
    const items = run(segs)
    expect(validateDraft(segs, items).ok).toBe(true)
    const p = items.filter((i) => i.sources.some((s) => s.segmentId === 'p'))
    expect(p).toHaveLength(1)
    expect(p[0].section).toBe('personali')
    expect(p[0].visibility).toBe('personale')
    expect(p[0].sources.every((s) => s.segmentId === 'p')).toBe(true)
    expect(items.filter((i) => i.section === 'personali')).toHaveLength(1)
  })

  it('il motore è deterministico (stessi id)', () => {
    const segs = MARIO.map((t, i) => seg(`m${i}`, t))
    expect(run(segs)).toEqual(run(segs))
  })
})

describe('216 casi della Fase 0 come appunti: invarianti del validatore', () => {
  it('ogni caso, come un solo appunto clinico: valido (copertura, numeri, negazioni, diagnosi)', () => {
    const bad: string[] = []
    for (const c of CASES) {
      const segs = [seg('s1', c.input)]
      const items = run(segs)
      const r = validateDraft(segs, items)
      if (!r.ok) bad.push(`${c.id}: ${r.errors.join(' | ')}`)
      // ogni negazione dell'ingresso ha il suo flag su una voce
      for (const t of negationTokens(c.input)) {
        expect(items.some((i) => i.flags.some((f) => f.kind === 'negazione' && f.source.span[0] === t.start)), `${c.id} ${t.token}`).toBe(true)
      }
      for (const t of uncertaintyTokens(c.input)) {
        expect(items.some((i) => i.flags.some((f) => f.kind === 'incertezza' && f.source.span[0] === t.start)), `${c.id} ${t.token}`).toBe(true)
      }
      for (const n of numberTokens(c.input)) {
        expect(items.some((i) => i.flags.some((f) => f.kind === 'numero' && f.source.span[0] === n.start && f.value === n.value)), `${c.id} ${n.original}`).toBe(true)
      }
    }
    expect(bad).toEqual([])
  })

  it('casi spezzati a caso in più appunti, con visibilità casuale (seme fisso): validi e personali isolati', () => {
    const r = rng(20261222)
    const bad: string[] = []
    for (let round = 0; round < 3; round++) {
      for (const c of CASES) {
        const words = c.input.split(/(?<=\s)/)
        const segs: OrganizeSegment[] = []
        let cur = ''
        for (const w of words) {
          cur += w
          if (r() < 0.25 && cur.trim()) {
            segs.push(seg(`${c.id}-${segs.length}`, cur.trim(), r() < 0.3 ? 'personale' : 'clinico', Math.floor(r() * 3)))
            cur = ''
          }
        }
        if (cur.trim()) segs.push(seg(`${c.id}-${segs.length}`, cur.trim(), r() < 0.3 ? 'personale' : 'clinico'))
        const items = run(segs)
        const v = validateDraft(segs, items)
        if (!v.ok) bad.push(`${c.id}: ${v.errors.join(' | ')}`)
        const personal = new Set(segs.filter((s) => s.visibility === 'personale').map((s) => s.id))
        for (const it of items) {
          const fromPersonal = it.sources.some((s) => personal.has(s.segmentId))
          expect(fromPersonal ? it.section === 'personali' : it.section !== 'personali', c.id).toBe(true)
          if (fromPersonal) expect(it.sources.every((s) => personal.has(s.segmentId))).toBe(true)
        }
      }
    }
    expect(bad).toEqual([])
  })
})

describe('il validatore rifiuta', () => {
  const segs = [seg('a', 'Non presenta tartaro. Indice di placca diciotto per cento.'), seg('p', 'Ritirare la fattura.', 'personale')]
  const good = run(segs)
  const mutate = (fn: (items: DraftItem[]) => void) => {
    const items = JSON.parse(JSON.stringify(good)) as DraftItem[]
    fn(items)
    return validateDraft(segs, items)
  }
  it('la bozza buona passa', () => expect(validateDraft(segs, good).ok).toBe(true))
  it('testo diverso dagli span (parole inventate)', () => {
    expect(mutate((i) => (i[0].text = 'Presenta tartaro')).ok).toBe(false)
  })
  it('numero inventato o cambiato nella forma normalizzata', () => {
    const r = mutate((i) => {
      const idx = i.find((x) => x.section === 'indici')!
      idx.display = 'Indice di placca 81%'
    })
    expect(r.ok).toBe(false)
    expect(r.errors.join()).toMatch(/numeri/)
  })
  it('flag numero alterato', () => {
    expect(
      mutate((i) => {
        const f = i.find((x) => x.section === 'indici')!.flags.find((x) => x.kind === 'numero') as { value: number }
        f.value = 81
      }).ok,
    ).toBe(false)
  })
  it('diagnosi aggiunta', () => {
    const r = mutate((i) => (i[0].display = 'Non presenta tartaro, gengivite'))
    expect(r.ok).toBe(false)
    expect(r.errors.join()).toMatch(/gengivite/)
  })
  it('appunto personale in una sezione clinica', () => {
    const r = mutate((i) => {
      const p = i.find((x) => x.section === 'personali')!
      p.section = 'osservazioni'
      p.visibility = 'clinico'
    })
    expect(r.ok).toBe(false)
    expect(r.errors.join()).toMatch(/personale/)
  })
  it('appunto clinico nei personali', () => {
    const r = mutate((i) => {
      i[0].section = 'personali'
      i[0].visibility = 'personale'
    })
    expect(r.ok).toBe(false)
  })
  it('testo non coperto (voce tolta)', () => {
    const r = mutate((i) => i.splice(0, 1))
    expect(r.ok).toBe(false)
    expect(r.errors.join()).toMatch(/non coperto/)
  })
  it('negazione separata da ciò che nega', () => {
    const s2 = [seg('n', 'non presenta tartaro')]
    const items: DraftItem[] = [
      { id: 'x', section: 'osservazioni', text: 'non presenta', sources: [{ segmentId: 'n', segmentVersion: 0, span: [0, 12] }], flags: [{ kind: 'negazione', token: 'non', source: { segmentId: 'n', segmentVersion: 0, span: [0, 3] } }], origin: 'regola', visibility: 'clinico' },
      { id: 'y', section: 'osservazioni', text: 'tartaro', sources: [{ segmentId: 'n', segmentVersion: 0, span: [13, 20] }], flags: [], origin: 'regola', visibility: 'clinico' },
    ]
    const r = validateDraft(s2, items)
    expect(r.ok).toBe(false)
    expect(r.errors.join()).toMatch(/negazione/)
  })
  it('negazione non segnalata', () => {
    expect(mutate((i) => (i[0].flags = i[0].flags.filter((f) => f.kind !== 'negazione'))).ok).toBe(false)
  })
  it('fonte di una versione vecchia', () => {
    expect(mutate((i) => (i[0].sources[0].segmentVersion = 7)).ok).toBe(false)
  })
})

describe('sha256', () => {
  it('vettori noti', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
    expect(sha256Hex('Sensibilità — 18% 🦷')).toBe('d702a5290848677f00582e2c4828fe80351d71cb5723a1f2585682b77c054439')
    expect(sha256Hex('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3')
  })
})

describe('volume', () => {
  it('50 appunti lunghi: composizione e validazione in tempi da telefono', () => {
    const base = CASES.map((c) => c.input)
    const segs = Array.from({ length: 50 }, (_, i) => seg(`s${i}`, `${base[i % base.length]} ${base[(i * 7) % base.length]}`, i % 9 === 0 ? 'personale' : 'clinico'))
    const t0 = performance.now()
    const items = run(segs)
    const r = validateDraft(segs, items)
    const ms = performance.now() - t0
    expect(r.errors).toEqual([])
    expect(ms).toBeLessThan(3000)
  })
})

describe('fuzz (seme fisso): testi casuali, il motore produce sempre una bozza valida', () => {
  const VOCAB = ('non nessun senza assente no forse sembra ? anzi cioè no aspetta scusa placca tartaro sanguinamento tasca tasche ' +
    'sul il dente elemento zona tra e poi e , . ; ! : punto a capo virgola 36 4 7 18 1 8 2,5 4.5 % mm millimetri per cento ' +
    'diciotto trentasei uno sei quattro virgola cinque mesi settimane un mese richiamo controllare consigliato eseguita ' +
    'detartrasi riferisce dolore paziente ** - • 1. 2) carie gengivite ehm allora sì Prestazioni: x').split(' ')
  it('500 testi', () => {
    const r = rng(7)
    const bad: string[] = []
    for (let k = 0; k < 500; k++) {
      const segs: OrganizeSegment[] = []
      const nSeg = 1 + Math.floor(r() * 4)
      for (let s = 0; s < nSeg; s++) {
        const len = 1 + Math.floor(r() * 25)
        const words = Array.from({ length: len }, () => VOCAB[Math.floor(r() * VOCAB.length)])
        const text = words.join(r() < 0.1 ? '  ' : ' ').trim()
        if (text) segs.push(seg(`f${k}-${s}`, text, r() < 0.3 ? 'personale' : 'clinico'))
      }
      const items = run(segs)
      const v = validateDraft(segs, items)
      if (!v.ok) bad.push(`${JSON.stringify(segs.map((s) => s.text))}: ${v.errors.join(' | ')}`)
    }
    expect(bad.slice(0, 5)).toEqual([])
  })
})
