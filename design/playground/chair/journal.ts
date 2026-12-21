export const groups = [
  'Osservazioni',
  'Prestazioni effettuate',
  'Indici e misure',
  'Riferito dal paziente',
  'Indicazioni fornite',
  'Da monitorare',
  'Prossima seduta',
  'Richiamo',
  'Solo personale',
  'Allegati',
] as const
export type Group = (typeof groups)[number]
export type Entry = {
  id: string
  time: string
  text: string
  group: Group
  source: string
  flag?: string
  original?: string
}
export const examples: [string, Group, string?][] = [
  ['Sensibilità al freddo settore inferiore.', 'Osservazioni'],
  ['Ricordarsi di controllare il 36.', 'Da monitorare'],
  ['Non utilizza lo scovolino.', 'Osservazioni', 'Fonte da confermare · operatore o paziente?'],
  ['Indice di placca diciotto per cento.', 'Indici e misure'],
  ['Richiamo tra quattro mesi.', 'Richiamo'],
  ['Controllare il tre… sei?', 'Da monitorare', 'Numero FDI incerto. Verifica senza dedurre il dente.'],
  ['Indice di placca ventotto per cento.', 'Indici e misure'],
]
export function entry(text: string, group: Group, source: string, time: string, flag?: string): Entry {
  return { id: crypto.randomUUID(), time, text, group, source, flag }
}
export function atTime(start: string, elapsed: number) {
  const [h, m] = (start || '10:15').split(':').map(Number)
  const total = h * 60 + m + Math.floor(elapsed / 60)
  return [Math.floor(total / 60) % 24, total % 60].map((n) => String(n).padStart(2, '0')).join(':')
}
export function sample(start: string) {
  return examples
    .slice(0, 5)
    .map(([text, group, flag], i) =>
      entry(text, group, 'Voce', atTime(start, [0, 100, 240, 480, 600][i]), flag),
    )
}
export function problems(rows: Entry[], row: Entry) {
  const issues = []
  if (row.flag) issues.push(row.flag)
  if (/[?]|forse|incert/i.test(row.text) && !row.flag) issues.push('Incertezza nel testo')
  const key = row.text.toLowerCase().match(/placca|sanguinamento|richiamo/)?.[0]
  if (key && rows.some((x) => x.id !== row.id && x.text.toLowerCase().includes(key) && x.text !== row.text))
    issues.push('Possibile discordanza · ' + key)
  if (rows.some((x) => x.id !== row.id && x.text === row.text)) issues.push('Possibile ripetizione')
  return issues.join(' · ')
}
