// @vitest-environment node
/**
 * payload.ts: solo la nota approvata arriva al PC. Prove unitarie, prove a caso (seme fisso) con note corrotte e
 * pipeline reale della Fase 3 (Dexie cifrato in memoria). Solo dati sintetici.
 */
import { describe, expect, it } from 'vitest'
import type { ApprovedNote, Patient, Visit } from '../data/types'
import { approvedNoteHash, notesMarkdown } from '../domain/chair/organize/approve'
import { CLINICAL_SECTIONS, type ClinicalSection } from '../domain/chair/organize/types'
import { buildTransferPayload, patientInitials, validateTransferPayload } from './payload'
import { TransferError, type TransferErrorCode } from './types'

const PERSONAL = 'MARCATORE-PERSONALE-ZETA'
const NOW = new Date('2026-12-22T10:00:00Z')

const patient: Patient = {
  id: 'p-sint-1',
  firstName: 'Lia',
  lastName: 'Prova',
  birthDate: '1990-05-04',
  studioIds: [],
  medicalNotes: `${PERSONAL} anamnesi`,
  phone: '000',
  email: 'lia@example.com',
  taxCode: 'XXXXXX00X00X000X',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
} as Patient

function note(sections: { section: string; lines: string[] }[], extra: Partial<ApprovedNote> = {}): ApprovedNote {
  const n: ApprovedNote = {
    version: 1,
    text: notesMarkdown(sections as { section: ClinicalSection; lines: string[] }[]),
    sections: sections as ApprovedNote['sections'],
    approvedAt: '2026-12-22T09:00:00Z',
    fromDraftId: 'd1',
    fromDraftVersion: 1,
    sourceFingerprint: 'f',
    sources: [],
    segmentOrder: [],
    appliedFields: [],
    engine: { level: 'L1', name: 'nordic-l1', version: '2.0.0' },
    hash: '',
    ...extra,
  }
  n.hash = approvedNoteHash(n)
  return n
}

