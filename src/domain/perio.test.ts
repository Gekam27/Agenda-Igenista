import { describe, expect, it } from 'vitest'
import type { PerioChart } from '../data/types'
import { CHART_ORDER, comparePerio, depthLevel, emptyTooth, nextSite, perioStats, perioSummary, setTooth, siteTrend } from './perio'

const tooth = (pd: (number | null)[], bop: boolean[] = []) => ({ ...emptyTooth(), pd, bop: Array.from({ length: 6 }, (_, i) => !!bop[i]) })

describe('sondaggio parodontale', () => {
  it('ha 32 denti nell’ordine di registrazione', () => {
    expect(CHART_ORDER).toHaveLength(32)
    expect(CHART_ORDER[0]).toBe('18')
    expect(CHART_ORDER[15]).toBe('28')
    expect(CHART_ORDER[16]).toBe('38')
    expect(CHART_ORDER[31]).toBe('48')
  })

  it('classifica le profondità', () => {
    expect(depthLevel(null)).toBe('none')
    expect(depthLevel(3)).toBe('healthy')
    expect(depthLevel(4)).toBe('moderate')
    expect(depthLevel(5)).toBe('moderate')
    expect(depthLevel(6)).toBe('deep')
  })

  it('calcola le statistiche e ignora i denti assenti', () => {
    let c: PerioChart = { teeth: {} }
    c = setTooth(c, '16', tooth([3, 4, 6, 2, null, 3], [false, true, true]))
    c = setTooth(c, '17', { ...emptyTooth(), pd: [9, 9, 9, 9, 9, 9], missing: true })
    const s = perioStats(c)
    expect(s.sites).toBe(5)
    expect(s.teeth).toBe(1)
    expect(s.missing).toBe(1)
    expect(s.pockets4).toBe(2)
    expect(s.pockets6).toBe(1)
    expect(s.bopPercent).toBe(40)
    expect(s.meanDepth).toBe(3.6)
    expect(perioSummary(c)).toBe('2 siti ≥ 4 mm · 1 ≥ 6 mm · sanguinamento 40%')
  })

  it('confronta con la visita precedente con soglia di 2 mm', () => {
    expect(siteTrend(3, 5)).toBe('better')
    expect(siteTrend(4, 5)).toBe('same')
    expect(siteTrend(6, 4)).toBe('worse')
    expect(siteTrend(4, null)).toBe('new')
    const before = setTooth(undefined, '36', tooth([3, 3, 3, 5, 5, 5]))
    const now = setTooth(undefined, '36', tooth([5, 3, 3, 3, 5, 5]))
    expect(comparePerio(now, before)).toEqual({ better: 1, worse: 1, same: 4, worseTeeth: ['36'] })
  })

  it('passa al sito e al dente successivo saltando gli assenti', () => {
    expect(nextSite(undefined, '18', 2)).toEqual({ tooth: '18', site: 3 })
    const c = setTooth(undefined, '17', { ...emptyTooth(), missing: true })
    expect(nextSite(c, '18', 5)).toEqual({ tooth: '16', site: 0 })
    expect(nextSite(c, '28', 5)).toEqual({ tooth: '38', site: 0 })
    expect(nextSite(c, '48', 5)).toBeNull()
  })
})
