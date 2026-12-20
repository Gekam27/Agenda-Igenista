// Copione dimostrativo senza dati esterni. Orario bloccato alle 10:15.
export const today = '2026-12-16'
export const practices = ['Porta Venezia', 'Brera']
export const treatments = ['Mantenimento parodontale', 'Igiene professionale', 'Prima visita', 'Controllo']
export const kinds = ['Intraorale', 'Radiografia', 'Documento', 'Profilo']
export type Visit = {
  id: string
  date: string
  treatment: string
  studioId: string
  notes: string
  nextTime: string
  plaqueIndex?: number
  bleedingIndex?: number
  probing?: string
  nextRecall?: string
}
export type Booking = {
  id: string
  date: string
  time: string
  treatment: string
  studioId: string
  status: string
  durationMin: number
  notes?: string
}
export type Attachment = { id: string; kind: string; date: string; caption: string }
export type Patient = {
  id: string
  firstName: string
  lastName: string
  birthDate: string
  studioIds: string[]
  phone: string
  email: string
  dentist: string
  orthodontist: string
  taxCode: string
  allergies: string
  medicalNotes: string
  recallMonths: number
  archived: boolean
  visits: Visit[]
  appointments: Booking[]
  files: Attachment[]
  consent: boolean
  profile?: string
}
export const empty: Patient = {
  id: '',
  firstName: '',
  lastName: '',
  birthDate: '',
  studioIds: [],
  phone: '',
  email: '',
  dentist: '',
  orthodontist: '',
  taxCode: '',
  allergies: '',
  medicalNotes: '',
  recallMonths: 6,
  archived: false,
  visits: [],
  appointments: [],
  files: [],
  consent: false,
}
const dates = [
  '2026-09-10',
  '2026-06-11',
  '2026-03-19',
  '2025-12-12',
  '2025-09-11',
  '2025-06-12',
  '2025-03-14',
  '2024-12-13',
  '2024-09-18',
  '2024-06-12',
  '2024-03-08',
  '2023-12-15',
]
const notes = [
  'Sensibilità agli incisivi inferiori. Preferisce pause brevi durante la seduta.',
  'Rivista insieme la tecnica con lo scovolino. Registrate foto di controllo.',
  'Sondaggio aggiornato. Segnalata sensibilità al freddo.',
  'Prima seduta nel nuovo studio. Confronto con le fotografie precedenti.',
  'Aggiornate le note domiciliari.',
  'Controllo degli spazi interdentali.',
  'Raccolti gli indici e le immagini di confronto.',
  'Preferisce appuntamenti al mattino.',
  'Riviste le abitudini di igiene domiciliare.',
  'Fotografie delle arcate.',
  'Controllo e aggiornamento anamnesi.',
  'Prima visita e raccolta dei dati iniziali.',
]
export const records: Patient[] = [
  ['Marta', 'Bellini', '1988-03-05', '1'],
  ['Marta', 'Bellini', '1994-11-18', '2'],
  ['Pietro', 'Colombo', '1962-01-19', '2'],
  ['Luca', 'Conti', '', '1'],
  ['Sara', 'Dalla Costa', '1993-10-24', '2'],
  ['Bianca Maria Alessandra', 'De Santis Bernardi', '1997-04-14', '1'],
  ['Andrea', 'Moretti', '1974-02-23', '1'],
  ['Elena', 'Pellegrini', '1985-09-03', '2'],
  ['Marco', 'Rinaldi', '1971-07-26', '1'],
  ['Elisa', 'Riva', '1991-04-17', '2'],
  ['Anna', 'Sala', '1977-03-08', '1'],
  ['Anna', 'Sala', '1995-03-26', '1'],
  ['Enrico', 'Villa', '1981-12-01', '2'],
].map(([firstName, lastName, birthDate, studioId], i) => {
  const count = i === 0 ? 12 : i === 3 || i === 11 ? 0 : (i % 4) + 1
  const visits: Visit[] = dates
    .slice(0, count)
    .map((date, j) => ({
      id: 'v' + j,
      date,
      studioId,
      treatment: treatments[j === count - 1 ? 2 : j % 2],
      notes: notes[(j + i) % 12],
      nextTime: !i && !j ? 'Confrontare il sondaggio con quello di giugno.' : '',
      plaqueIndex: [18, 24, 28, 26, 32, 34, 39, 33, 40, 44, 41, 46][j],
      bleedingIndex: [9, 14, 16, 19, 21, 18, 24, 27, 26, 29, 25, 32][j],
      nextRecall: j === 0 && !i ? '2026-12' : '',
    }))
  const appointments: Booking[] = visits.map((v, j) => ({
    ...v,
    id: 'a' + j,
    time: '09:00',
    status: 'Fatto',
    durationMin: 60,
  }))
  if (!i)
    appointments.unshift(
      {
        id: 'next',
        date: today,
        time: '10:45',
        studioId,
        status: 'Previsto',
        durationMin: 60,
        treatment: treatments[0],
      },
      {
        id: 'miss',
        date: '2026-10-17',
        time: '14:30',
        studioId,
        status: 'Annullato',
        durationMin: 45,
        treatment: 'Controllo',
      },
    )
  return {
    ...empty,
    id: 'p' + i,
    firstName,
    lastName,
    birthDate,
    studioIds: i === 4 ? ['1', '2'] : [studioId],
    visits,
    appointments,
    phone: i === 3 ? '' : '000 000 ' + String(1000 + i),
    email: i === 3 ? '' : 'demo' + i + '@example.invalid',
    dentist: i === 3 ? '' : 'Dott.ssa I. Valli',
    allergies: i === 0 ? 'Lattice' : i === 2 ? 'Clorexidina' : '',
    medicalNotes: i === 0 ? 'Sensibilità al freddo riferita.' : i === 3 ? '' : 'Nessuna variazione riferita.',
    recallMonths: i ? 6 : 3,
    consent: !!count,
    files: Array.from({ length: !i ? 28 : count }, (_, j) => ({
      id: 'f' + j,
      kind: kinds[[0, 0, 1, 2][j % 4]],
      date: dates[Math.floor(j / 3)],
      caption: ['Arcata superiore', 'Arcata inferiore', 'Panoramica', 'Referto'][j % 4],
    })),
  }
})
export const dateText = (iso: string) => (iso ? iso.split('-').reverse().join('/') : 'Nascita non registrata')
export const format = (
  iso: string,
  opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
) => new Date(iso).toLocaleDateString('it-IT', { ...opts, timeZone: 'UTC' })
