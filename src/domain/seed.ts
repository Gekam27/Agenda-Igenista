import type { DataStore } from '../data/store'
import type { PerioChart, Studio, TreatmentType } from '../data/types'
import { LOWER, UPPER } from './perio'
import { addDays, addMinutes, startOfWeek, today, weekdayOf } from './dates'

/** Tipi di seduta proposti al primo avvio. */
export const DEFAULT_TREATMENTS: Omit<TreatmentType, 'id' | 'createdAt' | 'updatedAt'>[] = [
  { name: 'Igiene', durationMin: 40, color: 'neutral', prepare: '' },
  { name: 'Parodontale', durationMin: 45, color: 'neutral', prepare: 'Sonda parodontale e cartella sondaggio' },
  { name: 'Sbiancamento', durationMin: 60, color: 'neutral', prepare: 'Kit sbiancamento e diga liquida' },
  { name: 'Sigillature', durationMin: 30, color: 'neutral', prepare: 'Sigillante e isolamento' },
  { name: 'Prima visita', durationMin: 30, color: 'neutral', prepare: 'Modulo anamnesi' },
]

export async function ensureDefaultTreatments(store: DataStore) {
  if ((await store.treatmentTypes.list({ includeArchived: true })).length) return
  for (const t of DEFAULT_TREATMENTS) await store.treatmentTypes.save(t)
}

const FIRST = ['Marco', 'Anna', 'Sara', 'Luca', 'Giulia', 'Paolo', 'Chiara', 'Matteo', 'Elena', 'Davide', 'Francesca', 'Andrea', 'Laura', 'Simone', 'Valentina', 'Giorgio', 'Martina', 'Stefano', 'Alessia', 'Roberto', 'Silvia', 'Federico', 'Irene', 'Lorenzo', 'Marta', 'Nicola', 'Beatrice', 'Tommaso', 'Elisa', 'Riccardo']
const LAST = ['Rossi', 'Galli', 'Conti', 'Bianchi', 'Ferri', 'Romano', 'Colombo', 'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo', 'Costa', 'Fontana', 'Moretti', 'Barbieri', 'Lombardi', 'Giordano', 'Rinaldi', 'Caruso', 'Ferrara', 'Santoro', 'Mariani', 'Rizzo', 'Leone', 'Longo', 'Martinelli', 'Serra', 'Villa', 'Conte']
const NOTES = [
  'Buona igiene domiciliare. Lieve tartaro linguale inferiore.',
  'Sanguinamento zona 36-37, tasche fino a 5 mm. Consigliato scovolino.',
  'Macchie da caffè, rimosse con air-polishing.',
  'Placca attorno agli attacchi dell’apparecchio. Rinforzata la tecnica di spazzolamento.',
  'Sensibilità al colletto 24-25. Consigliato dentifricio desensibilizzante.',
  'Tartaro diffuso arcata inferiore. Proposto percorso parodontale.',
  'Gengive in miglioramento rispetto alla volta scorsa.',
]

/** Generatore pseudo-casuale ripetibile, così i dati di esempio sono sempre uguali. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

/**
 * Dati di esempio: 3 studi, 30 pazienti, 6 mesi di storico e 3 settimane di
 * appuntamenti futuri. Solo per provare l'app: si cancellano dalle impostazioni.
 */
