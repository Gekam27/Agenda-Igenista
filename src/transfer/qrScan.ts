/** Lettura del QR dell'invito dai fotogrammi della fotocamera del telefono (jsQR, tutto in locale). */
import jsQR from 'jsqr'

/** Legge un QR da un fotogramma RGBA. Ritorna il testo o null. */
export function decodeQrFrame(data: Uint8ClampedArray, width: number, height: number): string | null {
  const r = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' })
  return r?.data || null
}
