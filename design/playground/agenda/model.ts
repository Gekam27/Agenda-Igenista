import { records } from '../patients/data'
export type Booking = {
  id: string
  date: string
  time: string
  durationMin: number
  patientId: string
  studioId: string
  treatmentTypeId: string
  status: string
  notes?: string
}
export const today = '2026-12-16'
export const studios = [
  { id: '1', name: 'Porta Venezia' },
  { id: '2', name: 'Brera' },
]
export const treatments = [
  'Igiene professionale',
  'Mantenimento parodontale',
  'Prima visita',
  'Sbiancamento',
].map((name, i) => ({ name, id: String(i), durationMin: [60, 60, 45, 90][i] }))
export const statuses: Record<string, string> = {
  previsto: 'Previsto',
  fatto: 'Fatto',
  annullato: 'Annullato',
  non_presentato: 'Non presentato',
}
export const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
const pad = (n: number) => String(n).padStart(2, '0')
export const clock = (n: number) => pad(Math.floor(n / 60)) + ':' + pad(n % 60)
export const shift = (d: string, n: number) =>
  new Date(Date.parse(d) + 86400000 * n).toISOString().slice(0, 10)
export const fixed = (d: string) => ['', '1', '2', '1', '2', '1', '', ''][new Date(d).getUTCDay()]
// Corrispondenza esplicita per ID, compresi i due omonimi Sala.
const shared: Record<number, number> = {
  0: 9,
  1: 6,
  2: 3,
  4: 0,
  5: 5,
  6: 2,
  7: 10,
  8: 12,
  15: 8,
  22: 4,
  25: 11,
}
export const people =
  'Elisa Riva|Andrea Moretti|Luca Conti|Silvia Galli|Marta Bellini|Bianca Maria De Santis|Pietro Colombo|Anna Sala|Enrico Villa|Lucia Rizzi|Chiara Costa|Carlo Ricci|Alba Neri|Miriam Ferri|Livia Serra|Marco Rinaldi|Alessia Marchetti|Nadia Greco|Paola Fontana|Dario Gatti|Edoardo Leoni|Bruno Serra|Sara Dalla Costa|Nicola Verdi|Diana Bassi|Anna Sala'
    .split('|')
    .map((name, i) => {
      const record = records[shared[i]]
      return {
        record,
        name: record ? record.firstName + ' ' + record.lastName : name,
        id: String(i),
        birth: record?.birthDate ?? 1970 + i + '-03-' + pad(i + 1),
        studioId: i < 9 || i > 20 ? '1' : '2',
        warning: i === 4 ? 'Allergia al lattice' : i === 6 ? 'Allergia alla clorexidina' : undefined,
      }
    })
// Data, ora e stati sono deterministici. Nessun accesso all’archivio.
export const bookings: Booking[] = []
const slots = [
  ['09:00', '10:15', '11:30', '14:00', '15:30', '16:45'],
  ['08:30', '10:00', '11:15', '13:30', '14:15', '16:30'],
  ['08:30', '09:30', '10:45', '12:00', '13:00', '14:30', '15:45', '17:00'],
  ['09:00', '10:30', '13:00', '14:15', '15:30'],
  ['08:30', '09:45', '11:00', '14:00', '16:00'],
]
const ids = [
  [21, 3, 7, 8, 1, 2],
  [9, 10, 11, 12, 13, 14],
  [0, 1, 4, 5, 8, 2, 6, 3],
  [15, 16, 17, 18, 19],
  [20, 22, 23, 24, 7],
]
slots.forEach((times, i) =>
  times.forEach((time, j) => {
    const date = shift(today, i - 2),
      patientId = String(ids[i][j]),
      id = i + '-' + j
    const treatmentTypeId = String(id === '2-2' ? 1 : id === '2-3' ? 2 : (i + j) % 3)
    bookings.push({
      id,
      date,
      time,
      patientId,
      studioId: fixed(date),
      treatmentTypeId,
      durationMin: ['1-0', '3-1', '4-3'].includes(id) ? 90 : 60,
      status:
        id === '2-4'
          ? 'annullato'
          : id === '1-2'
            ? 'non_presentato'
            : date < today || id === '2-0'
              ? 'fatto'
              : 'previsto',
      notes: id === '2-2' ? 'Preferisce pause brevi durante la seduta.' : undefined,
    })
  }),
)

// Scenario di carico separato dalla giornata del confronto prima/dopo.
export const dense = new URLSearchParams(location.search).get('scenario') === 'dense'
if (dense) {
  studios.push({ id: '3', name: 'Navigli' }, { id: '4', name: 'Isola' }, { id: '5', name: 'Porta Romana' })
  people[5].name = 'Bianca Maria Alessandra De Santis Bernardi'
  const times = [
    '08:00',
    '08:15',
    '08:30',
    '08:45',
    '09:00',
    '09:30',
    '10:00',
    '10:15',
    '10:30',
    '11:30',
    '12:00',
    '12:15',
    '13:30',
    '14:00',
    '14:15',
    '15:00',
    '15:30',
    '16:00',
    '16:30',
    '17:00',
  ]
  const durations = [15, 15, 15, 15, 30, 30, 60, 45, 45, 30, 15, 15, 30, 60, 30, 30, 30, 30, 30, 60]
  const ids = [0, 1, 7, 3, 5, 8, 4, 6, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 25]
  const start = bookings.findIndex((b) => b.date === today)
  bookings.splice(
    start,
    bookings.filter((b) => b.date === today).length,
    ...times.map((time, i) => ({
      id: 'stress-' + i,
      date: today,
      time,
      durationMin: durations[i],
      patientId: String(ids[i]),
      studioId: String(1 + Math.floor(i / 4)),
      treatmentTypeId: durations[i] === 15 ? '4' : String(i % 3),
      status: i < 4 ? 'fatto' : 'previsto',
    })),
  )
  treatments.push({ id: '4', name: 'Controllo breve', durationMin: 15 })
}
