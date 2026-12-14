import { describe, expect, it } from 'vitest'
import { formatNative } from './NativeDateTime'

describe('data e ora in italiano', () => {
  it('formatta indipendentemente dalla lingua del browser', () => {
    expect(formatNative('date', '2026-12-14')).toBe('lun 14 dic 2026')
    expect(formatNative('time', '09:00')).toBe('09:00')
    expect(formatNative('date', '')).toBe('Scegli il giorno')
  })
})
