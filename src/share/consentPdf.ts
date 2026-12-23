import { CONSENT_PURPOSES, type Consent } from '../data/types'
import { formatDate } from '../domain/dates'
import { CHOICE_LABEL } from '../domain/informativa'
import { PdfDoc } from './pdf'

/** Copia del consenso firmato, da dare al paziente. */
export function buildConsentPdf(c: Consent, patientName: string): Uint8Array<ArrayBuffer> {
  const doc = new PdfDoc()
  doc.paragraph('INFORMATIVA E CONSENSO AL TRATTAMENTO DEI DATI', { size: 9, bold: true, color: [0.06, 0.46, 0.43], gap: 2 })
  doc.paragraph(patientName, { size: 18, bold: true, gap: 8 })
  doc.paragraph(c.text, { size: 10, gap: 10 })
  doc.rule()
  for (const [k, label] of Object.entries(CHOICE_LABEL) as [keyof Consent['choices'], string][]) {
    doc.paragraph(`${c.choices[k] ? '[X] Acconsento' : '[  ] Non acconsento'}: ${label}`, { size: 10, gap: 3 })
  }
  doc.y += 10
  doc.paragraph(`Firmato da ${c.signerName} (${c.signerRole}) il ${formatDate(c.date)}.`, { size: 10, gap: 6 })
  const jpeg = dataUrlBytes(c.signature)
  if (jpeg) {
    doc.ensure(110)
    const { h } = doc.jpeg(jpeg, doc.margin, doc.y, 240, 100)
    doc.y += h + 8
  }
  if (c.revokedAt) doc.paragraph(`Revocato il ${formatDate(c.revokedAt.slice(0, 10))}.`, { size: 10, bold: true, color: [0.7, 0.13, 0.13] })
  for (const p of CONSENT_PURPOSES) {
    const at = c.revoked?.[p]
    if (at && c.choices[p]) doc.paragraph(`Revocato il ${formatDate(at.slice(0, 10))}: ${CHOICE_LABEL[p]}.`, { size: 10, bold: true, color: [0.7, 0.13, 0.13] })
  }
  doc.footer = (p, t) => `Versione informativa ${c.textVersion} · pagina ${p} di ${t}`
  return doc.build({ title: `Consenso ${patientName}` })
}

function dataUrlBytes(url: string): Uint8Array | undefined {
  const m = /^data:image\/jpeg;base64,(.+)$/.exec(url)
  if (!m) return undefined
  const bin = atob(m[1])
  const b = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i)
  return b
}