function visit(n: ApprovedNote | undefined, notes = n?.text ?? ''): Visit {
  return {
    id: 'v1',
    patientId: 'p-sint-1',
    date: '2026-12-22',
    notes,
    approvedNote: n,
    notesHistory: [{ text: `${PERSONAL} storia`, at: '2026-12-21T00:00:00Z', reason: 'prima-dell-approvazione' }],
    probing: `${PERSONAL} sondaggio`,
    nextTime: `${PERSONAL} prossima`,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as Visit
}

const BASE = note([
  { section: 'prestazioni', lines: ['Ablazione del tartaro'] },
  { section: 'osservazioni', lines: ['Non sanguinamento al sondaggio 16', 'Placca interprossimale 36'] },
  { section: 'richiamo', lines: ['Richiamo tra 4 mesi'] },
])

function code(f: () => unknown): TransferErrorCode | '' {
  try {
    f()
    return ''
  } catch (e) {
    if (e instanceof TransferError) return e.code
    throw e
  }
}

describe('buildTransferPayload', () => {
  it('solo i campi del contratto, dalla nota approvata', () => {
    const p = buildTransferPayload({ visit: visit(BASE), patient, now: NOW })
    expect(p).toEqual({
      v: 1,
      kind: 'nota-approvata',
      patient: { initials: 'L.P.', birthDate: '1990-05-04' },
      visitDate: '2026-12-22',
      noteVersion: 1,
      noteHash: BASE.hash,
      sections: [
        { section: 'prestazioni', title: 'Prestazioni effettuate', lines: ['Ablazione del tartaro'] },
        { section: 'osservazioni', title: 'Osservazioni cliniche', lines: ['Non sanguinamento al sondaggio 16', 'Placca interprossimale 36'] },
        { section: 'richiamo', title: 'Richiamo', lines: ['Richiamo tra 4 mesi'] },
      ],
      sentAt: NOW.toISOString(),
    })
    const s = JSON.stringify(p)
    for (const forbidden of [PERSONAL, 'Lia', 'Prova', 'example.com', 'XXXXXX', 'storia', 'fromDraftId', 'sourceFingerprint'])
      expect(s).not.toContain(forbidden)
  })

  it('righe copiate: modificare il risultato non tocca la visita', () => {
    const v = visit(BASE)
    const p = buildTransferPayload({ visit: v, patient, now: NOW })
    p.sections[0].lines.push('x')
    expect(v.approvedNote!.sections[0].lines).toEqual(['Ablazione del tartaro'])
  })

  it('selezione per sezioni intere, nell\'ordine clinico; vuota → nessuna-sezione', () => {
    const p = buildTransferPayload({ visit: visit(BASE), patient, now: NOW, sections: ['richiamo', 'osservazioni'] })
    expect(p.sections.map((s) => s.section)).toEqual(['osservazioni', 'richiamo'])
    expect(p.sections[0].lines).toHaveLength(2) // mai righe singole
    expect(code(() => buildTransferPayload({ visit: visit(BASE), patient, now: NOW, sections: [] }))).toBe('nessuna-sezione')
    expect(code(() => buildTransferPayload({ visit: visit(BASE), patient, now: NOW, sections: ['indici'] }))).toBe('nessuna-sezione')
    expect(code(() => buildTransferPayload({ visit: visit(BASE), patient, now: NOW, sections: ['personali' as ClinicalSection] }))).toBe('nessuna-sezione')
  })

  it('nota-non-approvata: assente, hash sbagliato, testo incoerente, sezione personali o sconosciuta, sezioni ripetute', () => {
    expect(code(() => buildTransferPayload({ visit: visit(undefined, 'note libere'), patient, now: NOW }))).toBe('nota-non-approvata')
    expect(code(() => buildTransferPayload({ visit: visit({ ...BASE, hash: 'x' }), patient, now: NOW }))).toBe('nota-non-approvata')
    const tampered = { ...BASE, sections: [{ section: 'prestazioni' as const, lines: ['Altro'] }] }
    expect(code(() => buildTransferPayload({ visit: visit(tampered, BASE.text), patient, now: NOW }))).toBe('nota-non-approvata')
    // testo diverso dalle sezioni, con hash ricalcolato (un attaccante può ricalcolarlo)
    const incoherent = note([{ section: 'prestazioni', lines: ['A'] }], { text: 'Testo diverso' })
    expect(code(() => buildTransferPayload({ visit: visit(incoherent), patient, now: NOW }))).toBe('nota-non-approvata')
    const withPersonal = note([...BASE.sections, { section: 'personali', lines: [`${PERSONAL} chiamare il laboratorio`] }])
    expect(code(() => buildTransferPayload({ visit: visit(withPersonal), patient, now: NOW }))).toBe('nota-non-approvata')
    const unknown = note([...BASE.sections, { section: 'segreti', lines: ['x'] }])
    expect(code(() => buildTransferPayload({ visit: visit(unknown), patient, now: NOW }))).toBe('nota-non-approvata')
    const dup = note([{ section: 'prestazioni', lines: ['A'] }, { section: 'prestazioni', lines: ['B'] }])
    expect(code(() => buildTransferPayload({ visit: visit(dup), patient, now: NOW }))).toBe('nota-non-approvata')
  })

  it('nota-cambiata: Visit.notes modificate dopo l\'approvazione o stato da riapprovare', () => {
    expect(code(() => buildTransferPayload({ visit: visit(BASE, BASE.text + '\n- aggiunta a mano'), patient, now: NOW }))).toBe('nota-cambiata')
    expect(code(() => buildTransferPayload({ visit: visit(BASE, ''), patient, now: NOW }))).toBe('nota-cambiata')
    expect(code(() => buildTransferPayload({ visit: visit(BASE, BASE.text + '  \n'), patient, now: NOW }))).toBe('') // spazi in coda: come notesDiverge
    expect(code(() => buildTransferPayload({ visit: visit(BASE), patient, now: NOW, status: { state: 'da-riapprovare' } }))).toBe('nota-cambiata')
    expect(code(() => buildTransferPayload({ visit: visit(BASE), patient, now: NOW, status: { state: 'approvata' } }))).toBe('')
  })

  it('paziente diverso dalla visita: rifiutato', () => {
    expect(code(() => buildTransferPayload({ visit: visit(BASE), patient: { ...patient, id: 'altro' }, now: NOW }))).toBe('errore-server')
  })

  it('iniziali e data di nascita', () => {
    expect(patientInitials({ firstName: 'maria grazia', lastName: "D'Amico" })).toBe('M.D.')
    expect(patientInitials({ firstName: 'Élodie', lastName: '' })).toBe('É.')
    expect(patientInitials({ firstName: '', lastName: '' })).toBe('?')
    const p = buildTransferPayload({ visit: visit(BASE), patient: { ...patient, birthDate: undefined }, now: NOW })
    expect(p.patient).toEqual({ initials: 'L.P.' })
    const bad = buildTransferPayload({ visit: visit(BASE), patient: { ...patient, birthDate: 'ieri' }, now: NOW })
    expect(bad.patient).toEqual({ initials: 'L.P.' })
  })
})

describe('validateTransferPayload (anche sul PC dopo la decifratura)', () => {
  const good = () => JSON.parse(JSON.stringify(buildTransferPayload({ visit: visit(BASE), patient, now: NOW })))
  it('accetta la forma esatta', () => expect(validateTransferPayload(good())).toEqual(good()))
  const cases: [string, (p: Record<string, any>) => void][] = [
    ['campo in più', (p) => (p.personali = ['x'])],
    ['sezione personali', (p) => p.sections.push({ section: 'personali', title: 'Promemoria personali', lines: [PERSONAL] })],
    ['titolo cambiato', (p) => (p.sections[0].title = 'Altro')],
    ['campo in più nella sezione', (p) => (p.sections[0].originals = ['x'])],
    ['campo in più nel paziente', (p) => (p.patient.firstName = 'Lia')],
    ['versione', (p) => (p.v = 2)],
    ['sezioni vuote', (p) => (p.sections = [])],
    ['righe non testo', (p) => (p.sections[0].lines = [1])],
    ['sezione ripetuta', (p) => p.sections.push({ ...p.sections[0] })],
  ]
  for (const [name, mutate] of cases) {
    it(`rifiuta: ${name}`, () => {
      const p = good()
      mutate(p)
      expect(code(() => validateTransferPayload(p, 'decifratura-fallita'))).toBe('decifratura-fallita')
    })
  }
})

// ---------- prove a caso (seme fisso, riproducibili) ----------
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('prove a caso: un marcatore personale non arriva mai nel testo da cifrare', () => {
  const WORDS = ['placca', 'sondaggio', 'gengiva', '36', 'non', 'forse', 'richiamo', 'mesi', '18%', 'scovolino', 'sanguinamento']
  it('1000 note casuali, corrotte in modi diversi: o rifiutate o senza marcatore', () => {
    const r = rng(20261222)
    const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]
    let accepted = 0
    let refused = 0
    for (let i = 0; i < 1000; i++) {
      const secs = CLINICAL_SECTIONS.filter(() => r() < 0.5).map((section) => ({
        section: section as string,
        lines: Array.from({ length: 1 + Math.floor(r() * 3) }, () => Array.from({ length: 2 + Math.floor(r() * 5) }, () => pick(WORDS)).join(' ')),
      }))
      if (!secs.length) secs.push({ section: 'prestazioni', lines: ['Igiene professionale'] })
      const corruption = Math.floor(r() * 6)
      let n: ApprovedNote
      let notes: string | undefined
      if (corruption === 1) {
        // sezione personali aggiunta, hash ricalcolato
        secs.splice(Math.floor(r() * (secs.length + 1)), 0, { section: 'personali', lines: [`${PERSONAL} ${i}`] })
        n = note(secs)
      } else if (corruption === 2) {
        // marcatore solo nel testo (non nelle sezioni), hash ricalcolato
        n = note(secs)
        n.text += `\n**Promemoria personali**\n- ${PERSONAL}`
        n.hash = approvedNoteHash(n)
      } else if (corruption === 3) {
        // marcatore in Visit.notes (modificate a mano dopo l'approvazione)
        n = note(secs)
        notes = n.text + `\n- ${PERSONAL}`
      } else if (corruption === 4) {
        // marcatore negli originali (non fanno parte del testo inviato)
        n = note(secs, { originals: [{ section: secs[0].section as ClinicalSection, line: secs[0].lines[0], original: `${PERSONAL} originale` }] })
      } else if (corruption === 5) {
        // sezione personali senza ricalcolare l'hash
        n = note(secs)
        n.sections = [...n.sections, { section: 'personali' as ClinicalSection, lines: [PERSONAL] }]
      } else {
        n = note(secs)
      }
      const sel = r() < 0.3 ? (CLINICAL_SECTIONS.filter(() => r() < 0.5) as ClinicalSection[]).concat(r() < 0.5 ? ['personali' as ClinicalSection] : []) : undefined
      try {
        const p = buildTransferPayload({ visit: visit(n, notes ?? n.text), patient, now: NOW, sections: sel })
        accepted++
        const plaintext = JSON.stringify(p) // = ciò che sealPayload cifra
        expect(plaintext, `caso ${i}`).not.toContain(PERSONAL)
        expect(plaintext).not.toContain('personali')
        expect(p.sections.every((s) => (CLINICAL_SECTIONS as readonly string[]).includes(s.section))).toBe(true)
        expect([0, 4]).toContain(corruption)
      } catch (e) {
        if (!(e instanceof TransferError)) throw e
        refused++
        expect(['nota-non-approvata', 'nota-cambiata', 'nessuna-sezione']).toContain(e.code)
        expect(e.message).not.toContain(PERSONAL)
      }
    }
    expect(accepted).toBeGreaterThan(100)
    expect(refused).toBeGreaterThan(100)
  })
})

