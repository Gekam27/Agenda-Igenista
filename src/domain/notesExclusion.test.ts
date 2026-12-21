/// <reference types="vite/client" />
// Fase0-impl: riferimento ai tipi di Vite per import.meta.glob (src/domain è compilato anche da tsconfig.sw.json, senza tipi Vite). Nessuna attesa cambiata.
/**
 * Fase 0 — C6 protezione: la storia delle note (notesHistory, il testo prima di "Sistema le note")
 * resta solo nella visita cifrata. Non deve mai uscire: export per l'AI, giornale parlato, PDF del paziente
 * (che è anche il contenuto del link condiviso), vista paziente, notifiche, server MCP.
 * Ogni percorso raggiungibile da un test unitario riceve una visita con un segno unico nella storia
 * e si verifica che il segno non compaia.
 */
import { describe, expect, it } from 'vitest'
import { freshStore } from '../test/helpers'
import { exportDay, exportPatient, exportWeek } from './aiExport'
import { buildGiornale } from './giornale'
import { buildBriefText } from './brief'
import { buildPatientPdf } from '../share/patientPdf'
import type { Patient, Visit } from '../data/types'

const MARK = 'ZZ-ORIGINALE-SEGRETO'
const HISTORY: NonNullable<Visit['notesHistory']> = [
  { text: `${MARK} nessun sanguinamento`, at: '2026-12-14T09:30:00.000Z', reason: 'prima-del-riordino' },
  { text: `${MARK}-2 tasche 5 mm`, at: '2026-12-14T09:40:00.000Z', reason: 'prima-del-riordino' },
]
const TIDY = '**Quadro clinico**\n- **Nessun sanguinamento**\n- **Tasche** di **5 mm**'

async function setup() {
  const { store } = await freshStore()
  const s = await store.studios.save({ name: 'Studio Prova', color: 's1', weekdays: [1, 2, 3, 4, 5] })
  const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 45, color: '#000' })
  const p = await store.patients.save({ firstName: 'Paziente', lastName: 'Sintetico', studioIds: [s.id] })
  const old = await store.appointments.save({ patientId: p.id, date: '2026-12-14', time: '09:00', durationMin: 45, studioId: s.id, treatmentTypeId: t.id, status: 'fatto' })
  await store.visits.save({ patientId: p.id, appointmentId: old.id, date: '2026-12-14', studioId: s.id, treatmentTypeId: t.id, notes: TIDY, notesHistory: HISTORY })
  // Appuntamento successivo: il giornale e l'export del giorno leggono l'ultima visita.
  await store.appointments.save({ patientId: p.id, date: '2026-12-16', time: '10:00', durationMin: 45, studioId: s.id, treatmentTypeId: t.id, status: 'previsto' })
  return { store, p }
}

describe('notesHistory non esce dall’app', () => {
  it('export per l’AI: giorno, settimana, paziente', async () => {
    const { store, p } = await setup()
    const texts = [
      (await exportDay(store, '2026-12-14', {})).text,
      (await exportDay(store, '2026-12-16', {})).text,
      (await exportWeek(store, '2026-12-16', { today: '2026-12-16' })).text,
      (await exportPatient(store, p.id, { today: '2026-12-16' }))!.text,
    ]
    // controllo che la visita sia davvero esportata (le note ordinate sì)
    expect(texts.join('\n')).toContain('Nessun sanguinamento')
    for (const t of texts) expect(t).not.toContain(MARK)
  })

  it('giornale parlato (brief)', async () => {
    const { store } = await setup()
    const g = await buildGiornale(store, '2026-12-16')
    const text = buildBriefText(g, { today: '2026-12-16', now: '07:30' })
    expect(text).toContain('Nessun sanguinamento')
    expect(text).not.toContain(MARK)
    expect(JSON.stringify(g.prepareSummary)).not.toContain(MARK)
  })

  it('PDF del paziente (anche contenuto del link condiviso)', () => {
    const patient: Patient = { id: 'p1', createdAt: '2026-01-01T00:00:00Z', updatedAt: '', firstName: 'Paziente', lastName: 'Sintetico', studioIds: [] }
    const visit: Visit = { id: 'v1', createdAt: '', updatedAt: '', patientId: 'p1', date: '2026-12-14', notes: TIDY, notesHistory: HISTORY }
    const bytes = buildPatientPdf({
      patient, fields: ['anagrafica', 'avvertenze', 'visite', 'indici', 'sondaggio', 'richiamo'], visits: [visit], photos: [],
      studios: new Map(), treatments: new Map(), recipient: 'Dott. Prova', date: '2026-12-21',
    })
    const latin = Array.from(bytes, (c) => String.fromCharCode(c)).join('')
    expect(latin).toContain('Nessun sanguinamento')
    expect(latin).not.toContain(MARK)
    expect(latin).not.toContain('ORIGINALE')
  })

  it('il codice dei percorsi di uscita non legge notesHistory (vista paziente, scheda condivisa, notifiche, MCP)', () => {
    // Sorgenti letti come testo da Vite (niente tipi Node nei test dell'app).
    const sources = import.meta.glob(
      [
        './aiExport.ts', './brief.ts', './giornale.ts', './recap.ts',
        '../share/*.ts', '../pages/PatientView.tsx', '../pages/SharedCard.tsx', '../pages/SharePatient.tsx', '../pages/AiExport.tsx',
        '../notifications/**/*.ts', '../../mcp/src/**/*.ts',
        '!**/*.test.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>
    const names = Object.keys(sources)
    expect(names.some((n) => n.includes('mcp/src/'))).toBe(true)
    expect(names.some((n) => n.includes('notifications/'))).toBe(true)
    expect(names.length).toBeGreaterThan(15)
    expect(names.filter((n) => sources[n].includes('notesHistory'))).toEqual([])
    // Nessun percorso di uscita serializza una visita intera (porterebbe con sé notesHistory senza nominarla):
    // niente JSON.stringify, Object.entries/values/keys o structuredClone di una visita.
    const WHOLE_VISIT = /(?:JSON\.stringify|Object\.(?:entries|values|keys|assign)|structuredClone)\(\s*(?:\.\.\.)?(?:v|vv|visit|visits|last|lastVisit|prev|\w*[vV]isit\w*)\s*[,)]/
    const offenders = names.filter((n) => WHOLE_VISIT.test(sources[n]))
    expect(offenders).toEqual([])
    // controllo del controllo: la regola riconosce davvero una serializzazione intera
    expect(WHOLE_VISIT.test('const s = JSON.stringify(visit)')).toBe(true)
    expect(WHOLE_VISIT.test('JSON.stringify(lastVisit, null, 2)')).toBe(true)
  })
})
