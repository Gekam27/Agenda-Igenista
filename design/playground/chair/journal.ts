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

// Scenario di carico sintetico. Le verifiche sono scritte nel copione, non dedotte da un modello.
export function busy(start: string): Entry[] {
  const script: [string, Group, string?, string?][] = [
    ['Riferisce sensibilità al freddo nel settore inferiore.', 'Riferito dal paziente'],
    ['Nessun dolore spontaneo riferito.', 'Riferito dal paziente'],
    examples[2],
    ['Usa lo spazzolino elettrico.', 'Riferito dal paziente'],
    examples[5],
    ['Fotografie iniziali acquisite.', 'Prestazioni effettuate', undefined, 'Testo'],
    ['Depositi nel settore anteriore inferiore.', 'Osservazioni'],
    examples[3],
    ['Preferisce pause brevi.', 'Solo personale', undefined, 'Testo'],
    ['Contatti interprossimali stretti nel settore superiore.', 'Osservazioni'],
    ['Foto di controllo acquisite.', 'Prestazioni effettuate'],
    ['Sanguinamento 9%.', 'Indici e misure', undefined, 'Misura'],
    ['Igiene professionale eseguita.', 'Prestazioni effettuate'],
    ['Riferisce fastidio solo al passaggio del filo.', 'Riferito dal paziente', undefined, 'Voce online'],
    examples[6],
    [
      'Correzione: il secondo valore era della volta scorsa.',
      'Osservazioni',
      'Correzione proposta · verifica a quale valore si riferisce.',
    ],
    ['Dimostrato l’uso dello scovolino.', 'Indicazioni fornite'],
    ['Ripetuta insieme la tecnica con il filo.', 'Indicazioni fornite'],
    ['Forse fastidio anche a destra.', 'Osservazioni'],
    ['Non riferisce fastidio al termine della seduta.', 'Riferito dal paziente'],
    ['Confrontare le fotografie alla prossima visita.', 'Prossima seduta'],
    ['Preferisce essere contattata nel pomeriggio.', 'Solo personale', undefined, 'Testo'],
    ['Foto di controllo acquisite.', 'Prestazioni effettuate'],
    examples[4],
    ['Rivedere la tecnica domiciliare nella prossima seduta.', 'Prossima seduta'],
  ]
  return script.map(([text, group, flag, source], i) =>
    entry(text, group, source ?? 'Voce', atTime(start, i * 110), flag),
  )
}
