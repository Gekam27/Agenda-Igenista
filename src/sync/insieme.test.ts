/** Interazioni fra compensi (PR 59), backup a flusso (PR 60) e "Da rivedere" (PR 62). Dati sintetici. */
import { expect, it } from 'vitest'
import { conflictRecord } from '../data/conflictRecord'
import { freshStore } from '../test/helpers'

const FROM = '2026-01-01'
const TO = '2026-12-31'

it('cancellazione confermata da "Da rivedere", backup su file e ripristino: compensi uguali, paziente sparito', async () => {
  const { store } = await freshStore()
  const p = await store.patients.save({ firstName: 'Ada', lastName: 'Sparita', studioIds: [] } as never)
  for (const [date, status] of [['2026-03-02', 'fatto'], ['2026-03-09', 'non_presentato'], ['2026-03-16', 'annullato']])
    await store.appointments.save({ patientId: p.id, studioId: 's', treatmentTypeId: 't', date, time: '09:00', durationMin: 45, status } as never)
  const paid = async (s: typeof store) => (await s.appointments.worked(FROM, TO)).filter((w) => w.status !== 'annullato').map((w) => [w.id, w.date, w.durationMin, w.status].join()).sort()
  const before = await paid(store)
  expect(before).toHaveLength(2)

  const c = await conflictRecord('patients', p.id, { kind: 'deleted-elsewhere', lostAt: '2026-04-01T10:00:00.000Z', lostVer: 'v' })
  await store.db.conflicts.put(await store.encodeRow('conflicts', c as never))
  await store.conflicts.resolve(c.id, 'apply-lost', (await store.patients.get(p.id))!.updatedAt)
  expect(await store.patients.get(p.id)).toBeUndefined()
  expect(await paid(store)).toEqual(before)

  const { blob } = await store.backup.exportFile()
  const { store: other } = await freshStore()
  await other.backup.importAll(blob as never, { passphrase: 'frase segreta di prova' })
  expect(await paid(other)).toEqual(before)
  expect(await other.patients.list({ includeArchived: true })).toHaveLength(0)
  expect(await other.appointments.range(FROM, TO)).toHaveLength(0)
  expect(JSON.stringify(await other.db.worked.toArray())).not.toContain(p.id)
})
