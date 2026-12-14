import { describe, expect, it } from 'vitest'
import type { PerioChart } from '../data/types'
import { CHART_ORDER, comparePerio, depthLevel, emptyTooth, nextSite, perioPrepareNote, perioStats, perioSummary, perioWorsening, setTooth, siteTrend, toothZones } from './perio'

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

  it('raggruppa i denti in zone continue', () => {
    expect(toothZones(['37', '36', '46'])).toBe('36-37, 46')
    expect(toothZones(['47', '46', '45'])).toBe('45-47')
    expect(toothZones(['11', '21'])).toBe('11-21')
    expect(toothZones(['16', '14'])).toBe('16, 14')
    expect(toothZones([])).toBe('')
  })

  it('prepara la seduta confrontando gli ultimi due sondaggi', () => {
    let old: PerioChart = setTooth(undefined, '36', tooth([3, 3, 3, 3, 3, 3]))
    old = setTooth(old, '37', tooth([3, 3, 3, 3, 3, 3]))
    old = setTooth(old, '16', tooth([5, 5, 5, 5, 5, 5]))
    let last: PerioChart = setTooth(undefined, '36', tooth([5, 3, 3, 3, 3, 3]))
    last = setTooth(last, '37', tooth([3, 3, 6, 3, 3, 3]))
    last = setTooth(last, '16', tooth([3, 3, 3, 3, 3, 3]))
    const visits = [
      { date: '2026-11-02' }, // seduta senza sondaggio
      { date: '2026-06-10', perio: last },
      { date: '2025-12-01', perio: old },
    ]
    expect(perioWorsening(visits)).toEqual({ teeth: ['36', '37'], date: '2026-06-10', previousDate: '2025-12-01' })
    expect(perioPrepareNote(visits)).toBe('Tasche peggiorate in 36-37: ricontrollare al sondaggio')
    expect(perioPrepareNote(visits.slice(0, 2))).toBeUndefined()
    expect(perioPrepareNote([{ date: '2026-06-10', perio: old }, { date: '2025-12-01', perio: old }])).toBeUndefined()
  })
})
