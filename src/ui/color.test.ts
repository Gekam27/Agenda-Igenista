import { describe, expect, it } from 'vitest'
import { STUDIO_PALETTE, contrast, studioTone } from './color'

const samples = [...STUDIO_PALETTE.map((c) => c.hex), '#FFFF00', '#FFFFFF', '#000000', '#00FF00', '#7FDBFF', '#111111', '#FFE4E1']

describe('colori studio su misura', () => {
  for (const theme of ['light', 'dark'] as const) {
    it(`restano leggibili in tema ${theme}, qualunque tinta`, () => {
      for (const hex of samples) {
        const t = studioTone(hex, theme)
        expect(contrast(t.ink, t.soft), `${hex} testo`).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.badge, t.badgeText), `${hex} badge`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})