export async function loadDemoData(store: DataStore) {
  const r = rng(42)
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]
  const now = today()

  const studios: Studio[] = []
  studios.push(await store.studios.save({ name: 'Studio 1', color: 's1', address: 'Via Roma 12, Milano', weekdays: [1, 3, 6], startTime: '09:00', endTime: '17:00', secretaryContact: 'Paola, 02 1234 5678' }))
  studios.push(await store.studios.save({ name: 'Studio 2', color: 's2', address: 'Corso Italia 40, Monza', weekdays: [2, 5], startTime: '08:30', endTime: '13:00' }))
  studios.push(await store.studios.save({ name: 'Studio 3', color: 's3', address: 'Piazza Duomo 3, Lodi', weekdays: [4], startTime: '14:00', endTime: '18:00' }))

  await ensureDefaultTreatments(store)
  const treatments = await store.treatmentTypes.list()
  const tBy = (n: string) => treatments.find((t) => t.name === n)!

  const patients = []
  for (let i = 0; i < 30; i++) {
    const studio = studios[i % 3]
    const year = 1950 + Math.floor(r() * 60)
    const month = String(1 + Math.floor(r() * 12)).padStart(2, '0')
    const day = String(1 + Math.floor(r() * 28)).padStart(2, '0')
    patients.push(
      await store.patients.save({
        firstName: FIRST[i],
        lastName: LAST[i],
        birthDate: `${year}-${month}-${day}`,
        phone: `3${Math.floor(r() * 1e9).toString().padStart(9, '0')}`.replace(/(\d{3})(\d{3})(\d{4})/, '$1 $2 $3'),
        studioIds: i % 7 === 0 ? [studio.id, studios[(i + 1) % 3].id] : [studio.id],
        allergies: i === 1 ? 'lattice' : i === 9 ? 'penicillina' : undefined,
        medicalNotes: i === 0 ? 'Fumatore, 10 sigarette al giorno. Assume anticoagulanti: chiedere conferma della terapia.' : undefined,
        dentist: pick(['Dott. Verdi', 'Dott.ssa Neri', 'Dott. Sala']),
        orthodontist: i === 3 ? 'Dott.ssa Neri' : undefined,
      }),
    )
  }
  // Un omonimo, per vedere l'avviso.
  patients.push(await store.patients.save({ firstName: 'Marco', lastName: 'Rossi', birthDate: '1992-07-21', studioIds: [studios[1].id] }))

  // Appuntamenti: 26 settimane indietro, 3 avanti, nei giorni fissi di ogni studio.
  const startDay = addDays(startOfWeek(now), -26 * 7)
  const endDay = addDays(now, 21)
  for (let d = startDay; d <= endDay; d = addDays(d, 1)) {
    for (const s of studios.filter((x) => x.weekdays.includes(weekdayOf(d)))) {
      const n = 2 + Math.floor(r() * 4)
      let time = s.startTime!
      const pool = patients.filter((p) => p.studioIds.includes(s.id))
      const used = new Set<string>()
      for (let k = 0; k < n; k++) {
        const p = pick(pool)
        if (used.has(p.id)) continue
        used.add(p.id)
        const t = d === now && k === 0 ? tBy('Parodontale') : r() < 0.6 ? tBy('Igiene') : pick(treatments)
        const past = d < now
        const status = past ? (r() < 0.06 ? 'non_presentato' : r() < 0.04 ? 'annullato' : 'fatto') : 'previsto'
        const appt = await store.appointments.save({ date: d, time, durationMin: t.durationMin, studioId: s.id, patientId: p.id, treatmentTypeId: t.id, status })
        if (status === 'fatto') {
          const recallMonths = t.name === 'Parodontale' ? 3 : 6
          const [y, m] = d.split('-').map(Number)
          const tot = y * 12 + m - 1 + recallMonths
          await store.visits.save({
            patientId: p.id,
            appointmentId: appt.id,
            date: d,
            studioId: s.id,
            treatmentTypeId: t.id,
            notes: pick(NOTES),
            plaqueIndex: Math.round(10 + r() * 40),
            bleedingIndex: Math.round(r() * 30),
            perio: t.name === 'Parodontale' ? demoPerio(patients.indexOf(p), d) : undefined,
            nextTime: r() < 0.25 ? pick(['Ripetere il sondaggio', 'Controllare la sensibilità', 'Rivedere la tecnica con lo scovolino']) : undefined,
            nextRecall: `${Math.floor(tot / 12)}-${String((tot % 12) + 1).padStart(2, '0')}`,
          })
        }
        time = addMinutes(time, t.durationMin + 15)
      }
    }
  }
}

/**
 * Sondaggio dimostrativo: ogni paziente ha i suoi denti "deboli" (stessi a
 * ogni visita) e le tasche migliorano piano nel tempo, così il confronto
 * con la visita precedente mostra qualcosa di realistico.
 */
function demoPerio(patientIndex: number, date: string): PerioChart {
  const base = rng(1000 + patientIndex)
  const noise = rng(Number(date.replaceAll('-', '')) + patientIndex)
  const months = (Number(date.slice(0, 4)) - 2026) * 12 + Number(date.slice(5, 7))
  const heal = Math.max(0, 12 - months) * 0.25 // da gennaio a dicembre le tasche calano di ~3 mm
  const teeth: PerioChart['teeth'] = {}
  for (const tooth of [...UPPER, ...LOWER]) {
    const weak = base()
    if (tooth.endsWith('8') && weak < 0.6) {
      teeth[tooth] = { pd: Array(6).fill(null), bop: Array(6).fill(false), missing: true }
      continue
    }
    const severity = weak < 0.25 ? 3 + base() * 2 : 0
    const pd = Array.from({ length: 6 }, (_, i) => {
      const site = i === 1 || i === 4 ? 0 : severity // le tasche stanno sui siti interprossimali
      return Math.max(1, Math.min(10, Math.round(2 + site * (0.6 + base() * 0.4) + heal * (site ? 0.4 : 0) + (noise() - 0.5))))
    })
    teeth[tooth] = { pd, bop: pd.map((v) => v >= 4 && noise() < 0.6) }
  }
  return { teeth }
}
