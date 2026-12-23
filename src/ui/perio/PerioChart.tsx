import { useEffect, useRef } from 'react'
import type { PerioChart as Chart } from '../../data/types'
import { depthLevel, getTooth, LOWER, maxDepth, siteTrend, UPPER } from '../../domain/perio'

/**
 * Grafico del sondaggio: le due arcate viste di fronte al paziente.
 * Ogni dente ha 3 caselle vestibolari e 3 linguali/palatali colorate per profondità
 * (o, in modalità confronto, per variazione rispetto alla visita precedente).
 */

const W = 40 // larghezza colonna dente
const CELL_H = 20
const BODY_H = 26
const GAP = 4
const LEFT = 18 // margine per le etichette V / P / L
const ARCH_GAP = 30
const TOP = 16 // spazio per l'etichetta dell'arcata superiore

export type ChartMode = 'depth' | 'compare'

interface Props {
  chart?: Chart
  previous?: Chart
  mode?: ChartMode
  /** Dente e sito evidenziati (inserimento in corso). */
  current?: { tooth: string; site: number }
  onSelect?: (tooth: string, site: number) => void
}

/** Indici dei siti da sinistra a destra per un dente, lato esterno o interno. */
function siteOrder(tooth: string, inner: boolean): number[] {
  const leftSide = tooth[0] === '1' || tooth[0] === '4'
  const base = leftSide ? [0, 1, 2] : [2, 1, 0]
  return inner ? base.map((i) => i + 3) : base
}

function cellClass(mode: ChartMode, now: number | null, before: number | null | undefined): string {
  if (mode === 'compare') {
    const t = siteTrend(now, before)
    return t ? `pc-trend-${t}` : 'pc-none'
  }
  return `pc-${depthLevel(now)}`
}

export function PerioChart({ chart, previous, mode = 'depth', current, onSelect }: Props) {
  const width = LEFT + W * 16
  const archH = CELL_H * 2 + BODY_H + GAP * 2
  const height = TOP + archH * 2 + ARCH_GAP
  const scroller = useRef<HTMLDivElement>(null)

  // Tiene in vista il dente su cui si sta lavorando.
  useEffect(() => {
    const el = scroller.current?.querySelector('[data-current="true"]')
    if (el && 'scrollIntoView' in el) (el as Element).scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [current?.tooth])

  const renderArch = (teeth: string[], upper: boolean, y0: number) => {
    // Sopra: esterno in alto. Sotto: interno in alto, esterno in basso.
    const topInner = !upper
    const yTop = y0
    const yBody = y0 + CELL_H + GAP
    const yBottom = yBody + BODY_H + GAP
    return (
      <g>
        <text className="pc-side" x={2} y={yTop + CELL_H / 2 + 4}>{upper ? 'V' : 'L'}</text>
        <text className="pc-side" x={2} y={yBottom + CELL_H / 2 + 4}>{upper ? 'P' : 'V'}</text>
        {teeth.map((tooth, col) => {
          const x = LEFT + col * W
          const t = getTooth(chart, tooth)
          const p = previous ? getTooth(previous, tooth) : undefined
          const isCur = current?.tooth === tooth
          const rows: [number, boolean][] = [
            [yTop, topInner],
            [yBottom, !topInner],
          ]
          const max = maxDepth(t)
          return (
            <g key={tooth} data-current={isCur ? 'true' : undefined}>
              <rect
                className={`pc-body${t.missing ? ' pc-missing' : ''}${isCur ? ' pc-current' : ''}`}
                x={x + 3}
                y={yBody}
                width={W - 6}
                height={BODY_H}
                rx={7}
                onClick={onSelect ? () => onSelect(tooth, 0) : undefined}
              />
              <text className="pc-num" x={x + W / 2} y={yBody + BODY_H / 2 + 4.5} onClick={onSelect ? () => onSelect(tooth, 0) : undefined}>
                {t.missing ? '×' : tooth}
              </text>
              {!t.missing &&
                rows.map(([y, inner]) =>
                  siteOrder(tooth, inner).map((site, k) => {
                    const v = t.pd[site]
                    const cx = x + 2 + k * ((W - 4) / 3)
                    const cw = (W - 4) / 3 - 1
                    const sel = isCur && current?.site === site
                    const outerEdge = upper ? !inner : !inner
                    const bopY = (upper ? !inner : inner) ? y - 2.5 : y + CELL_H + 2.5
                    return (
                      <g key={site} onClick={onSelect ? () => onSelect(tooth, site) : undefined} className="pc-site">
                        <rect className={`pc-cell ${cellClass(mode, v, p?.missing ? null : p?.pd[site])}${sel ? ' pc-sel' : ''}`} x={cx} y={y} width={cw} height={CELL_H} rx={3} />
                        {v != null && (
                          <text className="pc-val" x={cx + cw / 2} y={y + CELL_H / 2 + 4}>
                            {v}
                          </text>
                        )}
                        {t.bop[site] && <circle className="pc-bop" cx={cx + cw / 2} cy={bopY} r={2.2} data-edge={outerEdge} />}
                      </g>
                    )
                  }),
                )}
              {max != null && max >= 4 && mode === 'depth' && <title>{`Dente ${tooth}: fino a ${max} mm`}</title>}
            </g>
          )
        })}
      </g>
    )
  }

  return (
    <div className="perio-chart" ref={scroller} role="group" aria-label="Cartella parodontale" tabIndex={0}>
      <svg viewBox={`0 -4 ${width} ${height + 8}`} role="img" aria-label="Sondaggio parodontale, arcata superiore e inferiore">
        <text className="pc-arch" x={LEFT} y={TOP - 6}>Arcata superiore</text>
        {renderArch(UPPER, true, TOP)}
        <line className="pc-mid" x1={LEFT + W * 8} x2={LEFT + W * 8} y1={TOP - 2} y2={height + 4} />
        <text className="pc-arch" x={LEFT} y={TOP + archH + ARCH_GAP - 8}>Arcata inferiore</text>
        {renderArch(LOWER, false, TOP + archH + ARCH_GAP)}
      </svg>
    </div>
  )
}

export function PerioLegend({ mode }: { mode: ChartMode }) {
  const items =
    mode === 'depth'
      ? [
          ['pc-healthy', 'fino a 3 mm'],
          ['pc-moderate', '4–5 mm'],
          ['pc-deep', '6 mm e oltre'],
        ]
      : [
          ['pc-trend-better', 'migliorato (≥ 2 mm)'],
          ['pc-trend-same', 'stabile'],
          ['pc-trend-worse', 'peggiorato (≥ 2 mm)'],
        ]
  return (
    <div className="perio-legend small muted">
      {items.map(([c, l]) => (
        <span key={c} className="row" style={{ gap: 6 }}>
          <svg width="14" height="14" aria-hidden="true"><rect className={`pc-cell ${c}`} x="1" y="1" width="12" height="12" rx="3" /></svg>
          {l}
        </span>
      ))}
      <span className="row" style={{ gap: 6 }}>
        <svg width="10" height="10" aria-hidden="true"><circle className="pc-bop" cx="5" cy="5" r="3.5" /></svg>
        sanguina
      </span>
    </div>
  )
}
