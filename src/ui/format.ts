import type { AppointmentStatus, Patient } from '../data/types'
import { ageAt, fromISODate, today } from '../domain/dates'

export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  previsto: 'Previsto',
  fatto: 'Fatto',
  annullato: 'Annullato',
  non_presentato: 'Non presentato',
}

export function birthLine(p: Patient): string {
  if (!p.birthDate) return 'Data di nascita non inserita'
  // Niente "nato/nata": il genere non si deduce dal nome.
  const born = fromISODate(p.birthDate).getFullYear()
  return `${ageAt(p.birthDate, today())} anni · classe ${born}`
}

/** Colore del testo leggibile su uno sfondo esadecimale. */
export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return '#ffffff'
  const n = parseInt(m[1], 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return L > 0.35 ? '#16211f' : '#ffffff'
}

/** Sfondo tenue (colore al 14%) per chip colorati. */
export function tint(hex: string, alpha = 0.14): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return 'var(--color-border)'
  const n = parseInt(m[1], 16)
  return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${alpha})`
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
