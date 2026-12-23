import type { Consent } from '../data/types'

/** Cambia quando cambia il testo: ogni consenso salva la versione e il testo firmato. */
export const INFORMATIVA_VERSION = '2026-12'

/**
 * Informativa breve (artt. 13 e 9 GDPR) per i dati raccolti dall'igienista.
 * È un modello: va fatta rivedere a chi segue la privacy dello studio.
 */
export function informativaText(controller: string): string {
  const titolare = controller.trim() || '[titolare del trattamento]'
  return [
    `Titolare del trattamento: ${titolare}.`,
    'Quali dati: nome, data di nascita, contatti, dati sulla salute della bocca (visite, indici, sondaggio parodontale), eventuali foto e radiografie.',
    'Perché: per eseguire le sedute di igiene orale e seguire nel tempo la salute della bocca (base giuridica: cura, art. 9.2.h GDPR).',
    'Come: i dati sono conservati cifrati sul telefono del titolare, protetti da frase segreta. Non vengono venduti né usati per pubblicità.',
    'A chi: solo al suo dentista o ortodontista, e solo se lei lo consente qui sotto. Ogni invio viene registrato.',
    'Per quanto: fino a 10 anni dall’ultima visita, poi la scheda viene rivista e cancellata.',
    'I suoi diritti: può chiedere di vedere, correggere, ricevere in copia o cancellare i suoi dati, revocare i consensi facoltativi in qualsiasi momento e presentare reclamo al Garante per la protezione dei dati personali (garanteprivacy.it).',
  ].join('\n')
}

export const CHOICE_LABEL: Record<keyof Consent['choices'], string> = {
  cura: 'Trattamento dei dati sanitari per le sedute di igiene (necessario)',
  foto: 'Foto intraorali e radiografie nella scheda',
  condivisione: 'Invio della scheda al mio dentista o ortodontista',
  promemoria: 'Promemoria dei richiami via telefono o WhatsApp',
}

/**
 * Il consenso in vigore: l'ultimo firmato, se non è stato revocato. Quelli precedenti sono solo storico:
 * revocare l'ultimo non fa tornare validi i permessi dati prima.
 */
export function currentConsent(list: Consent[]): Consent | undefined {
  const last = [...list].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0]
  return last?.revokedAt ? undefined : last
}
