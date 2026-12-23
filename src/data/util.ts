/** Normalizza un testo per la ricerca: minuscolo, senza accenti, spazi compattati. Tiene le lettere di ogni alfabeto. */
export function normalize(s: string | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  // Fallback per ambienti senza randomUUID (contesti non sicuri).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

export function nowIso(): string {
  return new Date().toISOString()
}

/**
 * Ora per una nuova versione di un record: adesso, ma sempre almeno 1 ms dopo
 * la versione che si sta modificando o cancellando (`prev`).
 *
 * Senza questo, su un telefono con l'orologio indietro una modifica fatta DOPO
 * aver visto la versione di un telefono con l'orologio avanti risulterebbe "più
 * vecchia": il server la rifiuterebbe in silenzio (vince il più recente) e i
 * telefoni resterebbero diversi per sempre. Così una modifica vince sempre sulla
 * versione da cui parte.
 */
export function nextStamp(prev?: string, now = nowIso()): string {
  const p = prev ? Date.parse(prev) : NaN
  if (!Number.isFinite(p) || Date.parse(now) > p) return now
  return new Date(p + 1).toISOString()
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) {
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  }
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(bin)}`
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64] = dataUrl.split(',', 2)
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? 'application/octet-stream'
  const bin = atob(b64 ?? '')
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}
