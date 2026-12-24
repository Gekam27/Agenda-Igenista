import { useState } from 'react'
import type { PerioChart as Chart } from '../../data/types'
import {
  CHART_ORDER,
  comparePerio,
  getTooth,
  hasPerioData,
  innerName,
  nextSite,
  perioStats,
  setTooth,
  SITE_LABELS,
  type PerioStats,
} from '../../domain/perio'
import { PerioChart, PerioLegend, type ChartMode } from './PerioChart'

/**
 * Inserimento del sondaggio: si tocca un dente (o si parte dal 18) e si
 * digitano le profondità sul tastierino grande; dopo ogni numero si passa
 * da solo al sito successivo, e alla fine dei 6 siti al dente successivo.
 */
export function PerioEditor({
  chart,
  previous,
  previousLabel,
  onChange,
  big = false,
}: {
  chart?: Chart
  previous?: Chart
  previousLabel?: string
  onChange: (c: Chart) => void
  /** Modalità poltrona: tasti più grandi. */
  big?: boolean
}) {
  const [cur, setCur] = useState<{ tooth: string; site: number }>({ tooth: CHART_ORDER[0], site: 0 })
  const [last, setLast] = useState<{ tooth: string; site: number }>()
  const [mode, setMode] = useState<ChartMode>('depth')
  const tooth = getTooth(chart, cur.tooth)

  const put = (value: number | null) => {
    const t = getTooth(chart, cur.tooth)
    const pd = [...t.pd]
    pd[cur.site] = value
    const next = setTooth(chart, cur.tooth, { ...t, pd, missing: false })
    onChange(next)
    setLast(cur)
    const n = nextSite(next, cur.tooth, cur.site)
    if (n) setCur(n)
  }

  const back = () => {
    if (cur.site > 0) return setCur({ ...cur, site: cur.site - 1 })
    const i = CHART_ORDER.indexOf(cur.tooth)
    if (i > 0) setCur({ tooth: CHART_ORDER[i - 1], site: 5 })
  }

  const toggleBop = () => {
    const target = last ?? cur
    const t = getTooth(chart, target.tooth)
    const bop = [...t.bop]
    bop[target.site] = !bop[target.site]
    onChange(setTooth(chart, target.tooth, { ...t, bop }))
  }

  const toggleMissing = () => {
    const t = getTooth(chart, cur.tooth)
    const next = setTooth(chart, cur.tooth, { ...t, missing: !t.missing })
    onChange(next)
    if (!t.missing) {
      const n = nextSite(next, cur.tooth, 5)
      if (n) setCur(n)
    }
  }

  const setMobility = (m: number) => {
    const t = getTooth(chart, cur.tooth)
    onChange(setTooth(chart, cur.tooth, { ...t, mobility: t.mobility === m ? undefined : m }))
  }

  const lastBop = last ? getTooth(chart, last.tooth).bop[last.site] : false
  const siteName = (s: number) => `${SITE_LABELS[s]} ${s < 3 ? 'vestibolare' : innerName(cur.tooth)}`
  const canCompare = hasPerioData(previous)

  return (
    <div className={`stack perio-editor${big ? ' perio-big' : ''}`}>
      {canCompare && (
        <div className="segmented" role="group" aria-label="Cosa mostrare">
          <button type="button" aria-pressed={mode === 'depth'} className={`btn ${mode === 'depth' ? 'btn-dark' : ''}`} onClick={() => setMode('depth')}>Profondità</button>
          <button type="button" aria-pressed={mode === 'compare'} className={`btn ${mode === 'compare' ? 'btn-dark' : ''}`} onClick={() => setMode('compare')}>
            Confronta con {previousLabel ?? 'la volta scorsa'}
          </button>
        </div>
      )}
      <PerioChart chart={chart} previous={previous} mode={mode} current={cur} onSelect={(t, s) => setCur({ tooth: t, site: s })} />
      <PerioLegend mode={mode} />
      <PerioSummary chart={chart} previous={canCompare ? previous : undefined} />

      <div className="perio-pad box stack-sm">
        <p className="strong perio-where" aria-live="polite">
          Dente <span className="serif perio-tooth">{cur.tooth}</span> {tooth.missing ? 'assente' : siteName(cur.site)}
        </p>
        <div className="perio-sites" role="group" aria-label="Siti del dente">
          {[0, 1, 2, 3, 4, 5].map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={s === cur.site}
              className={`perio-site-chip${s === cur.site ? ' active' : ''}${s === 3 ? ' gap' : ''}`}
              onClick={() => setCur({ ...cur, site: s })}
              aria-label={`Sito ${siteName(s)}: ${tooth.pd[s] ?? 'vuoto'}`}
            >
              <span className="small muted">{SITE_LABELS[s]}</span>
              {tooth.pd[s] ?? '·'}
            </button>
          ))}
        </div>
        <div className="perio-keys">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
            <button key={n} type="button" className={`btn perio-key pk-${n <= 3 ? 'ok' : n <= 5 ? 'mid' : 'deep'}`} onClick={() => put(n)} disabled={tooth.missing}>
              {n}
            </button>
          ))}
        </div>
        <div className="perio-actions">
          <button type="button" className="btn" onClick={back}>Indietro</button>
          <button type="button" className={`btn ${lastBop ? 'btn-bop-on' : ''}`} onClick={toggleBop}>
            Sanguina{last ? ` ${last.tooth} ${SITE_LABELS[last.site]}` : ''}{lastBop ? ' ✓' : ''}
          </button>
          <button type="button" className="btn" onClick={() => put(null)}>Salta</button>
          <button type="button" className="btn" onClick={toggleMissing}>{tooth.missing ? 'Dente presente' : 'Dente assente'}</button>
        </div>
        {!tooth.missing && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="small muted">Mobilità</span>
            {[1, 2, 3].map((m) => (
              <button key={m} type="button" aria-pressed={tooth.mobility === m} className={`btn ${tooth.mobility === m ? 'btn-dark' : ''}`} onClick={() => setMobility(m)}>
                {['I', 'II', 'III'][m - 1]}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function StatCell({ value, label, before }: { value: string; label: string; before?: string }) {
  return (
    <div>
      <p className="stat-value">{value}</p>
      <p className="stat-label">{label}{before != null ? ` · prima ${before}` : ''}</p>
    </div>
  )
}

function sameTeeth(previous: Chart, now: Chart | undefined): Chart {
  const measured = Object.entries(now?.teeth ?? {}).filter(([, t]) => !t.missing && t.pd.some((v) => v != null)).map(([k]) => k)
  return { teeth: Object.fromEntries(measured.filter((k) => previous.teeth[k]).map((k) => [k, previous.teeth[k]])) }
}

export function PerioSummary({ chart, previous }: { chart?: Chart; previous?: Chart }) {
  const s: PerioStats = perioStats(chart)
  if (!s.sites) return null
  // Se il sondaggio di oggi è ancora parziale, il "prima" conta solo gli stessi denti.
  const p = previous ? perioStats(sameTeeth(previous, chart)) : undefined
  const cmp = previous ? comparePerio(chart, previous) : undefined
  return (
    <div className="stack-sm">
      <div className="stats-row">
        <StatCell value={String(s.pockets4)} label="siti ≥ 4 mm" before={p?.sites ? String(p.pockets4) : undefined} />
        <StatCell value={String(s.pockets6)} label="siti ≥ 6 mm" before={p?.sites ? String(p.pockets6) : undefined} />
        <StatCell value={s.bopPercent != null ? `${s.bopPercent}%` : '—'} label="sanguinamento" before={p?.bopPercent != null ? `${p.bopPercent}%` : undefined} />
      </div>
      {cmp && (cmp.better || cmp.worse) ? (
        <p className="small soft">
          Rispetto alla volta scorsa: {cmp.better} siti migliorati, {cmp.worse} peggiorati
          {cmp.worseTeeth.length ? ` (denti ${cmp.worseTeeth.join(', ')})` : ''}.
        </p>
      ) : null}
    </div>
  )
}
