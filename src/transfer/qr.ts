/**
 * QR dell'invito: generazione locale (qrcode-generator), nessun servizio esterno, nessun DOM (la UI disegna il
 * percorso SVG). La lettura dalla fotocamera è in qrScan.ts (solo telefono).
 */
import qrcode from 'qrcode-generator'

/** Matrice del QR come percorso SVG (un quadrato per modulo scuro) e lato in moduli, margine incluso. */
export function qrPath(text: string, margin = 4): { d: string; size: number } {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  const n = qr.getModuleCount()
  let d = ''
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`
  }
  return { d, size: n + margin * 2 }
}
