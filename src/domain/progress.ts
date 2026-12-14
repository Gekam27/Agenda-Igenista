import type { ISODate, Visit } from '../data/types'

export type IndexKey = 'plaqueIndex' | 'bleedingIndex'

export interface IndexPoint {
  date: ISODate
  value: number
}

export interface IndexTrend {
  key: IndexKey
  points: IndexPoint[]
  first?: IndexPoint
  last?: IndexPoint
  /** Punti percentuali guadagnati rispetto alla prima misura (positivo = meglio, cioè l'indice è sceso). */
  improvement: number
  /** Rispetto alla visita prima dell'ultima. */
  sinceLast: number
  /** Valore migliore (più basso) di sempre. */
  best?: IndexPoint
}

/** Serie di un indice (placca o sanguinamento) dalla più vecchia alla più recente. */
export function indexTrend(visits: Visit[], key: IndexKey): IndexTrend {
  const points = visits
    .filter((v) => typeof v[key] === 'number')
    .map((v) => ({ date: v.date, value: v[key] as number }))
    .sort((a, b) => a.date.localeCompare(b.date))
  const first = points[0]
  const last = points.at(-1)
  const prev = points.at(-2)
  const best = points.reduce<IndexPoint | undefined>((b, p) => (!b || p.value <= b.value ? p : b), undefined)
  return {
    key,
    points,
    first,
    last,
    improvement: first && last ? first.value - last.value : 0,
    sinceLast: prev && last ? prev.value - last.value : 0,
    best,
  }
}

/** Frase incoraggiante per il paziente, mai colpevolizzante. */
export function encouragement(plaque: IndexTrend, bleeding: IndexTrend): string {
  const both = [plaque, bleeding].filter((t) => t.points.length >= 2)
  if (!both.length) return 'Da oggi teniamo traccia dei tuoi progressi, visita dopo visita.'
  const gained = both.filter((t) => t.sinceLast > 0)
  const worse = both.filter((t) => t.sinceLast < 0)
  const atBest = both.filter((t) => t.last && t.best && t.last.value === t.best.value && t.points.length >= 3)
  if (atBest.length && !worse.length) return 'Il tuo risultato migliore di sempre. Complimenti!'
  if (gained.length === both.length) return 'Meglio dell’ultima volta: si vede il lavoro a casa.'
  if (gained.length) return 'Un passo avanti rispetto all’ultima volta. Continuiamo così.'
  if (!worse.length) return 'Stabile rispetto all’ultima volta: bene così.'
  return 'Questa volta un po’ di più: ripassiamo insieme spazzolino e filo.'
}

/** Quanto è migliorato un paziente tra le ultime due misure (somma dei punti di placca e sanguinamento). */
export function lastStepGain(visits: Visit[]): number {
  return Math.max(0, indexTrend(visits, 'plaqueIndex').sinceLast) + Math.max(0, indexTrend(visits, 'bleedingIndex').sinceLast)
}
