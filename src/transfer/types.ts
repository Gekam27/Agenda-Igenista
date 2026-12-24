/**
 * In poltrona, Fase 4 — trasferimento telefono → PC (modalità A, QR monouso).
 *
 * Contratto: docs/in-poltrona/FASE4-CONTRATTO.md. Cartella senza JSX e senza DOM (solo WebCrypto/fetch).
 * Regola principale: il PC riceve SOLO la nota approvata (`Visit.approvedNote`), mai sedute, bozze o appunti
 * "Solo personale".
 */
import type { ClinicalSection } from '../data/types'

export type { ClinicalSection } from '../data/types'

export const INVITE_PREFIX = 'AIP1.'
/** Validità del QR mostrato dal PC (poi si rigenera con chiavi nuove). */
export const INVITE_TTL_MS = 120_000
/** Durata massima della sessione in modalità A. */
export const SESSION_TTL_MS = 600_000
/** Tempo per cui la nota resta in memoria/visibile sul PC dal suo arrivo. */
export const PC_NOTE_TTL_MS = 300_000
/** Limite del testo cifrato (come la SQL). */
export const MAX_CIPHERTEXT = 65_536
/** Intervallo di polling del PC. */
export const PC_POLL_MS = 2_000
/** Lunghezza massima dell'etichetta della postazione, in byte UTF-8. */
export const MAX_LABEL_BYTES = 24

export interface PcInvite {
  sessionId: string
  /** Chiave pubblica P-256 del PC, non compressa (65 byte). */
  pcPub: Uint8Array
  /** Primi 16 byte di SHA-256(pcSecret). */
  secretHash: Uint8Array
  label: string
  /** ms epoch. Sul telefono: momento della lettura + INVITE_TTL_MS (il QR non porta l'ora). */
  expiresAt: number
}

export type TransferErrorCode =
  | 'qr-non-valido'
  | 'qr-scaduto'
  | 'sessione-scaduta'
  | 'sessione-revocata'
  | 'rete-assente'
  | 'non-autenticato'
  | 'cloud-non-configurato'
  | 'nota-non-approvata'
  | 'nota-cambiata'
  | 'codice-non-confermato'
  | 'gia-inviata'
  | 'nessuna-sezione'
  | 'troppe-postazioni'
  | 'troppo-grande'
  | 'decifratura-fallita'
  | 'servizio-non-attivo'
  | 'errore-server'

/** Messaggi brevi e comprensibili per ogni codice (UI di prova). */
export const TRANSFER_ERROR_MESSAGES: Readonly<Record<TransferErrorCode, string>> = {
  'qr-non-valido': 'Il codice QR non è un invito valido della postazione.',
  'qr-scaduto': 'Il codice QR è scaduto: aggiorna la pagina sul PC.',
  'sessione-scaduta': 'Il collegamento è scaduto: ricomincia dal PC.',
  'sessione-revocata': 'Il collegamento è stato chiuso.',
  'rete-assente': 'Nessuna connessione: controlla la rete e riprova.',
  'non-autenticato': 'Serve l’accesso al cloud (con il secondo fattore) su questo telefono.',
  'cloud-non-configurato': 'Il cloud non è configurato in questa versione.',
  'nota-non-approvata': 'La nota di questa visita non è approvata.',
  'nota-cambiata': 'Le note sono cambiate dopo l’approvazione: riapprova prima di inviare.',
  'codice-non-confermato': 'Conferma prima che sul PC compaia lo stesso codice.',
  'gia-inviata': 'La nota è già stata inviata con questo collegamento.',
  'nessuna-sezione': 'Nessuna sezione selezionata.',
  'troppe-postazioni': 'Troppe postazioni collegate: chiudine una e riprova.',
  'troppo-grande': 'La nota è troppo grande per il trasferimento.',
  'decifratura-fallita': 'La nota ricevuta non si può aprire: ricomincia dal telefono.',
  'servizio-non-attivo': 'Il trasferimento al PC non è ancora attivo sul server di questo account (manca la migrazione 0015).',
  'errore-server': 'Errore del server: riprova tra poco.',
}

export class TransferError extends Error {
  readonly code: TransferErrorCode
  constructor(code: TransferErrorCode, message?: string) {
    super(message ?? TRANSFER_ERROR_MESSAGES[code])
    this.name = 'TransferError'
    this.code = code
  }
}

export const isTransferError = (e: unknown): e is TransferError => e instanceof TransferError

/** Converte un errore qualsiasi in TransferError (rete → rete-assente, il resto → errore-server). */
export function asTransferError(e: unknown): TransferError {
  if (e instanceof TransferError) return e
  if (e instanceof TypeError || (e instanceof Error && /fetch|network|offline/i.test(e.message))) return new TransferError('rete-assente')
  return new TransferError('errore-server')
}

/** Testo in chiaro che viene cifrato. Costruito SOLO da Visit.approvedNote (mai da sedute, bozze, appunti). */
export interface TransferPayload {
  v: 1
  kind: 'nota-approvata'
  /** Per confrontare con la cartella aperta sul PC. */
  patient: { initials: string; birthDate?: string }
  visitDate: string
  noteVersion: number
  /** ApprovedNote.hash */
  noteHash: string
  sections: { section: ClinicalSection; title: string; lines: string[] }[]
  sentAt: string
}

/** Stati visti dal telefono. `ritirata` = il PC ha scaricato e decifrato: NON significa "letta". */
export type PhoneState =
  | 'pronto'
  | 'abbinamento'
  | 'abbinato'
  | 'confermato'
  | 'invio'
  | 'inviata'
  | 'ritirata'
  | 'scaduta'
  | 'revocata'
  | 'errore'

/** Stati visti dal PC. */
export type PcState = 'invito' | 'abbinato' | 'nota-pronta' | 'nota-mostrata' | 'chiusa' | 'scaduta' | 'revocata' | 'errore'
