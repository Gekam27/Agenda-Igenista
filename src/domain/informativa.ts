import { CONSENT_PURPOSES, type Consent, type ConsentPurpose, type Photo, type RecipientRole, type ShareRecord } from '../data/types'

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

/** L'ultimo consenso firmato, anche se revocato. Quelli precedenti sono solo storico. */
export function latestConsent(list: Consent[]): Consent | undefined {
  return [...list].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0]
}

/**
 * Il consenso in vigore: l'ultimo firmato, se non è stato revocato per intero.
 * Revocare l'ultimo non fa tornare validi i permessi dati prima.
 */
export function currentConsent(list: Consent[]): Consent | undefined {
  const last = latestConsent(list)
  return last?.revokedAt ? undefined : last
}

/** `assente` = mai chiesto (nessuna firma): non è un no. `negato` e `revocato` sono un no del paziente. */
export type ConsentState = 'dato' | 'negato' | 'revocato' | 'assente'

/** Quando una finalità è stata revocata, da sola o con tutto il consenso. */
export function revocationOf(c: Consent, purpose: ConsentPurpose): string | undefined {
  return [c.revokedAt, c.revoked?.[purpose]].filter((x) => !!x).sort()[0]
}

/** Stato del consenso per UNA finalità: le altre non contano. */
export function consentState(list: Consent[], purpose: ConsentPurpose): ConsentState {
  const last = latestConsent(list)
  if (!last) return 'assente'
  if (!last.choices[purpose]) return 'negato'
  return revocationOf(last, purpose) ? 'revocato' : 'dato'
}

export const isRefused = (s: ConsentState) => s === 'negato' || s === 'revocato'

/**
 * Consenso per mandare la scheda a questo destinatario. Il testo firmato parla solo del dentista e
 * dell'ortodontista: per chiunque altro un sì non basta, quindi vale come assente. Un no vale per tutti.
 */
export function shareState(list: Consent[], role: RecipientRole): ConsentState {
  const s = consentState(list, 'condivisione')
  return s === 'dato' && role === 'altro' ? 'assente' : s
}

/** Il consenso alle foto riguarda foto intraorali e radiografie, non i documenti. */
export const needsPhotoConsent = (p: Pick<Photo, 'kind'>) => p.kind !== 'documento'

/** Il paziente ha detto no a questa finalità dopo `since`, anche se poi ha firmato di nuovo sì? */
function refusedAfter(list: Consent[], purpose: ConsentPurpose, since: string): boolean {
  return list.some((c) => {
    const at = c.choices[purpose] ? revocationOf(c, purpose) : c.createdAt
    return !!at && Date.parse(at) >= Date.parse(since)
  })
}

/**
 * Un link già mandato va chiuso? Sì se il paziente ha negato o revocato la condivisione, oppure le
 * foto e il link ne contiene. Un nuovo sì firmato dopo non riapre i link di prima: se ne fa uno nuovo.
 * `photos` serve a riconoscere i documenti; una foto che non c'è più si considera una foto.
 */
export function linkMustClose(s: ShareRecord, consents: Consent[], photos: Pick<Photo, 'id' | 'kind'>[]): boolean {
  const refused = (p: ConsentPurpose) => isRefused(consentState(consents, p)) || refusedAfter(consents, p, s.createdAt)
  if (refused('condivisione')) return true
  const kinds = new Map(photos.map((p) => [p.id, p]))
  return s.photoIds.some((id) => needsPhotoConsent(kinds.get(id) ?? { kind: 'intraorale' })) && refused('foto')
}

const REFUSED_LABEL: Record<ConsentPurpose, { negato: string; revocato: string }> = {
  foto: { negato: 'foto negate', revocato: 'foto revocate' },
  condivisione: { negato: 'condivisione negata', revocato: 'condivisione revocata' },
  promemoria: { negato: 'promemoria negati', revocato: 'promemoria revocati' },
}

/** Le finalità non permesse da un consenso, in breve. Vuoto se sono tutte date. */
export function refusedPurposes(c: Consent): string {
  return CONSENT_PURPOSES.flatMap((p) => {
    const s = consentState([c], p)
    return s === 'negato' || s === 'revocato' ? [REFUSED_LABEL[p][s]] : []
  }).join(', ')
}
