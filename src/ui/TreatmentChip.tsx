import type { TreatmentType } from '../data/types'
import { Icon, treatmentIcon } from './Icon'

/** Chip neutro con icona del tipo di seduta (il colore è riservato agli studi). */
export function TreatmentChip({ treatment }: { treatment?: Pick<TreatmentType, 'name'> }) {
  if (!treatment) return null
  return (
    <span className="chip">
      <Icon name={treatmentIcon(treatment.name)} size={16} />
      {treatment.name}
    </span>
  )
}
