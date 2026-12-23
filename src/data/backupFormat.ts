/**
 * Lettura a pezzi di un file .agenda (stesso formato di sempre: un JSON con i dati cifrati in base64).
 *
 * Con un anno di foto il file supera le centinaia di MB: `JSON.parse(await file.text())` tiene in memoria
 * più copie intere e oltre i 512 MB di testo su Chrome non funziona proprio. Qui non esiste mai una
 * stringa grande quanto il file.
 */
import { fromB64Url, PAYLOAD_PREFIX } from './crypto/crypto'
import type { BackupFile } from './types'

/** Un backup aperto a metà: intestazione letta, contenuto ancora cifrato. */
export interface SealedBackup {
  head: Omit<BackupFile, 'data'>
  sealed: Uint8Array<ArrayBuffer>
}

export class NotABackupError extends Error {
  constructor() {
    super('Il file non è un backup valido di Agenda Igienista.')
    this.name = 'NotABackupError'
  }
}

export class DamagedBackupError extends Error {
  constructor() {
    super('Il backup è danneggiato o incompleto: nessun dato è stato modificato.')
    this.name = 'DamagedBackupError'
  }
}

function checkHead(file: unknown): asserts file is Omit<BackupFile, 'data'> {
  const f = file as Partial<BackupFile> | null | undefined
  if (f?.app !== 'agenda-igienista' || f.format !== 'agenda-backup' || f.version !== 1) throw new NotABackupError()
  const rec = f.vault as { dekByPassphrase?: unknown; dekByRecovery?: unknown } | undefined
  if (typeof f.exportedAt !== 'string' || typeof rec?.dekByPassphrase !== 'string' || typeof rec.dekByRecovery !== 'string') throw new DamagedBackupError()
}

function fromObject(file: BackupFile): SealedBackup {
  checkHead(file)
  if (typeof file.data !== 'string' || !file.data.startsWith(PAYLOAD_PREFIX)) throw new DamagedBackupError()
  const { data, ...head } = file
  try {
    return { head, sealed: fromB64Url(data.slice(PAYLOAD_PREFIX.length)) }
  } catch {
    throw new DamagedBackupError()
  }
}

/** Testo di un pezzo di file. Il file può essere sano ma non leggibile adesso (es. non ancora scaricato da iCloud). */
async function textOf(b: Blob): Promise<string> {
  try {
    return await b.text()
  } catch {
    throw new Error('Il file di backup non si riesce a leggere: se è su iCloud o Google Drive scaricalo prima sul dispositivo, poi riprova.')
  }
}

/** Dove comincia il contenuto: l'app scrive sempre `data` per ultimo. */
const MARK = `,"data":"${PAYLOAD_PREFIX}`
/** Multiplo di 4 caratteri base64. */
const STEP = 4 * 1024 * 1024

/** Legge il file scelto (o un backup già aperto come oggetto) senza decifrarlo. */
export async function readBackup(source: BackupFile | Blob): Promise<SealedBackup> {
  if (!(source instanceof Blob)) return fromObject(source)
  const start = await textOf(source.slice(0, 64 * 1024))
  const at = start.indexOf(MARK)
  if (at < 0) {
    // Riscritto da un altro programma (spazi, ordine diverso): lettura normale.
    const all = await textOf(source)
    let file: BackupFile
    try {
      file = JSON.parse(all) as BackupFile
    } catch {
      throw start.includes('"agenda-backup"') ? new DamagedBackupError() : new NotABackupError()
    }
    return fromObject(file)
  }
  let head: unknown
  try {
    head = JSON.parse(`${start.slice(0, at)}}`)
  } catch {
    throw new NotABackupError()
  }
  checkHead(head)
  // L'intestazione è tutta ASCII: posizione nel testo = posizione nei byte.
  const from = at + MARK.length
  const tail = /"\s*\}\s*$/.exec(await textOf(source.slice(Math.max(from, source.size - 64))))
  if (!tail) throw new DamagedBackupError()
  const to = source.size - tail[0].length
  const sealed = new Uint8Array(Math.floor(((to - from) * 3) / 4))
  let n = 0
  for (let i = from; i < to; i += STEP) {
    const text = await textOf(source.slice(i, Math.min(i + STEP, to)))
    try {
      const part = fromB64Url(text)
      sealed.set(part, n)
      n += part.length
    } catch {
      throw new DamagedBackupError()
    }
  }
  if (n !== sealed.length) throw new DamagedBackupError()
  return { head, sealed }
}

const QUOTE = 0x22
const BACKSLASH = 0x5c

/**
 * Scorre `{"tabella":[{riga},{riga}],…}` e consegna una riga alla volta. Accetta qualunque JSON con questa
 * forma; se la forma è un'altra lancia un errore.
 */
export function eachBackupRow(json: Uint8Array, onTable: (table: string) => void, onRow: (table: string, row: unknown) => void): void {
  const dec = new TextDecoder()
  const bad = () => new Error('Contenuto del backup non valido.')
  let i = 0
  const skip = () => {
    while (json[i] === 0x20 || json[i] === 0x0a || json[i] === 0x0d || json[i] === 0x09) i++
  }
  /** `i` sulla virgoletta iniziale → subito dopo quella finale. */
  const string = () => {
    for (;;) {
      const q = json.indexOf(QUOTE, i + 1)
      if (q < 0) throw bad()
      let b = q
      while (json[b - 1] === BACKSLASH) b--
      i = q
      if ((q - b) % 2 === 0) {
        i++
        return
      }
    }
  }
  const expect = (c: string) => {
    skip()
    if (json[i] !== c.charCodeAt(0)) throw bad()
    i++
  }
  /** Dopo un elemento: true se ne segue un altro, false se si chiude con `end`. */
  const more = (end: string) => {
    skip()
    const c = json[i++]
    if (c === 0x2c) return true
    if (c === end.charCodeAt(0)) return false
    throw bad()
  }
  const empty = (end: string) => {
    skip()
    if (json[i] !== end.charCodeAt(0)) return false
    i++
    return true
  }
  expect('{')
  if (!empty('}')) {
    do {
      skip()
      const k = i
      if (json[i] !== QUOTE) throw bad()
      string()
      const table = JSON.parse(dec.decode(json.subarray(k, i))) as string
      onTable(table)
      expect(':')
      expect('[')
      if (empty(']')) continue
      do {
        skip()
        const s = i
        if (json[i] !== 0x7b) throw bad()
        let depth = 0
        do {
          const c = json[i]
          if (c === undefined) throw bad()
          if (c === QUOTE) {
            string()
            continue
          }
          if (c === 0x7b || c === 0x5b) depth++
          else if (c === 0x7d || c === 0x5d) depth--
          i++
        } while (depth > 0)
        onRow(table, JSON.parse(dec.decode(json.subarray(s, i))))
      } while (more(']'))
    } while (more('}'))
  }
  skip()
  if (i !== json.length) throw bad()
}
