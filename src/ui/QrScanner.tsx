import { useEffect, useRef } from 'react'
import { decodeQrFrame } from '../transfer/qrScan'

/** Scanner del QR con la fotocamera posteriore (getUserMedia + jsQR, tutto in locale). */
export function QrScanner({ onText, onError }: { onText: (t: string) => void; onError: (m: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const cb = useRef({ onText, onError })
  useEffect(() => {
    cb.current = { onText, onError }
  })
  useEffect(() => {
    let stream: MediaStream | undefined
    let timer: number | undefined
    let stopped = false
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const scan = () => {
      const v = videoRef.current
      if (stopped || !v || !ctx) return
      if (v.readyState >= 2 && v.videoWidth) {
        const scale = Math.min(1, 640 / v.videoWidth)
        canvas.width = Math.round(v.videoWidth * scale)
        canvas.height = Math.round(v.videoHeight * scale)
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const text = decodeQrFrame(img.data, img.width, img.height)
        if (text) {
          stopped = true
          cb.current.onText(text)
          return
        }
      }
      timer = window.setTimeout(scan, 200)
    }
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('fotocamera non disponibile')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (stopped) return
        const v = videoRef.current!
        v.srcObject = stream
        await v.play().catch(() => {})
        scan()
      } catch {
        cb.current.onError('Fotocamera non disponibile o permesso negato: incolla il testo dell’invito.')
      }
    })()
    return () => {
      stopped = true
      if (timer) window.clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [])
  return <video ref={videoRef} muted playsInline aria-label="Inquadratura del codice QR" width={320} height={240} />
}
