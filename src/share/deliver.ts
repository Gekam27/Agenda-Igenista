import { downloadBlob } from '../ui/format'

/**
 * Consegna un PDF: foglio di condivisione del telefono (Mail, WhatsApp…)
 * se disponibile, altrimenti download. Ritorna false se l'utente annulla.
 */
export async function deliverPdf(bytes: Uint8Array<ArrayBuffer>, fileName: string, title: string): Promise<boolean> {
  const blob = new Blob([bytes], { type: 'application/pdf' })
  const file = new File([blob], fileName, { type: 'application/pdf' })
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title })
      return true
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false
      // Condivisione non riuscita: si ripiega sul download.
    }
  }
  downloadBlob(blob, fileName)
  return true
}