// ---------- pipeline reale della Fase 3 ----------
describe('pipeline reale (Dexie cifrato in memoria): seduta con appunto personale → nota approvata → payload', () => {
  it('il payload contiene le cliniche approvate e mai il marcatore personale', async () => {
    const { createDexieStore } = await import('../data/dexieStore')
    const { openChairPersistence } = await import('../domain/chair/persistence')
    const { openChairComposer } = await import('../domain/chair/organize/composer')
    const store = createDexieStore({ dbName: `poltrona-f4-${Date.now()}`, fastKdfForTests: true })
    await store.vault.setUp('frase segreta di prova')
    const p = await store.patients.save({ firstName: 'Lia', lastName: 'Prova', studioIds: [], birthDate: '1990-05-04' })
    const v = await store.visits.save({ patientId: p.id, date: '2026-12-22', notes: '' })
    const cp = await openChairPersistence(store)
    const ref = { visitId: v.id, patientId: p.id }
    await cp.manager.start(v.id, p.id)
    for (const text of ['Sensibilità al freddo settore inferiore.', 'Non utilizza lo scovolino.', 'Richiamo tra quattro mesi.'])
      await cp.manager.segments.add(ref, { text, source: 'tastiera' })
    await cp.manager.segments.add(ref, { text: `${PERSONAL} ritirare la fattura`, source: 'tastiera', visibility: 'personale' })
    const composer = openChairComposer(cp, store)
    const d = await composer.compose(ref)
    await composer.approve(ref, d.id, {})
    const saved = (await store.visits.get(v.id))!
    const patientRow = (await store.patients.get(p.id))!
    const payload = buildTransferPayload({ visit: saved, patient: patientRow, now: NOW })
    const plaintext = JSON.stringify(payload)
    expect(plaintext).not.toContain(PERSONAL)
    expect(plaintext).not.toContain('fattura')
    expect(plaintext).toContain('scovolino')
    expect(payload.noteHash).toBe(saved.approvedNote!.hash)
    // modifica a mano di Visit.notes dopo l'approvazione → nota-cambiata
    expect(code(() => buildTransferPayload({ visit: { ...saved, notes: saved.notes + '\n- a mano' }, patient: patientRow, now: NOW }))).toBe('nota-cambiata')
    store.db.close()
  })
})
