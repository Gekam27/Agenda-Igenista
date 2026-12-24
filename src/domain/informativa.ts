import type { DataStore } from '../data/store'
import { CONSENT_PURPOSES, type Consent, type ConsentPurpose, type Photo, type PhotoKind, type RecipientRole, type ShareRecord } from '../data/types'

/** Cambia quando cambia il testo: ogni consenso salva la versione e il testo firmato. */
export const INFORMATIVA_VERSION = '2026-12.2'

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
    'Copie di sicurezza: quando il titolare ripristina o sostituisce i dati dell’app, sul dispositivo resta una copia cifrata di quelli di prima, per rimediare a un errore. Dura 30 giorni e viene cancellata alla prima apertura dell’app dopo la scadenza. Se lei chiede di cancellare i suoi dati, vengono tolti anche da queste copie.',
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
  const signed = list.filter((c) => !c.revokes)
  const replaced = new Set(signed.flatMap((c) => c.follows ?? []))
  const byTime = (a: Consent, b: Consent) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
  // Prima ciò che si sapeva firmando, poi l'ora: con un orologio avanti un vecchio sì non scavalca un no nuovo.
  return signed.filter((c) => !replaced.has(c.id)).sort(byTime)[0] ?? signed.sort(byTime)[0]
}

/** La revoca `r` riguarda la firma `c`? Sì se è venuta dopo, anche su un dispositivo che quella firma non l'aveva. */
function revokesConsent(r: Consent, c: Consent): boolean {
  if (c.follows?.includes(r.id)) return false
  return !!r.follows?.includes(c.id) || r.createdAt >= c.createdAt
}

/** Quando una finalità (o tutto) è stata revocata dopo l'ultima firma. */
export function revokedSince(list: Consent[], what: ConsentPurpose | 'tutto'): string | undefined {
  const last = latestConsent(list)
  if (!last) return undefined
  return list
    .flatMap((c) => {
      if (c.revokes) return (c.revokes === 'tutto' || (what !== 'tutto' && c.revokes.includes(what))) && revokesConsent(c, last) ? [c.createdAt] : []
      return c.revokedAt && (c.id === last.id || c.revokedAt >= last.createdAt) ? [c.revokedAt] : []
    })
    .sort()[0]
}

/**
 * Il consenso in vigore: l'ultimo firmato, se non è stato revocato per intero.
 * Revocare l'ultimo non fa tornare validi i permessi dati prima.
 */
export function currentConsent(list: Consent[]): Consent | undefined {
  return revokedSince(list, 'tutto') ? undefined : latestConsent(list)
}

/** `assente` = mai chiesto (nessuna firma): non è un no. `negato` e `revocato` sono un no del paziente. */
export type ConsentState = 'dato' | 'negato' | 'revocato' | 'assente'

