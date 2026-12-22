/**
 * Nota SINTETICA per provare il trasferimento senza dati veri e senza la UI definitiva di Codex.
 * Passa dal motore reale della Fase 3 (composeDraft → buildApprovedNote → visitWithApproval), resta SOLO in memoria
 * (mai salvata, mai sincronizzata) e contiene apposta un appunto "Solo personale" con un marcatore, per verificare
 * sul PC che i personali non arrivano.
 */
import type { Patient, Visit } from '../data/types'
import { buildApprovedNote, visitWithApproval } from '../domain/chair/organize/approve'
import { composeDraft } from '../domain/chair/organize/draft'
import type { OrganizeSegment } from '../domain/chair/organize/engine'

export const SYNTHETIC_VISIT_ID = 'prova-sintetica-visita'
export const SYNTHETIC_PATIENT_ID = 'prova-sintetica-paziente'
/** Marcatore dell'appunto personale sintetico: non deve MAI comparire sul PC. */
export const SYNTHETIC_PERSONAL_MARKER = 'PERSONALE-SINTETICO-NON-INVIARE'

const SEGMENTS: OrganizeSegment[] = [
  { id: 'sint-1', text: 'Eseguita ablazione del tartaro sopra e sotto gengivale', version: 0, visibility: 'clinico' },
  { id: 'sint-2', text: 'indice di placca diciotto per cento', version: 0, visibility: 'clinico' },
  { id: 'sint-3', text: 'Riferisce sensibilità al freddo sul 16', version: 0, visibility: 'clinico' },
  { id: 'sint-4', text: 'Consigliato filo interdentale ogni sera', version: 0, visibility: 'clinico' },
  { id: 'sint-5', text: `${SYNTHETIC_PERSONAL_MARKER} ricordarsi di chiedere del viaggio`, version: 0, visibility: 'personale' },
  { id: 'sint-6', text: 'Richiamo tra quattro mesi', version: 0, visibility: 'clinico' },
]

/** Paziente e visita sintetici con nota approvata (solo in memoria). */
export function syntheticApprovedVisit(now: Date = new Date()): { visit: Visit; patient: Patient } {
  const iso = now.toISOString()
  const date = iso.slice(0, 10)
  const patient: Patient = {
    id: SYNTHETIC_PATIENT_ID,
    firstName: 'Prova',
    lastName: 'Sintetica',
    birthDate: '1980-01-01',
    studioIds: [],
    createdAt: iso,
    updatedAt: iso,
  } as Patient
  const base: Visit = {
    id: SYNTHETIC_VISIT_ID,
    patientId: SYNTHETIC_PATIENT_ID,
    date,
    notes: '',
    createdAt: iso,
    updatedAt: iso,
  } as Visit
  const draft = composeDraft({ visitId: base.id, patientId: patient.id, segments: [] }, SEGMENTS, undefined, { id: 'sint-bozza-1', now: now.getTime() })
  const note = buildApprovedNote({ draft, segs: SEGMENTS, approvedAt: iso, appliedFields: [] })
  return { visit: visitWithApproval(base, note, []), patient }
}
