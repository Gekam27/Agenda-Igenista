import type { Patient, PerioChart, Photo, ShareField, Studio, TreatmentType, Visit } from '../data/types'
import { ageAt, formatDate, formatMonth } from '../domain/dates'
import { fullName } from '../domain/patients'
import { hasPerioData, LOWER, perioSummary, UPPER } from '../domain/perio'
import { plainNotes } from '../domain/tidyNotes'
import { PdfDoc, type RGB } from './pdf'

export const FIELD_LABEL: Record<ShareField, string> = {
  anagrafica: 'Nome e data di nascita',
  contatti: 'Telefono ed email',
  avvertenze: 'Allergie e anamnesi',
  visite: 'Note delle visite',
  indici: 'Indici di placca e sanguinamento',
  sondaggio: 'Sondaggio parodontale',
  richiamo: 'Prossimo richiamo',
}

/** Campi proposti di default: il minimo che serve a un collega. */
export const DEFAULT_FIELDS: ShareField[] = ['anagrafica', 'avvertenze', 'visite', 'indici', 'sondaggio', 'richiamo']

const PHOTO_LABEL: Record<string, string> = {
  profilo: 'Profilo',
  intraorale: 'Intraorale',
  radiografia: 'Radiografia',
  documento: 'Documento',
}

export interface PatientPdfInput {
  patient: Patient
  fields: ShareField[]
  visits: Visit[]
  photos: { photo: Photo; jpeg: Uint8Array }[]
  studios: Map<string, Studio>
  treatments: Map<string, TreatmentType>
  recipient: string
  purpose?: string
  /** Chi firma il documento (igienista). */
  author?: string
  date: string
}

const TEAL: RGB = [0.06, 0.46, 0.43]
const GREY: RGB = [0.42, 0.42, 0.42]
const RED: RGB = [0.7, 0.13, 0.13]

/** Nome file senza dati sanitari: cognome, iniziale, data. */
export function pdfFileName(p: Patient, date: string): string {
  const clean = (s: string) =>
    s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `Scheda-${clean(p.lastName)}-${clean(p.firstName).slice(0, 1)}-${date}.pdf`
}

/** Cartella parodontale in righe di testo: riassunto, poi un dente per voce ("16: 3 3 5* / 4 3 6*"). */
function perioLines(chart: PerioChart): string[] {
  const out: string[] = []
  const summary = perioSummary(chart)
  if (summary) out.push(`Sondaggio parodontale: ${summary}`)
  for (const [name, arch] of [['Arcata superiore', UPPER], ['Arcata inferiore', LOWER]] as const) {
    const teeth: string[] = []
    for (const n of arch) {
      const t = chart.teeth[n]
      if (!t) continue
      if (t.missing) {
        teeth.push(`${n}: assente`)
        continue
      }
      const site = (i: number) => `${t.pd?.[i] ?? '-'}${t.bop?.[i] ? '*' : ''}`
      const measured = [0, 1, 2, 3, 4, 5].some((i) => t.pd?.[i] != null || t.bop?.[i])
      if (!measured && !t.mobility) continue
      const depths = measured ? `${site(0)} ${site(1)} ${site(2)} / ${site(3)} ${site(4)} ${site(5)}` : ''
      teeth.push(`${n}: ${[depths, t.mobility ? `mobilità ${t.mobility}` : ''].filter(Boolean).join(', ')}`)
    }
    // Un dente non si spezza mai tra due righe: si leggerebbe male.
    if (teeth.length) out.push(`${name}. ${teeth.map((x) => x.replace(/ /g, '\u00a0')).join('  ·  ')}`)
  }
  return out
}

