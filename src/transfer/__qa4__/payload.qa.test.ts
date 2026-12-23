// @vitest-environment node
/**
 * QA Fase 4 — contenuto del trasferimento (contratto FASE4 §Interfacce payload.ts, §Flusso 6).
 * Solo la nota APPROVATA, solo sezioni cliniche intere, mai appunti "Solo personale", dati del paziente minimi.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { approvedNoteHash } from '../../domain/chair/organize/approve'
import { loadQa, type QaApi } from './adapter'
import { CLINICAL, PERSONAL, errCode, syntheticPatient, syntheticVisit, type Hasher } from './harness'

let api: QaApi
const hash = approvedNoteHash as unknown as Hasher
const now = new Date('2026-12-22T09:01:00.000Z')

beforeAll(async () => {
  api = await loadQa()
})

const build = (o: Parameters<typeof syntheticVisit>[1] = {}, sections?: string[]) =>
  api.buildTransferPayload({ visit: syntheticVisit(hash, o), patient: syntheticPatient(), sections, now })

describe('QA4-P payload', () => {
  it('P1 forma esatta del contratto, sezioni e righe della nota approvata, titoli', () => {
    const p = build()
    expect(Object.keys(p).sort()).toEqual(['kind', 'noteHash', 'noteVersion', 'patient', 'sections', 'sentAt', 'v', 'visitDate'])
    expect(p.v).toBe(1)
    expect(p.kind).toBe('nota-approvata')
    expect(p.visitDate).toBe('2026-12-22')
    expect(p.noteVersion).toBe(1)
    expect(p.noteHash).toBe(syntheticVisit(hash).approvedNote.hash)
    expect(p.sentAt).toBe(now.toISOString())
    expect(p.sections.map((s: { section: string }) => s.section)).toEqual(CLINICAL.map((s) => s.section))
    expect(p.sections[1]).toEqual({ section: 'osservazioni', title: 'Osservazioni cliniche', lines: CLINICAL[1].lines })
  })

  it('P2 paziente: solo iniziali e data di nascita (niente nome, CF, contatti, anamnesi)', () => {
    const p = build()
    expect(Object.keys(p.patient).sort()).toEqual(['birthDate', 'initials'])
    expect(p.patient.initials.replace(/[^A-Z]/g, '')).toBe('ZQ')
    expect(p.patient.birthDate).toBe('1961-03-14')
    const s = JSON.stringify(p)
    for (const banned of ['Zelinda', 'Quaglierini', 'QGLZLN', '+39', 'example.invalid', 'Anamnesi', 'Allergia']) expect(s).not.toContain(banned)
  })

  it('P3 mai appunti personali né campi non approvati (nextTime, notesHistory, probing, originali)', () => {
    const s = JSON.stringify(build())
    expect(s).not.toContain(PERSONAL)
    expect(s).not.toContain('Sondaggio sintetico')
    expect(s).not.toContain('diciotto per cento')
    expect(s).not.toContain('Promemoria')
  })

  it('P4 nota approvata corrotta con sezione "personali" (hash coerente): il marcatore non entra mai', async () => {
    let p: ReturnType<typeof build> | undefined
    const code = await errCode(() => (p = build({ corruptPersonal: true })))
    if (code === undefined) {
      const s = JSON.stringify(p)
      expect(s).not.toContain(PERSONAL)
      expect(p!.sections.map((x: { section: string }) => x.section)).not.toContain('personali')
    } else {
      expect(['nota-non-approvata', 'nota-cambiata']).toContain(code)
    }
  })

  it('P5 sezione "personali" chiesta esplicitamente nella selezione → mai inclusa', async () => {
    let p: ReturnType<typeof build> | undefined
    const code = await errCode(() => (p = build({ corruptPersonal: true }, ['personali'])))
    if (code === undefined) expect(JSON.stringify(p)).not.toContain(PERSONAL)
    else expect(['nessuna-sezione', 'nota-non-approvata', 'nota-cambiata']).toContain(code)
  })

  it('P6 manca la nota approvata → nota-non-approvata', async () => {
    expect(await errCode(() => build({ noApproved: true }))).toBe('nota-non-approvata')
  })

  it('P7 hash non coerente (nota alterata) → nota-non-approvata', async () => {
    expect(await errCode(() => build({ badHash: true }))).toBe('nota-non-approvata')
    // sezioni manomesse dopo l'approvazione senza ricalcolare l'hash
    const v = syntheticVisit(hash)
    v.approvedNote.sections[0].lines.push('riga aggiunta di nascosto')
    expect(await errCode(() => api.buildTransferPayload({ visit: v, patient: syntheticPatient(), now }))).toBe('nota-non-approvata')
  })

  it('P8 Visit.notes modificate dopo l\'approvazione → nota-cambiata', async () => {
    expect(await errCode(() => build({ editedAfter: true }))).toBe('nota-cambiata')
  })

  it('P9 selezione di sezioni intere: righe tutte e sole quelle della sezione, ordine della nota', () => {
    const p = build({}, ['richiamo', 'osservazioni'])
    expect(p.sections.map((s: { section: string }) => s.section)).toEqual(['osservazioni', 'richiamo'])
    expect(p.sections[0].lines).toEqual(CLINICAL[1].lines) // la negazione resta con il suo contesto
  })

  it('P10 selezione vuota → nessuna-sezione; selezione di sole sezioni assenti → nessuna-sezione', async () => {
    expect(await errCode(() => build({}, []))).toBe('nessuna-sezione')
    expect(await errCode(() => build({}, ['domiciliari']))).toBe('nessuna-sezione')
  })

  it('P11 il payload non dipende da oggetti mutabili del chiamante (copia)', () => {
    const v = syntheticVisit(hash)
    const p = api.buildTransferPayload({ visit: v, patient: syntheticPatient(), now })
    v.approvedNote.sections[0].lines[0] = 'CAMBIATO'
    expect(JSON.stringify(p)).not.toContain('CAMBIATO')
  })
})
