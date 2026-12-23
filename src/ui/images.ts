/**
 * Ridimensiona una foto e la ricodifica in JPEG. Ridisegnarla su canvas
 * elimina tutti i metadati EXIF (posizione GPS, modello del telefono…).
 */
export async function resizeImage(file: Blob, maxSide: number, quality = 0.85): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('Questa immagine non si può leggere: è danneggiata o in un formato non supportato.')
  })
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  // Il JPEG non ha trasparenza: senza fondo bianco un documento PNG trasparente diventa nero.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Impossibile elaborare la foto'))), 'image/jpeg', quality),
  )
}

export async function prepareImage(file: Blob): Promise<{ image: Blob; thumb: Blob }> {
  const [image, thumb] = await Promise.all([resizeImage(file, 1600), resizeImage(file, 320, 0.8)])
  return { image, thumb }
}
