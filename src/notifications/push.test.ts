import { describe, expect, it } from 'vitest'
import { base64UrlToBytes, pushRow, pushWeekdays } from './push'

describe('notifica del mattino ad app chiusa', () => {
  it('converte la chiave VAPID', () => {
    expect([...base64UrlToBytes('AQID_-8')]).toEqual([1, 2, 3, 255, 239])
  })

  it('arriva nei giorni degli studi, o da lunedì a sabato', () => {
    expect(pushWeekdays([{ weekdays: [4, 1] }, { weekdays: [1, 3] }, { weekdays: [6], archived: true }])).toEqual([1, 3, 4])
    expect(pushWeekdays([])).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('manda al server solo indirizzo, ora, fuso e giorni', () => {
    const row = pushRow({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'k', auth: 'a' } }, '07:00', [1, 2], 'Europe/Rome')
    expect(row).toEqual({
      endpoint: 'https://web.push.apple.com/x',
      p256dh: 'k',
      auth: 'a',
      morning_time: '07:00',
      time_zone: 'Europe/Rome',
      weekdays: [1, 2],
      enabled: true,
    })
    expect(() => pushRow({ endpoint: 'https://x' }, '07:00', [], 'UTC')).toThrow()
  })
})