/** Stato del consenso per UNA finalità: le altre non contano. */
export function consentState(list: Consent[], purpose: ConsentPurpose): ConsentState {
  const last = latestConsent(list)
  if (!last) return 'assente'
  if (!last.choices[purpose]) return 'negato'
  return revokedSince(list, purpose) ? 'revocato' : 'dato'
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

/*
 * Usi clinici e usi facoltativi. Un no blocca solo l'uso facoltativo che il paziente ha rifiutato;
 * il consenso assente non è un no e non blocca. Tabella completa: docs/PAZIENTI-E-CARTELLE.md.
 */

/** Il no alle foto blocca foto intraorali, radiografie (nominate nel testo firmato) e foto profilo. I documenti clinici no. */
export const photoBlocked = (list: Consent[], kind: PhotoKind) => needsPhotoConsent({ kind }) && isRefused(consentState(list, 'foto'))

/** Il no ai promemoria blocca telefonata e messaggio di richiamo. Scadenza del richiamo, appuntamenti e telefono in scheda restano. */
export const remindersBlocked = (list: Consent[]) => isRefused(consentState(list, 'promemoria'))

/** Da chiamare subito prima di salvare: il no può essere arrivato da un altro dispositivo a pagina aperta. */
export async function assertPhotoAllowed(store: Pick<DataStore, 'consents'>, patientId: string, ...kinds: PhotoKind[]): Promise<void> {
  if (!kinds.some((kind) => needsPhotoConsent({ kind }))) return // i documenti clinici non dipendono da questo consenso
  const list = await store.consents.byPatient(patientId)
  if (kinds.some((k) => photoBlocked(list, k)))
    throw new Error(`Il consenso alle foto è ${consentState(list, 'foto')}: si possono aggiungere solo documenti.`)
}

/** Il paziente ha detto un no di cui chi ha mandato il link non sapeva, anche se poi ha firmato di nuovo sì? */
function refusedUnseen(list: Consent[], purpose: ConsentPurpose, s: ShareRecord): boolean {
  const after = (iso: string) => Date.parse(iso) >= Date.parse(s.createdAt)
  const seen = s.consentsSeen && new Set(s.consentsSeen.flatMap((id) => [id, ...(list.find((c) => c.id === id)?.follows ?? [])]))
  return list.some((c) => {
    if (c.revokedAt && after(c.revokedAt)) return true
    const no = c.revokes ? c.revokes === 'tutto' || c.revokes.includes(purpose) : !c.choices[purpose]
    return no && (seen ? !seen.has(c.id) : after(c.createdAt))
  })
}

/**
 * Un link già mandato va chiuso? Sì se il paziente ha negato o revocato la condivisione, oppure le
 * foto e il link ne contiene. Un nuovo sì firmato dopo non riapre i link di prima: se ne fa uno nuovo.
 * `photos` serve a riconoscere i documenti; una foto che non c'è più si considera una foto.
 */
export function linkMustClose(s: ShareRecord, consents: Consent[], photos: Pick<Photo, 'id' | 'kind'>[]): boolean {
  const refused = (p: ConsentPurpose) => isRefused(consentState(consents, p)) || refusedUnseen(consents, p, s)
  if (refused('condivisione')) return true
  const kinds = new Map(photos.map((p) => [p.id, p]))
  return s.photoIds.some((id) => needsPhotoConsent(kinds.get(id) ?? { kind: 'intraorale' })) && refused('foto')
}

/** Le revoche fatte quando `c` era l'ultimo consenso firmato (per la sua copia in PDF). */
export function revocationsOf(list: Consent[], c: Consent): Consent[] {
  return list.filter((r) => r.revokes && latestConsent(list.filter((x) => r.follows?.includes(x.id)))?.id === c.id)
}

/**
 * La riga da salvare per una revoca. Le scelte revocate sono messe a no anche in `choices`: le versioni
 * vecchie dell'app, che non conoscono `revokes`, la leggono come un nuovo consenso con quel no.
 */
export function revocationDraft(list: Consent[], what: ConsentPurpose | 'tutto', date: string): Omit<Consent, 'id' | 'createdAt' | 'updatedAt'> {
  const last = latestConsent(list)
  if (!last) throw new Error('Non c’è un consenso da revocare.')
  const keep = (p: ConsentPurpose) => what !== 'tutto' && what !== p && consentState(list, p) === 'dato'
  return {
    patientId: last.patientId,
    date,
    textVersion: last.textVersion,
    text: `Revoca del consenso: ${what === 'tutto' ? 'tutte le finalità' : CHOICE_LABEL[what]}.`,
    controller: last.controller,
    signerName: last.signerName,
    signerRole: last.signerRole,
    choices: { cura: true, foto: keep('foto'), condivisione: keep('condivisione'), promemoria: keep('promemoria') },
    signature: '',
    revokes: what === 'tutto' ? 'tutto' : [what],
    follows: list.map((c) => c.id),
  }
}

const REFUSED_LABEL: Record<ConsentPurpose, { negato: string; revocato: string }> = {
  foto: { negato: 'foto negate', revocato: 'foto revocate' },
  condivisione: { negato: 'condivisione negata', revocato: 'condivisione revocata' },
  promemoria: { negato: 'promemoria negati', revocato: 'promemoria revocati' },
}

/** Le finalità non permesse adesso, in breve. Vuoto se sono tutte date o se non c'è nessuna firma. */
export function refusedPurposes(list: Consent[]): string {
  return CONSENT_PURPOSES.flatMap((p) => {
    const s = consentState(list, p)
    return s === 'negato' || s === 'revocato' ? [REFUSED_LABEL[p][s]] : []
  }).join(', ')
}