export function buildPatientPdf(input: PatientPdfInput): Uint8Array<ArrayBuffer> {
  const { patient: p, fields, date } = input
  const has = (f: ShareField) => fields.includes(f)
  const doc = new PdfDoc()
  const m = doc.margin

  // Intestazione
  doc.rect(0, 0, 595.28, 6, TEAL)
  doc.y = m
  doc.paragraph('SCHEDA PAZIENTE · IGIENE ORALE', { size: 9, bold: true, color: TEAL, gap: 2 })
  doc.paragraph(has('anagrafica') ? fullName(p) : 'Paziente', { size: 20, bold: true, gap: 2 })
  const sub: string[] = []
  if (has('anagrafica') && p.birthDate) sub.push(`Nato/a il ${formatDate(p.birthDate)} (${ageAt(p.birthDate, date)} anni)`)
  if (has('anagrafica') && p.taxCode) sub.push(`CF ${p.taxCode}`)
  if (sub.length) doc.paragraph(sub.join(' · '), { size: 10, color: GREY, gap: 2 })
  if (has('contatti')) {
    const c = [p.phone && `Tel. ${p.phone}`, p.email].filter(Boolean).join(' · ')
    if (c) doc.paragraph(c, { size: 10, color: GREY, gap: 2 })
  }
  doc.y += 6
  doc.paragraph(`Per: ${input.recipient}${input.purpose ? ` · Motivo: ${input.purpose}` : ''}`, { size: 10, gap: 2 })
  doc.paragraph(`Data: ${formatDate(date)}${input.author ? ` · Da: ${input.author}` : ''}`, { size: 10, gap: 8 })
  doc.rule()

  const section = (title: string) => {
    doc.ensure(40)
    doc.y += 6
    doc.paragraph(title.toUpperCase(), { size: 9, bold: true, color: TEAL, gap: 4 })
  }

  if (has('avvertenze') && (p.allergies || p.medicalNotes)) {
    section('Avvertenze')
    if (p.allergies) doc.paragraph(`Allergie: ${p.allergies}`, { size: 11, bold: true, color: RED })
    if (p.medicalNotes) doc.paragraph(p.medicalNotes, { size: 10 })
  }

  if (has('richiamo')) {
    // Solo quello dell'ultima visita: uno più vecchio è superato (come recallDue).
    const last = input.visits.reduce<Visit | undefined>((a, v) => (!a || v.date > a.date ? v : a), undefined)
    const recall = last?.nextRecall
    if (recall) {
      section('Prossimo richiamo consigliato')
      doc.paragraph(formatMonth(recall), { size: 11 })
    }
  }

  const showVisits = has('visite') || has('indici') || has('sondaggio')
  if (showVisits && input.visits.length) {
    section(`Visite (${input.visits.length})`)
    if (has('sondaggio') && input.visits.some((v) => hasPerioData(v.perio)))
      doc.paragraph('Sondaggio in mm per dente: vestibolare distale, centrale, mesiale / palatale o linguale distale, centrale, mesiale. * = sanguinamento, - = non misurato.', { size: 8.5, color: GREY, gap: 4 })
    for (const v of input.visits) {
      const t = v.treatmentTypeId ? input.treatments.get(v.treatmentTypeId)?.name : undefined
      const s = v.studioId ? input.studios.get(v.studioId)?.name : undefined
      doc.ensure(48)
      doc.paragraph([formatDate(v.date), t, s].filter(Boolean).join(' · '), { size: 10.5, bold: true, gap: 2 })
      if (has('visite') && v.notes) doc.paragraph(plainNotes(v.notes), { size: 10, indent: 10, gap: 2 })
      if (has('indici') && (v.plaqueIndex != null || v.bleedingIndex != null)) {
        const idx = [
          v.plaqueIndex != null && `Placca ${v.plaqueIndex}%`,
          v.bleedingIndex != null && `Sanguinamento ${v.bleedingIndex}%`,
        ].filter(Boolean)
        doc.paragraph(idx.join(' · '), { size: 10, indent: 10, color: GREY, gap: 2 })
      }
      if (has('sondaggio') && v.probing) doc.paragraph(`Sondaggio: ${v.probing}`, { size: 10, indent: 10, gap: 2 })
      if (has('sondaggio') && v.perio && hasPerioData(v.perio))
        for (const line of perioLines(v.perio)) doc.paragraph(line, { size: 9, indent: 10, gap: 2 })
      doc.y += 6
    }
  }

  if (input.photos.length) {
    section(`Foto (${input.photos.length})`)
    const gap = 12
    const w = (doc.contentWidth - gap) / 2
    const maxH = 220
    let col = 0
    let rowH = 0
    for (const { photo, jpeg } of input.photos) {
      if (col === 0) doc.ensure(maxH + 24)
      const x = m + col * (w + gap)
      const { h } = doc.jpeg(jpeg, x, doc.y, w, maxH)
      const cap = `${photo.caption || PHOTO_LABEL[photo.kind] || ''} · ${formatDate(photo.date)}`
      doc.text(cap, x, doc.y + h + 11, 8.5, { color: GREY })
      rowH = Math.max(rowH, h + 20)
      col++
      if (col === 2) {
        doc.y += rowH
        col = 0
        rowH = 0
      }
    }
    if (col) doc.y += rowH
  }

  doc.footer = (page, total) =>
    `Documento riservato con dati sanitari: non inoltrare a terzi. Generato il ${formatDate(date)} · pagina ${page} di ${total}`
  return doc.build({ title: has('anagrafica') ? `Scheda ${fullName(p)}` : 'Scheda paziente' })
}
