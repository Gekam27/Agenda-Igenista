import type { PerioChart, PerioTooth } from '../data/types'

/**
 * Sondaggio parodontale: numerazione FDI e calcoli puri (nessuna UI qui).
 *
 * Siti per dente (indice 0–5): vestibolari D, C, M poi linguali D, C, M.
 * Sul grafico l'arcata si guarda "di fronte al paziente": a sinistra i denti
 * del lato destro del paziente (quadranti 1 e 4).
 */

export const UPPER: string[] = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28].map(String)
export const LOWER: string[] = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38].map(String)
/** Ordine di registrazione: arcata superiore da 18 a 28, poi inferiore da 38 a 48. */
export const CHART_ORDER: string[] = [...UPPER, ...[...LOWER].reverse()]

export const SITE_LABELS = ['D', 'C', 'M', 'D', 'C', 'M'] as const
export const SITES = 6

export type DepthLevel = 'none' | 'healthy' | 'moderate' | 'deep'

/** ≤3 mm sano, 4–5 mm tasca moderata, ≥6 mm tasca profonda. */
export function depthLevel(pd: number | null | undefined): DepthLevel {
  if (pd == null) return 'none'
  if (pd <= 3) return 'healthy'
  if (pd <= 5) return 'moderate'
  return 'deep'
}

export function emptyTooth(): PerioTooth {
  return { pd: Array(SITES).fill(null), bop: Array(SITES).fill(false) }
}

export function getTooth(chart: PerioChart | undefined, tooth: string): PerioTooth {
  const t = chart?.teeth[tooth]
  if (!t) return emptyTooth()
  return {
    ...t,
    pd: Array.from({ length: SITES }, (_, i) => t.pd?.[i] ?? null),
    bop: Array.from({ length: SITES }, (_, i) => !!t.bop?.[i]),
  }
}

export function setTooth(chart: PerioChart | undefined, tooth: string, value: PerioTooth): PerioChart {
  return { teeth: { ...(chart?.teeth ?? {}), [tooth]: value } }
}

export function isMolar(tooth: string): boolean {
  return Number(tooth[1]) >= 6
}

/** true se il dente è superiore (quadranti 1 e 2). */
export function isUpper(tooth: string): boolean {
  return tooth[0] === '1' || tooth[0] === '2'
}

/** Nome del lato interno: palatale sopra, linguale sotto. */
export function innerName(tooth: string): string {
  return isUpper(tooth) ? 'palatale' : 'linguale'
}

export function maxDepth(t: PerioTooth | undefined): number | null {
  if (!t || t.missing) return null
  const vals = t.pd.filter((v): v is number => v != null)
  return vals.length ? Math.max(...vals) : null
}

export interface PerioStats {
  /** Siti misurati. */
  sites: number
  teeth: number
  missing: number
  /** Siti con tasca ≥ 4 mm. */
  pockets4: number
  /** Siti con tasca ≥ 6 mm. */
  pockets6: number
  /** Percentuale siti sanguinanti sui siti misurati (0–100). */
  bopPercent: number | null
  meanDepth: number | null
}

export function perioStats(chart: PerioChart | undefined): PerioStats {
  let sites = 0, teeth = 0, missing = 0, p4 = 0, p6 = 0, bop = 0, sum = 0
  for (const t of Object.values(chart?.teeth ?? {})) {
    if (t.missing) {
      missing++
      continue
    }
    let measured = false
    t.pd.forEach((v, i) => {
      if (v == null) return
      measured = true
      sites++
      sum += v
      if (v >= 4) p4++
      if (v >= 6) p6++
      if (t.bop?.[i]) bop++
    })
    if (measured) teeth++
  }
  return {
    sites,
    teeth,
    missing,
    pockets4: p4,
    pockets6: p6,
    bopPercent: sites ? Math.round((bop / sites) * 100) : null,
    meanDepth: sites ? Math.round((sum / sites) * 10) / 10 : null,
  }
}

export function hasPerioData(chart: PerioChart | undefined): boolean {
  return Object.values(chart?.teeth ?? {}).some((t) => t.missing || t.pd.some((v) => v != null))
}

export type Trend = 'better' | 'worse' | 'same' | 'new'

/**
 * Confronto di un sito con la visita precedente: una variazione di 1 mm è
 * nel margine di errore della sonda, quindi conta solo da 2 mm in su.
 */
export function siteTrend(now: number | null, before: number | null | undefined): Trend | null {
  if (now == null) return null
  if (before == null) return 'new'
  const d = now - before
  if (d <= -2) return 'better'
  if (d >= 2) return 'worse'
  return 'same'
}

