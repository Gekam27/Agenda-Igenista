// Dati statici di fantasia. Nessuna lettura da archivi o servizi dell'app.
export const sample = {
  name: 'Sofia Bianchi',
  start: '09:00',
  duration: '45 min',
  treatment: 'Prima visita',
  note: 'La prossima seduta è prevista per giovedì. Verificare insieme le disponibilità di gennaio.',
  amount: '1.248,50 €',
  date: '14 dic',
} as const

export const families = ['Source Sans 3', 'IBM Plex Sans', 'Geist', 'Manrope'] as const
export const weights = [400, 500, 600, 700] as const

// Colori del laboratorio. Non modificano il tema dell'applicazione.
export const palette = {
  paper: ['#F7F6F0', '#141D1D', 'Fondo'],
  surface: ['#FFFFFF', '#1C2827', 'Piano di lavoro'],
  sunken: ['#EFEFE9', '#23312F', 'Piano secondario'],
  line: ['#DDE2DB', '#344441', 'Divisori'],
  secondary: ['#566461', '#AAB9B4', 'Testo secondario'],
  ink: ['#1C2928', '#EDF1EA', 'Testo principale'],
  petrol: ['#105653', '#90D4C9', 'Azione primaria'],
  onPetrol: ['#FFFFFF', '#102625', 'Testo su azione'],
  sage: ['#E1EAE0', '#293D35', 'Selezione'],
  caution: ['#784709', '#F1C780', 'Attenzione'],
  cautionBg: ['#F9EED6', '#3C301D', 'Fondo attenzione'],
  critical: ['#952E31', '#FFB5AE', 'Avviso clinico'],
  criticalBg: ['#FAE8E5', '#452527', 'Fondo avviso'],
} as const

export const colorGroups = {
  'Azione e selezione': ['petrol', 'onPetrol', 'sage'],
  'Carta, superfici e testo': ['paper', 'surface', 'sunken', 'line', 'secondary', 'ink'],
  'Avvisi': ['caution', 'cautionBg', 'critical', 'criticalBg'],
} as const satisfies Record<string, readonly (keyof typeof palette)[]>
