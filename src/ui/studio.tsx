import type { Studio } from '../data/types'

/**
 * Colori degli studi dal design system: ogni studio ha uno "slot" (s1, s2, s3)
 * con colore pieno, fondo tenue, testo e badge. Il colore compare sempre
 * insieme al numero dello studio (regola del design system).
 */
export const STUDIO_SLOTS = ['s1', 's2', 's3'] as const
export type StudioSlot = (typeof STUDIO_SLOTS)[number]

export function slotOf(s?: Pick<Studio, 'color'>): StudioSlot {
  return (STUDIO_SLOTS as readonly string[]).includes(s?.color ?? '') ? (s!.color as StudioSlot) : 's1'
}

export function studioVars(s?: Pick<Studio, 'color'>) {
  const k = slotOf(s)
  return { main: `var(--${k})`, soft: `var(--${k}-soft)`, ink: `var(--${k}-ink)`, badge: `var(--${k}-badge)` }
}

export function studioNumber(s?: Pick<Studio, 'color'>): number {
  return STUDIO_SLOTS.indexOf(slotOf(s)) + 1
}

/** Cerchio con il numero dello studio. */
export function StudioBadge({ studio, size = 20 }: { studio?: Pick<Studio, 'color' | 'name'>; size?: number }) {
  const v = studioVars(studio)
  return (
    <span
      className="studio-badge"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), background: v.badge }}
      aria-hidden="true"
    >
      {studioNumber(studio)}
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
