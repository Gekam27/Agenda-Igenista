import { matchPath } from 'react-router-dom'

export const APP_TITLE = 'Agenda Igienista'

/**
 * Titolo di ogni schermata, letto dai lettori di schermo e mostrato nella scheda del browser.
 * Mai nomi di pazienti: il titolo finisce nella cronologia del browser.
 * La prima voce che corrisponde vince.
 */
const TITLES: [string, string][] = [
  ['/', 'Oggi'],
  ['/giorno/:date', 'Giornale del giorno'],
  ['/agenda', 'Agenda'],
  ['/appuntamento/nuovo', 'Nuovo appuntamento'],
  ['/appuntamento/:id', 'Modifica appuntamento'],
  ['/pazienti', 'Pazienti'],
  ['/pazienti/nuovo', 'Nuovo paziente'],
  ['/pazienti/:id', 'Scheda paziente'],
  ['/pazienti/:id/vista', 'I tuoi progressi'],
  ['/pazienti/:id/modifica', 'Modifica paziente'],
  ['/pazienti/:id/visita', 'Note della seduta'],
  ['/pazienti/:id/visita/:visitId', 'Note della seduta'],
  ['/pazienti/:id/condividi', 'Condividi la scheda'],
  ['/pazienti/:id/consenso', 'Consenso e privacy'],
  ['/pazienti/:id/poltrona', 'In poltrona'],
  ['/privacy', 'Privacy e GDPR'],
  ['/studi', 'Studi'],
  ['/studi/nuovo', 'Nuovo studio'],
  ['/studi/:id', 'Modifica studio'],
  ['/trattamenti', 'Tipi di seduta'],
  ['/lavoro', 'Lavoro'],
  ['/lavoro/ecm', 'Crediti ECM'],
  ['/lavoro/scadenze', 'Scadenze'],
  ['/lavoro/documenti', 'Documenti'],
  ['/recap', 'Recap'],
  ['/richiami', 'Richiami'],
  ['/impostazioni', 'Impostazioni'],
  ['/prova/invia-pc', 'Prova: invia al PC'],
  ['/da-rivedere', 'Da rivedere'],
  ['/esporta-ai', 'Esporta per la tua AI'],
]

export function pageTitle(pathname: string, base = APP_TITLE): string {
  const hit = TITLES.find(([path]) => matchPath(path, pathname))
  return hit ? `${hit[1]} · ${base}` : base
}
