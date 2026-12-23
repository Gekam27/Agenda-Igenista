/**
 * Come nasce un conflitto (versione persa da conservare), in un posto solo: lo usano la
 * sincronizzazione (versioni parallele) e i salvataggi (versione arrivata mentre un modulo era aperto).
 */
import type { StoredConflict } from './dexieStore'

/** Id uguale su ogni dispositivo che rileva lo stesso conflitto: niente doppioni. Dipende solo dalla versione persa. */
export async function conflictId(tbl: string, id: string, lostVer: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`conflict:${tbl}:${id}:${lostVer}`)))
  h[6] = (h[6] & 0x0f) | 0x50
  h[8] = (h[8] & 0x3f) | 0x80
  const x = [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`
}

export interface ConflictDraft {
  kind: StoredConflict['kind']
  lostAt: string
  lostVer?: string
  winnerVer?: string
  /** La riga persa così com'era (image e thumb si tolgono qui). */
  lostRow?: Record<string, unknown>
  /** Foto/documenti: il file della versione persa si conserva col conflitto. */
  file?: boolean
  /** Paziente del dato (se la versione persa non c'è, es. cancellazione persa). */
  patientId?: string
  unsentEdit?: boolean
}

export async function conflictRecord(tbl: string, recordId: string, c: ConflictDraft): Promise<StoredConflict> {
  // Versione senza discendenza (app vecchia): la si riconosce dall'ora, uguale ovunque.
  const lostVer = c.lostVer ?? `senza-versione:${c.lostAt}`
  const { image: _i, thumb: _t, ...lostRow } = c.lostRow ?? {}
  const patientId = tbl === 'patients' ? recordId : typeof lostRow.patientId === 'string' ? lostRow.patientId : c.patientId
  const rec: StoredConflict = {
    id: await conflictId(tbl, recordId, lostVer),
    // Ora fissa per quella versione persa, uguale su ogni dispositivo: una risoluzione
    // (nextStamp) è sempre più recente di qualunque nuova rilevazione dello stesso conflitto.
    createdAt: c.lostAt,
    updatedAt: c.lostAt,
    tbl,
    recordId,
    kind: c.kind,
    status: 'open',
    lostAt: c.lostAt,
    lostVer,
    ...(c.winnerVer ? { winnerVer: c.winnerVer } : {}),
    ...(c.lostRow ? { lostRow } : {}),
    ...(patientId ? { patientId } : {}),
    ...(c.file ? { file: true } : {}),
    ...(c.unsentEdit ? { unsentEdit: true } : {}),
  }
  return JSON.parse(JSON.stringify(rec)) as StoredConflict
}
