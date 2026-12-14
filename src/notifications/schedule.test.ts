import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../data/types'
import { freshStore } from '../test/helpers'
import { checkAndNotify, dueNotifications, morningMessage, type NotificationMessage } from './schedule'
import { lockedSource, unlockedSource } from './sources'

const at = (iso: string) => new Date(iso)
const s = (o: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, lastShown: {}, ...o })

describe('notifiche', () => {
  it('decide quali notifiche sono dovute', () => {
    expect(dueNotifications(at('2026-12-14T06:59:00'), s())).toEqual([])
    expect(dueNotifications(at('2026-12-14T07:00:00'), s())).toEqual(['morning'])
    expect(dueNotifications(at('2026-12-14T07:30:00'), s({ lastShown: { morning: '2026-12-14' } }))).toEqual([])
    expect(dueNotifications(at('2026-12-14T12:30:00'), s())).toEqual([]) // troppo tardi per il buongiorno
    expect(dueNotifications(at('2026-12-14T21:05:00'), s())).toEqual(['evening'])
    expect(dueNotifications(at('2026-12-20T21:05:00'), s())).toEqual(['evening', 'weekly']) // domenica
    expect(dueNotifications(at('2026-12-14T08:00:00'), s({ morningEnabled: false }))).toEqual([])
  })

  it('il testo non contiene mai nomi di pazienti', () => {
    const m = morningMessage({ count: 5, firstTime: '09:00', endTime: '15:30', studios: 1, studioNames: ['Studio 1'], prepareCount: 3 })!
    expect(m.body).toBe('Studio 1 · 5 pazienti dalle 9:00 alle 15:30. 3 cose da preparare.')
    expect(morningMessage(null)).toBeNull()
  })

  it('mostra una volta sola, con app sbloccata o bloccata', async () => {
    const { store, passphrase } = await freshStore()
    const st = await store.studios.save({ name: 'Studio 1', color: '#0f766e', weekdays: [1] })
    const p = await store.patients.save({ firstName: 'Marco', lastName: 'Rossi', studioIds: [st.id] })
    const t = await store.treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: '#000', prepare: 'Kit' })
    await store.appointments.save({ date: '2026-12-14', time: '09:00', durationMin: 40, studioId: st.id, patientId: p.id, treatmentTypeId: t.id, status: 'previsto' })

    const shown: NotificationMessage[] = []
    const show = async (m: NotificationMessage) => void shown.push(m)
    await checkAndNotify(unlockedSource(store), show, at('2026-12-14T07:01:00'))
    await checkAndNotify(unlockedSource(store), show, at('2026-12-14T07:02:00'))
    expect(shown).toHaveLength(1)
    expect(shown[0].body).toBe('Studio 1 · 1 paziente dalle 9:00 alle 9:40. 2 cose da preparare.')

    // Service worker: cassaforte bloccata, solo dati in chiaro, niente nomi di studio.
    store.vault.lock()
    await store.settings.save({ ...(await store.settings.get()), lastShown: {} })
    await checkAndNotify(lockedSource(store.db), show, at('2026-12-14T07:05:00'))
    expect(shown[1].body).toBe('1 paziente dalle 9:00 alle 9:40.')
    for (const name of ['Rossi', 'Marco']) expect(JSON.stringify(shown)).not.toContain(name)
    await store.vault.unlock(passphrase)
  })
})