export interface PerioComparison {
  better: number
  worse: number
  same: number
  /** Denti con almeno un sito peggiorato, in ordine di arcata. */
  worseTeeth: string[]
}

export function comparePerio(now: PerioChart | undefined, before: PerioChart | undefined): PerioComparison {
  const res: PerioComparison = { better: 0, worse: 0, same: 0, worseTeeth: [] }
  for (const tooth of [...UPPER, ...LOWER]) {
    const a = now?.teeth[tooth]
    const b = before?.teeth[tooth]
    if (!a || a.missing || !b || b.missing) continue
    let worse = false
    a.pd.forEach((v, i) => {
      const tr = siteTrend(v, b.pd[i])
      if (tr === 'better') res.better++
      else if (tr === 'worse') {
        res.worse++
        worse = true
      } else if (tr === 'same') res.same++
    })
    if (worse) res.worseTeeth.push(tooth)
  }
  return res
}

/** Riassunto di una riga, per scheda paziente e "volta scorsa". */
export function perioSummary(chart: PerioChart | undefined): string {
  const s = perioStats(chart)
  if (!s.sites) return s.missing ? `${s.missing} denti assenti` : ''
  const parts = [`${s.pockets4} siti ≥ 4 mm`]
  if (s.pockets6) parts.push(`${s.pockets6} ≥ 6 mm`)
  if (s.bopPercent != null) parts.push(`sanguinamento ${s.bopPercent}%`)
  return parts.join(' · ')
}

/** Sito successivo nell'ordine di registrazione (salta i denti assenti). */
export function nextSite(chart: PerioChart | undefined, tooth: string, site: number): { tooth: string; site: number } | null {
  if (site < SITES - 1) return { tooth, site: site + 1 }
  let i = CHART_ORDER.indexOf(tooth) + 1
  while (i < CHART_ORDER.length) {
    if (!chart?.teeth[CHART_ORDER[i]]?.missing) return { tooth: CHART_ORDER[i], site: 0 }
    i++
  }
  return null
}

/** Denti vicini nell'arcata (stessa arcata, posizione adiacente). */
function neighbours(a: string, b: string): boolean {
  for (const arch of [UPPER, LOWER]) {
    const i = arch.indexOf(a)
    const j = arch.indexOf(b)
    if (i >= 0 && j >= 0) return Math.abs(i - j) === 1
  }
  return false
}

/**
 * Raggruppa i denti in zone continue: ['36', '37', '46'] → "36-37, 46".
 * Dentro un quadrante la zona va dal numero più basso al più alto;
 * se passa la linea mediana segue l'arcata (es. "11-21").
 */
export function toothZones(teeth: string[]): string {
  const ordered = CHART_ORDER.filter((t) => teeth.includes(t))
  const runs: string[][] = []
  for (const t of ordered) {
    const last = runs.at(-1)
    if (last && neighbours(last.at(-1)!, t)) last.push(t)
    else runs.push([t])
  }
  return runs
    .map((r) => {
      if (r.length === 1) return r[0]
      const a = r[0]
      const b = r.at(-1)!
      if (a[0] === b[0]) return Number(a) < Number(b) ? `${a}-${b}` : `${b}-${a}`
      return `${a}-${b}`
    })
    .join(', ')
}

export interface PerioWorsening {
  /** Denti con almeno un sito peggiorato di 2 mm o più. */
  teeth: string[]
  /** Data dell'ultimo sondaggio. */
  date: string
  /** Data del sondaggio con cui è stato confrontato. */
  previousDate: string
}

/**
 * "Prepara la seduta": confronta gli ultimi due sondaggi del paziente
 * (visite con grafico, dalla più recente) e dice dove le tasche sono peggiorate.
 */
export function perioWorsening(visits: { date: string; perio?: PerioChart }[]): PerioWorsening | undefined {
  const withChart = visits
    .filter((v) => hasPerioData(v.perio))
    .sort((a, b) => b.date.localeCompare(a.date))
  if (withChart.length < 2) return undefined
  const [now, before] = withChart
  const { worseTeeth } = comparePerio(now.perio, before.perio)
  if (!worseTeeth.length) return undefined
  return { teeth: worseTeeth, date: now.date, previousDate: before.date }
}

/** Frase per "Da preparare", es. "Tasche peggiorate in 36-37: ricontrollare al sondaggio". */
export function perioPrepareNote(visits: { date: string; perio?: PerioChart }[]): string | undefined {
  const w = perioWorsening(visits)
  if (!w) return undefined
  return `Tasche peggiorate in ${toothZones(w.teeth)}: ricontrollare al sondaggio`
}
