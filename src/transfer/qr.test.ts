// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { generatePcIdentity } from './crypto'
import { qrPath } from './qr'
import { decodeQrFrame } from './qrScan'

/** Disegna il percorso (quadrati da 1 modulo) in un'immagine RGBA, `scale` pixel per modulo. */
function rasterize(d: string, size: number, scale = 4): { data: Uint8ClampedArray; w: number } {
  const w = size * scale
  const data = new Uint8ClampedArray(w * w * 4).fill(255)
  for (const m of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    const x0 = Number(m[1]) * scale
    const y0 = Number(m[2]) * scale
    for (let y = y0; y < y0 + scale; y++)
      for (let x = x0; x < x0 + scale; x++) {
        const i = (y * w + x) * 4
        data[i] = data[i + 1] = data[i + 2] = 0
      }
  }
  return { data, w }
}

describe('QR dell’invito', () => {
  it('generato in locale e riletto dal decodificatore', async () => {
    const { inviteText } = await generatePcIdentity('Poltrona 2 è qui')
    const { d, size } = qrPath(inviteText)
    expect(size).toBeGreaterThan(40)
    const { data, w } = rasterize(d, size)
    expect(decodeQrFrame(data, w, w)).toBe(inviteText)
  })
  it('nessun QR in un fotogramma vuoto', () => {
    expect(decodeQrFrame(new Uint8ClampedArray(100 * 100 * 4).fill(255), 100, 100)).toBeNull()
  })
})
