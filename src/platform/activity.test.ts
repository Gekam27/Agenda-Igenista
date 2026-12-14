import { describe, expect, it } from 'vitest'
import { CHAIR_LOCK_MINUTES, effectiveLockMinutes, holdForChair, inChair, lastActivity, markActivity } from './activity'

describe('blocco automatico in poltrona', () => {
  it('in seduta il limite sale ad almeno 20 minuti, poi torna normale', () => {
    expect(effectiveLockMinutes(5, false)).toBe(5)
    expect(effectiveLockMinutes(5, true)).toBe(CHAIR_LOCK_MINUTES)
    expect(effectiveLockMinutes(30, true)).toBe(30)
    expect(effectiveLockMinutes(0, false)).toBe(5)
    expect(inChair()).toBe(false)
    const release = holdForChair()
    expect(inChair()).toBe(true)
    release()
    release() // due volte non rompe il conteggio
    expect(inChair()).toBe(false)
  })

  it('la dettatura conta come attività', async () => {
    const before = lastActivity()
    await new Promise((r) => setTimeout(r, 5))
    markActivity()
    expect(lastActivity()).toBeGreaterThan(before)
  })
})
