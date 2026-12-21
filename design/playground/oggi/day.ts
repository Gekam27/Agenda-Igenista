// Un solo copione per entrambe le proposte. Lunedì 14 dicembre 2026, ore 08:45.
export const studio = { name: 'Studio Porta Venezia', address: 'Via Melzo 18, Milano', number: 1 }
export const day = '2026-12-14'
const params = new URLSearchParams(location.search)
export const chairDay = params.get('oggi') === 'c' && !params.has('legacyChair')
export const now = chairDay ? '10:30' : '08:45'
export const owner = 'Giulia'

export type Visit = {
  id: string
  time: string
  duration: number
  name: string
  age?: number
  count: number
  treatment: string
  warning?: string
  last?: string
  note?: string
  memo?: string
  task?: string
  status?: 'fatto' | 'assente' | 'annullato'
}
export const today: Visit[] = [
  {
    id: 'marta',
    time: '09:00',
    duration: 60,
    name: 'Marta Bellini',
    age: 38,
    count: 6,
    treatment: 'Igiene professionale',
    warning: 'Allergia al lattice',
    last: '2026-06-11',
    note: 'Sensibilità agli incisivi inferiori. Preferisce pause brevi durante la seduta.',
    task: 'Guanti senza lattice',
  },
  {
    id: 'andrea',
    time: '10:00',
    duration: 45,
    name: 'Andrea Moretti',
    age: 52,
    count: 11,
    treatment: 'Mantenimento parodontale',
    last: '2026-09-10',
    note: 'Rivalutare il sanguinamento interprossimale e rivedere la tecnica di utilizzo degli scovolini.',
    task: 'Sonda e cartella parodontale',
  },
  {
    id: 'bianca',
    time: '11:00',
    duration: 60,
    name: 'Bianca Maria De Santis',
    age: 29,
    count: 0,
    treatment: 'Prima visita',
    task: 'Foto profilo e anamnesi',
  },
  {
    id: 'luca',
    time: '12:00',
    duration: 45,
    name: 'Luca Conti',
    age: 46,
    count: 4,
    treatment: 'Igiene professionale',
    last: '2026-06-16',
    note: 'Porta il bite per il controllo.',
  },
  {
    id: 'elena',
    time: '14:00',
    duration: 60,
    name: 'Elena Pellegrini',
    age: 41,
    count: 3,
    treatment: 'Sbiancamento domiciliare',
    last: '2026-11-18',
    note: 'Controllo delle mascherine.',
  },
  {
    id: 'pietro',
    time: '15:00',
    duration: 45,
    name: 'Pietro Colombo',
    age: 64,
    count: 9,
    treatment: 'Mantenimento implantare',
    last: '2026-08-21',
    warning: 'Allergia alla clorexidina',
  },
  {
    id: 'sara',
    time: '16:00',
    duration: 45,
    name: 'Sara Dalla Costa',
    age: 33,
    count: 5,
    treatment: 'Igiene professionale',
    last: '2026-06-19',
  },
  {
    id: 'marco',
    time: '17:00',
    duration: 60,
    name: 'Marco Rinaldi',
    age: 55,
    count: 7,
    treatment: 'Terapia parodontale di supporto',
    last: '2026-09-14',
  },
]
export const reminder = 'Rinnovo polizza RC'
export const tomorrow = today
  .slice(3, 7)
  .map((visit, index) => ({ ...visit, time: String(8 + index).padStart(2, '0') + ':30' }))

export function minutes(time: string) {
  const [h, m] = time.split(':').map(Number)
  return 60 * h + m
}
export function end(v: Visit) {
  const t = minutes(v.time) + v.duration
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0')
}
export function dateOf(offset: number) {
  return new Date(Date.UTC(2026, 11, 14 + offset, 12))
}
export function formatDate(date: Date, options: Intl.DateTimeFormatOptions) {
  return date.toLocaleDateString('it-IT', { ...options, timeZone: 'UTC' })
}
export function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
export const dateTitle = (offset: number) =>
  cap(formatDate(dateOf(offset), { weekday: 'long', day: 'numeric', month: 'long' }))
export const prior = (v: Visit) =>
  v.last ? formatDate(new Date(v.last), { day: 'numeric', month: 'long' }) : ''
