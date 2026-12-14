import { store } from '../data'
import type { Patient } from '../data/types'
import { initials } from '../domain/patients'
import { useObjectUrl } from './hooks'

export function Avatar({ patient, size = 40 }: { patient?: Patient; size?: number }) {
  const photoId = patient?.profilePhotoId
  const url = useObjectUrl(photoId ? () => store.photos.thumb(photoId) : null, [photoId])
  return (
    <div className="avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden="true">
      {url ? <img src={url} alt="" /> : patient ? initials(patient) : '?'}
    </div>
  )
}
