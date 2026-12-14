/**
 * Privacy dei dati che escono verso l'AI.
 *
 * Sempre anonimo (revisione di sicurezza, dicembre 2026: tolta la modalità
 * con i nomi): l'AI non vede nomi, codice fiscale, telefono, email, dentista
 * né data di nascita. Ogni paziente ha un codice stabile di 7 caratteri
 * (es. "P-7K2DX4M") ricavato dal suo id, e l'età al posto della data di nascita.
 * Dalle note libere si tolgono i nomi dei pazienti, numeri di telefono,
 * email e codici fiscali. La legenda codice → nome si vede solo in locale,
 * nella pagina di sblocco sul PC.
 *
 * Attenzione: nessun filtro automatico sulle note libere è perfetto.
 */
import { createHash } from 'node:crypto'
import type { Patient } from '../../src/data/types'

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** Lettere del codice: 7 caratteri base32 = 35 bit, così due pazienti non finiscono con lo stesso codice. */
export const CODE_LENGTH = 7

/** Codice stabile del paziente: sempre lo stesso, non reversibile senza i dati. */
export function patientCode(id: string): string {
  const h = createHash('sha256').update(`agenda-igienista:paziente:${id}`).digest()
  let out = ''
  for (let i = 0; i < CODE_LENGTH; i++) out += B32[h[i] & 31]
  return `P-${out}`
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Parole del nome da togliere dalle note (almeno 3 lettere, per non rovinare il testo). */
function nameWords(p: Pick<Patient, 'firstName' | 'lastName'>): string[] {
  return `${p.firstName ?? ''} ${p.lastName ?? ''}`
    .split(/[\s'’-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3)
}

export class Privacy {
  private byId = new Map<string, Patient>()
  private nameRe: RegExp | null = null

  constructor(patients: Patient[]) {
    const words = new Set<string>()
    for (const p of patients) {
      this.byId.set(p.id, p)
      // Si tolgono dalle note i nomi di TUTTI i pazienti
      // (una nota può citare un familiare che è anche paziente).
      for (const w of nameWords(p)) words.add(w)
    }
    if (words.size) {
      const alt = [...words].sort((a, b) => b.length - a.length).map(escapeRe).join('|')
      this.nameRe = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, 'giu')
    }
  }

  /** Come chiamare il paziente nel testo per l'AI. */
  label(p: Patient | undefined): string {
    if (!p) return 'paziente sconosciuto'
    return patientCode(p.id)
  }

  /** Pulisce un testo libero prima che esca verso l'AI. */
  text(s: string | undefined): string {
    if (!s) return ''
    let out = s
      // email
      .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, '[email]')
      // codice fiscale italiano
      .replace(/\b[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]\b/gi, '[codice fiscale]')
      // numeri di telefono (7+ cifre, con spazi, punti o trattini)
      .replace(/(?:\+\d{1,3}[\s.-]?)?(?:\d[\s.-]?){7,}\d/g, '[telefono]')
    if (this.nameRe) out = out.replace(this.nameRe, '[nome]')
    return out
  }

  /** Riconosce un paziente da codice o (in locale) da nome. */
  matches(p: Patient, query: string): boolean {
    const q = normalize(query)
    if (!q) return false
    if (normalize(patientCode(p.id)) === q || normalize(patientCode(p.id)).replace('-', '') === q.replace('-', '')) {
      return true
    }
    const full = normalize(`${p.firstName} ${p.lastName}`)
    const rev = normalize(`${p.lastName} ${p.firstName}`)
    return full.includes(q) || rev.includes(q)
  }
}

export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}
