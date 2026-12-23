/**
 * Generatore di PDF minimo, senza librerie: A4, testo in Helvetica
 * (font standard del PDF, nessun font incorporato) e foto JPEG.
 * Tutto avviene sul telefono: nessun dato esce finché l'utente non condivide il file.
 */

// Larghezze Helvetica (unità /1000) per i caratteri ASCII 32–126, dalla AFM standard.
const W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
]

// Caratteri di Windows-1252 fuori da Latin-1 (codifica WinAnsi del PDF).
const CP1252: Record<string, number> = {
  '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, 'Š': 0x8a, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95,
  '–': 0x96, '—': 0x97, '™': 0x99, 'š': 0x9a, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
}

// Senza accento separabile, o simboli che il font del PDF non ha.
const PLAIN: Record<string, string> = {
  'ʼ': "'", ẞ: 'SS', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T', '≥': '>=', '≤': '<=', '≈': '~', '→': '->', '−': '-', '\u2010': '-', '\u2011': '-', '\u2009': ' ', '\u202f': ' ', '\u200b': '',
}

/**
 * Testo scrivibile con il font del PDF: le lettere che non ha perdono il segno ("Kovačević" → "Kovacevic",
 * "≥ 4 mm" → ">= 4 mm") invece di diventare "?". Un nome illeggibile su una scheda clinica è un rischio.
 */
export function printable(s: string): string {
  let out = ''
  for (const ch of s.normalize('NFC')) {
    if (ch === '\n' || ch === '\r' || ch === '?' || winAnsi(ch) !== 63) out += ch
    else if (ch in PLAIN) out += PLAIN[ch]
    else if (ch === '\t') out += ' '
    else {
      if (/^[\p{M}\u200d]$/u.test(ch)) continue // segno rimasto solo: la lettera è già scritta
      const base = ch.normalize('NFKD').replace(/\p{M}/gu, '')
      out += base && base !== ch && [...base].every((c) => winAnsi(c) !== 63) ? base : '?'
    }
  }
  return out
}

/** Codice WinAnsi di un carattere; '?' se non rappresentabile. */
export function winAnsi(ch: string): number {
  const c = ch.codePointAt(0) ?? 63
  if (CP1252[ch]) return CP1252[ch]
  if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255)) return c
  return 63
}

function charWidth(ch: string): number {
  const c = ch === '\u00a0' ? 32 : winAnsi(ch)
  if (c >= 32 && c <= 126) return W[c - 32]
  // Lettere accentate: come la lettera base.
  const base = ch.normalize('NFD')[0]
  const b = base.charCodeAt(0)
  if (b >= 32 && b <= 126) return W[b - 32]
  return 556
}

export function textWidth(s: string, size: number, bold = false): number {
  let w = 0
  for (const ch of s) w += charWidth(ch)
  return (w * size * (bold ? 1.06 : 1)) / 1000
}

/** Va a capo per stare in `maxWidth` punti. Rispetta gli a capo del testo. */
export function wrap(text: string, size: number, maxWidth: number, bold = false): string[] {
  const out: string[] = []
  // Lo spazio unificatore (\u00a0) tiene insieme ciò che non va spezzato, es. un dente con le sue misure.
  for (const para of printable(text).split(/\r?\n/)) {
    let line = ''
    for (const word of para.split(/[^\S\u00a0]+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (textWidth(next, size, bold) <= maxWidth) {
        line = next
        continue
      }
      if (line) out.push(line)
      // Parola più lunga della riga: si spezza.
      let w = word
      while (textWidth(w, size, bold) > maxWidth) {
        let i = w.length
        while (i > 1 && textWidth(w.slice(0, i), size, bold) > maxWidth) i--
        out.push(w.slice(0, i))
        w = w.slice(i)
      }
      line = w
    }
    out.push(line)
  }
  return out
}

function pdfString(s: string): string {
  let out = '('
  for (const ch of printable(s)) {
    const c = ch === '\u00a0' ? 32 : winAnsi(ch)
    if (c === 40 || c === 41 || c === 92) out += '\\' + String.fromCharCode(c)
    else if (c < 32 || c > 126) out += '\\' + c.toString(8).padStart(3, '0')
    else out += String.fromCharCode(c)
  }
  return out + ')'
}

/** Larghezza e altezza di un JPEG, lette dall'intestazione SOF. */
export function jpegSize(b: Uint8Array): { width: number; height: number; components: number } {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('Non è un JPEG')
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++
      continue
    }
    const marker = b[i + 1]
    const len = (b[i + 2] << 8) | b[i + 3]
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], components: b[i + 9] }
    }
    i += 2 + len
  }
  throw new Error('JPEG senza dimensioni')
}

export const A4 = { width: 595.28, height: 841.89 }
export type RGB = [number, number, number]

interface Img {
  data: Uint8Array
  width: number
  height: number
  components: number
}

/** Documento PDF con API a "cursore" verticale, comoda per una scheda. */
export class PdfDoc {
  readonly margin = 48
  readonly contentWidth = A4.width - 96
  private pages: string[][] = []
  private images: Img[] = []
  private pageImages: number[][] = []
  /** Coordinata y del cursore, dall'alto della pagina. */
  y = 0
  footer?: (page: number, total: number) => string

