import { store } from '../data'
import type { Patient } from '../data/types'
import { initials } from '../domain/patients'
import { useObjectUrl } from './hooks'

export function Avatar({ patient, size = 40 }: { patient?: Patient; size?: number }) {
  const photoId = patient?.profilePhotoId
  const url = useObjectUrl(photoId ? () => store.photos.thumb(photoId) : null, [photoId])
  return (
    <div className={`avatar${url ? '' : ` tone-${tone(patient?.id)}`}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden="true">
      {url ? <img src={url} alt="" /> : patient ? initials(patient) : '?'}
    </div>
  )
}

/** Colore caldo e stabile per le iniziali: lo stesso paziente ha sempre lo stesso tono. */
function tone(id?: string): number {
  if (!id) return 0
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return (h % 6) + 1
}
