/**
 * In poltrona, Fase 4 — forma ESATTA del testo in chiaro del trasferimento (TransferPayload).
 * Modulo leggero (solo tipi e tabella dei titoli): lo usa il telefono prima di cifrare (via payload.ts) e la
 * pagina PC dopo aver decifrato, senza portarsi dietro il motore della Fase 3.
 */
import { CLINICAL_SECTIONS, SECTION_TITLES, type ClinicalSection } from '../domain/chair/organize/types'
import { TransferError, type TransferPayload } from './types'

const isClinical = (s: unknown): s is ClinicalSection => typeof s === 'string' && (CLINICAL_SECTIONS as readonly string[]).includes(s)
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const PAYLOAD_KEYS = ['kind', 'noteHash', 'noteVersion', 'patient', 'sections', 'sentAt', 'v', 'visitDate']
const exactKeys = (o: object, allowed: string[], required: string[]) => {
  const k = Object.keys(o)
  return k.every((x) => allowed.includes(x)) && required.every((x) => k.includes(x))
}

/**
 * Controlla la forma ESATTA del testo in chiaro (nessun campo in più, solo sezioni cliniche, titoli fissi) e lo
 * restituisce. Sul PC, dopo la decifratura: una nota con sezioni non cliniche o campi estranei si rifiuta
 * (`decifratura-fallita`, come un testo manomesso). Sul telefono, prima di cifrare: `nota-non-approvata`.
 */
export function validateTransferPayload(p: unknown, code: 'nota-non-approvata' | 'decifratura-fallita' = 'nota-non-approvata'): TransferPayload {
  const fail = (why: string): never => {
    throw new TransferError(code, `Nota non valida: ${why}.`)
  }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return fail('formato')
  const o = p as Record<string, unknown>
  if (!exactKeys(o, PAYLOAD_KEYS, PAYLOAD_KEYS)) fail('campi')
  if (o.v !== 1 || o.kind !== 'nota-approvata') fail('versione')
  const pt = o.patient as Record<string, unknown> | null
  if (!pt || typeof pt !== 'object' || !exactKeys(pt, ['initials', 'birthDate'], ['initials']) || typeof pt.initials !== 'string' || pt.initials.length > 12) fail('paziente')
  if (pt!.birthDate !== undefined && (typeof pt!.birthDate !== 'string' || !ISO_DATE.test(pt!.birthDate))) fail('data di nascita')
  if (typeof o.visitDate !== 'string' || typeof o.noteHash !== 'string' || typeof o.sentAt !== 'string') fail('metadati')
  if (typeof o.noteVersion !== 'number' || !Number.isInteger(o.noteVersion) || o.noteVersion < 1) fail('versione della nota')
  if (!Array.isArray(o.sections) || !o.sections.length) fail('sezioni')
  const seen = new Set<string>()
  for (const s of o.sections as unknown[]) {
    const x = s as Record<string, unknown> | null
    if (!x || typeof x !== 'object' || !exactKeys(x, ['section', 'title', 'lines'], ['section', 'title', 'lines'])) fail('sezione')
    if (!isClinical(x!.section) || seen.has(x!.section)) fail('sezione non clinica')
    seen.add(x!.section as string)
    if (x!.title !== SECTION_TITLES[x!.section as ClinicalSection]) fail('titolo')
    if (!Array.isArray(x!.lines) || !x!.lines.length || !x!.lines.every((l) => typeof l === 'string')) fail('righe')
  }
  return p as TransferPayload
}
