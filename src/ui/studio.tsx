import type { Studio } from '../data/types'
import { isHex, studioTone } from './color'

/**
 * Colori degli studi. `studio.color` può essere:
 * - uno "slot" storico del design system (s1, s2, s3), che usa i token di tokens.css;
 * - un colore libero in esadecimale (#RRGGBB), scelto dalla tavolozza o dal selettore.
 *   Da quel colore ricaviamo le varianti per chiaro e scuro con il contrasto
 *   controllato (vedi color.ts) e le passiamo a CSS con light-dark().
 * Il colore compare sempre insieme al numero o all'iniziale dello studio
 * (regola del design system: mai il colore da solo).
 */
export const STUDIO_SLOTS = ['s1', 's2', 's3'] as const
export type StudioSlot = (typeof STUDIO_SLOTS)[number]

/** Colore pieno di uno slot storico, per confronti e anteprime. */
export const SLOT_HEX: Record<StudioSlot, string> = { s1: '#257DE0', s2: '#F47230', s3: '#00B894' }

function slotOf(color?: string): StudioSlot | undefined {
  return (STUDIO_SLOTS as readonly string[]).includes(color ?? '') ? (color as StudioSlot) : undefined
}

/** Il colore dello studio in esadecimale (gli slot storici diventano il loro hex). */
export function studioHex(s?: Pick<Studio, 'color'>): string {
  if (isHex(s?.color)) return s!.color
  return SLOT_HEX[slotOf(s?.color) ?? 's1']
}

export type StudioVars = { main: string; soft: string; ink: string; badge: string; badgeText: string }

const cache = new Map<string, StudioVars>()

export function studioVars(s?: Pick<Studio, 'color'>): StudioVars {
  const slot = slotOf(s?.color)
  if (slot || !isHex(s?.color)) {
    const k = slot ?? 's1'
    return { main: `var(--${k})`, soft: `var(--${k}-soft)`, ink: `var(--${k}-ink)`, badge: `var(--${k}-badge)`, badgeText: 'var(--badge-fg)' }
  }
  const hex = s!.color.toUpperCase()
  let v = cache.get(hex)
  if (!v) {
    const [l, d] = [studioTone(hex, 'light'), studioTone(hex, 'dark')]
    const ld = (k: keyof typeof l) => (l[k] === d[k] ? l[k] : `light-dark(${l[k]}, ${d[k]})`)
    v = { main: ld('main'), soft: ld('soft'), ink: ld('ink'), badge: ld('badge'), badgeText: ld('badgeText') }
    cache.set(hex, v)
  }
  return v
}

/**
 * Cosa scrivere nel badge: il numero nel nome ("Studio 2" → 2), altrimenti il
 * numero dello slot storico, altrimenti l'iniziale ("Centro Sorriso" → C).
 */
export function studioMark(s?: Pick<Studio, 'color' | 'name'>): string {
  const n = s?.name?.match(/\d+/)?.[0]
  if (n) return n.slice(0, 2)
  const slot = slotOf(s?.color)
  if (slot) return String(STUDIO_SLOTS.indexOf(slot) + 1)
  return (s?.name?.trim()[0] ?? '·').toUpperCase()
}

/** @deprecated usare studioMark */
export function studioNumber(s?: Pick<Studio, 'color'>): number {
  return STUDIO_SLOTS.indexOf(slotOf(s?.color) ?? 's1') + 1
}

/** Cerchio con il numero (o l'iniziale) dello studio. */
export function StudioBadge({ studio, size = 20 }: { studio?: Pick<Studio, 'color' | 'name'>; size?: number }) {
  const v = studioVars(studio)
  const mark = studioMark(studio)
  return (
    <span
      className="studio-badge"
      style={{ width: size, height: size, fontSize: Math.round(size * (mark.length > 1 ? 0.46 : 0.55)), background: v.badge, color: v.badgeText }}
      aria-hidden="true"
    >
      {mark}
    </span>
  )
}

/** Chip con badge e nome dello studio. */
export function StudioChip({ studio }: { studio?: Pick<Studio, 'color' | 'name'> }) {
  if (!studio) return null
  const v = studioVars(studio)
  return (
    <span className="chip" style={{ background: v.soft, color: v.ink }}>
      <StudioBadge studio={studio} size={18} /> {studio.name}
    </span>
  )
}
