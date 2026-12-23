/**
 * Nota SINTETICA per provare il trasferimento senza dati veri e senza la UI definitiva di Codex.
 * Usa la funzione reale di approvazione della Fase 3 (`buildApprovedNote` + `visitWithApproval`) su una bozza
 * sintetica scritta a mano (la guardia degli import vieta a src/transfer il motore delle sedute). Resta SOLO in
 * memoria (mai salvata, mai sincronizzata) e contiene apposta una voce "Solo personale" con un marcatore, per
 * verificare sul PC che i personali non arrivano.
 */
import type { Patient, Visit } from '../data/types'
import { buildApprovedNote, visitWithApproval } from '../domain/chair/organize/approve'
import type { ChairDraft, DraftItem, Section } from '../domain/chair/organize/types'

export const SYNTHETIC_VISIT_ID = 'prova-sintetica-visita'
export const SYNTHETIC_PATIENT_ID = 'prova-sintetica-paziente'
/** Marcatore della voce personale sintetica: non deve MAI comparire sul PC. */
export const SYNTHETIC_PERSONAL_MARKER = 'PERSONALE-SINTETICO-NON-INVIARE'

type Segs = Parameters<typeof buildApprovedNote>[0]['segs']

const LINES: { id: string; section: Section; text: string; display?: string; personal?: boolean }[] = [
  { id: 'sint-1', section: 'prestazioni', text: 'Eseguita ablazione del tartaro sopra e sotto gengivale (sintetico)' },
  { id: 'sint-2', section: 'indici', text: 'indice di placca diciotto per cento', display: 'Indice di placca 18%' },
  { id: 'sint-3', section: 'riferito', text: 'Riferisce sensibilità al freddo sul 16 (sintetico)' },
  { id: 'sint-4', section: 'domiciliari', text: 'Consigliato filo interdentale ogni sera (sintetico)' },
  { id: 'sint-5', section: 'personali', text: `${SYNTHETIC_PERSONAL_MARKER} ricordarsi di chiedere del viaggio`, personal: true },
  { id: 'sint-6', section: 'richiamo', text: 'Richiamo tra quattro mesi', display: 'Richiamo tra 4 mesi' },
]

/** Paziente e visita sintetici con nota approvata (solo in memoria). */
export function syntheticApprovedVisit(now: Date = new Date()): { visit: Visit; patient: Patient } {
  const iso = now.toISOString()
  const patient = {
    id: SYNTHETIC_PATIENT_ID,
    firstName: 'Prova',
    lastName: 'Sintetica',
    birthDate: '1980-01-01',
    studioIds: [],
    createdAt: iso,
    updatedAt: iso,
  } as unknown as Patient
  const base = { id: SYNTHETIC_VISIT_ID, patientId: SYNTHETIC_PATIENT_ID, date: iso.slice(0, 10), notes: '', createdAt: iso, updatedAt: iso } as unknown as Visit
  const segs: Segs = LINES.map((l) => ({ id: l.id, text: l.text, version: 0, visibility: l.personal ? 'personale' : 'clinico' }))
  const items: DraftItem[] = LINES.map((l) => ({
    id: `voce-${l.id}`,
    section: l.section,
    text: l.text,
    ...(l.display ? { display: l.display } : {}),
    sources: [{ segmentId: l.id, segmentVersion: 0, span: [0, l.text.length] as [number, number] }],
    flags: [],
    origin: 'regola',
    visibility: l.personal ? 'personale' : 'clinico',
  }))
  const draft: ChairDraft = {
    id: 'sint-bozza-1',
    visitId: base.id,
    patientId: patient.id,
    version: 1,
    change: 'composta',
    engine: { level: 'L1', name: 'sintetico', version: '0' },
    segmentIds: segs.map((s) => s.id),
    inputFingerprint: 'sintetico',
    items,
    warnings: [],
    confirmedFields: [],
    status: 'pronta',
    createdAt: now.getTime(),
  }
  const note = buildApprovedNote({ draft, segs, approvedAt: iso, appliedFields: [] })
  return { visit: visitWithApproval(base, note, []), patient }
}
