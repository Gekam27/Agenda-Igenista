import { afterEach, describe, expect, it } from 'vitest'
import { setTestMode, testModeOn, TEST_MODE_KEY } from './testMode'

afterEach(() => localStorage.clear())

describe('modalità di test', () => {
  it('spenta di default, si accende e si spegne solo sul dispositivo', () => {
    expect(testModeOn()).toBe(false)
    setTestMode(true)
    expect(localStorage.getItem(TEST_MODE_KEY)).toBe('1')
    expect(testModeOn()).toBe(true)
    setTestMode(false)
    expect(localStorage.getItem(TEST_MODE_KEY)).toBeNull()
    expect(testModeOn()).toBe(false)
  })
})