  constructor() {
    this.addPage()
  }

  private get ops() {
    return this.pages[this.pages.length - 1]
  }

  addPage() {
    this.pages.push([])
    this.pageImages.push([])
    this.y = this.margin
  }

  /** Va a pagina nuova se non c'è spazio per `h` punti. */
  ensure(h: number) {
    if (this.y + h > A4.height - this.margin - 16) this.addPage()
  }

  text(s: string, x: number, y: number, size: number, opts: { bold?: boolean; color?: RGB } = {}) {
    const [r, g, b] = opts.color ?? [0.1, 0.1, 0.1]
    this.ops.push(
      `BT ${r} ${g} ${b} rg /${opts.bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${(A4.height - y).toFixed(2)} Td ${pdfString(s)} Tj ET`,
    )
  }

  /** Paragrafo che va a capo e cambia pagina da solo. */
  paragraph(s: string, opts: { size?: number; bold?: boolean; color?: RGB; indent?: number; gap?: number } = {}) {
    const size = opts.size ?? 10
    const lh = size * 1.35
    const x = this.margin + (opts.indent ?? 0)
    for (const line of wrap(s, size, this.contentWidth - (opts.indent ?? 0), opts.bold)) {
      this.ensure(lh)
      this.y += size
      this.text(line, x, this.y, size, opts)
      this.y += lh - size
    }
    this.y += opts.gap ?? 4
  }

  rule(color: RGB = [0.8, 0.8, 0.8]) {
    const yy = (A4.height - this.y).toFixed(2)
    this.ops.push(`${color.join(' ')} RG 0.6 w ${this.margin} ${yy} m ${A4.width - this.margin} ${yy} l S`)
    this.y += 8
  }

  rect(x: number, y: number, w: number, h: number, fill: RGB) {
    this.ops.push(`${fill.join(' ')} rg ${x.toFixed(2)} ${(A4.height - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`)
  }

  /** Immagine JPEG che sta in w×h punti, mantenendo le proporzioni. Ritorna l'altezza usata. */
  jpeg(data: Uint8Array, x: number, y: number, maxW: number, maxH: number): { w: number; h: number } {
    const info = jpegSize(data)
    const scale = Math.min(maxW / info.width, maxH / info.height)
    const w = info.width * scale
    const h = info.height * scale
    const idx = this.images.push({ data, ...info }) - 1
    this.pageImages[this.pageImages.length - 1].push(idx)
    this.ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(A4.height - y - h).toFixed(2)} cm /Im${idx} Do Q`)
    return { w, h }
  }

  /** Il file PDF finito. */
  build(meta: { title?: string } = {}): Uint8Array<ArrayBuffer> {
    const total = this.pages.length
    if (this.footer) {
      this.pages.forEach((ops, i) => {
        const s = this.footer!(i + 1, total)
        ops.push(`BT 0.45 0.45 0.45 rg /F1 8 Tf ${this.margin} 24 Td ${pdfString(s)} Tj ET`)
      })
    }
    const chunks: Uint8Array[] = []
    const offsets: number[] = []
    let pos = 0
    const push = (x: string | Uint8Array) => {
      const b = typeof x === 'string' ? latin1(x) : x
      chunks.push(b)
      pos += b.length
    }
    const obj = (n: number, body: string | (string | Uint8Array)[]) => {
      offsets[n] = pos
      push(`${n} 0 obj\n`)
      for (const part of Array.isArray(body) ? body : [body]) push(part)
      push('\nendobj\n')
    }

    // Numerazione: 1 catalogo, 2 pagine, 3-4 font, 5 info, poi immagini, poi pagine+contenuti.
    const imgBase = 6
    const pageBase = imgBase + this.images.length
    push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
    const kids = this.pages.map((_, i) => `${pageBase + i * 2} 0 R`).join(' ')
    obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${total} >>`)
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
    obj(5, `<< /Title ${pdfString(meta.title ?? 'Scheda')} /Producer (Agenda Igienista) >>`)
    this.images.forEach((im, i) => {
      const cs = im.components === 1 ? '/DeviceGray' : im.components === 4 ? '/DeviceCMYK' : '/DeviceRGB'
      obj(imgBase + i, [
        `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n`,
        im.data,
        '\nendstream',
      ])
    })
    this.pages.forEach((ops, i) => {
      const n = pageBase + i * 2
      const xo = this.pageImages[i].map((k) => `/Im${k} ${imgBase + k} 0 R`).join(' ')
      obj(
        n,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Contents ${n + 1} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xo ? ` /XObject << ${xo} >>` : ''} >> >>`,
      )
      const content = latin1(ops.join('\n'))
      obj(n + 1, [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream'])
    })
    const count = pageBase + total * 2
    const xref = pos
    let x = `xref\n0 ${count}\n0000000000 65535 f \n`
    for (let i = 1; i < count; i++) x += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
    push(x)
    push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

    const out = new Uint8Array(pos)
    let o = 0
    for (const c of chunks) {
      out.set(c, o)
      o += c.length
    }
    return out
  }
}

/** Stringa già in byte singoli (0–255) → byte. */
function latin1(s: string): Uint8Array {
  const b = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff
  return b
}
