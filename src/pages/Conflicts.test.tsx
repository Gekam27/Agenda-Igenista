/** "Da rivedere" insieme a link e consensi: confermare la cancellazione di un paziente chiude prima i suoi link. Dati sintetici, server finto. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgendaStore } from '../data/dexieStore'
import type { ShareRecord } from '../data/types'

const h = vi.hoisted(() => ({ store: undefined as unknown, open: new Set<string>(), online: true }))
vi.mock('../data', () => ({
  get store() {
    return h.store
  },
}))
vi.mock('../share/link', () => ({
  revokeShareLink: async (id: string) => {
    if (!h.online) throw new Error('Nessuna connessione')
    h.open.delete(id)
  },
}))
const { ConflictsPage } = await import('./Conflicts')
const { conflictDiff, hiddenDiff } = await import('../domain/conflictFields')
const { conflictRecord } = await import('../data/conflictRecord')
const { ToastProvider } = await import('../ui/Feedback')
const { freshStore } = await import('../test/helpers')
const S = () => h.store as AgendaStore

let pid: string
let asked: string[]
let answer: (q: string) => boolean
beforeEach(async () => {
  h.store = (await freshStore()).store
  h.open = new Set(['link-1'])
  h.online = true
  asked = []
  answer = () => true
  vi.stubGlobal('confirm', (q: string) => (asked.push(q), answer(q)))
  pid = (await S().patients.save({ firstName: 'Ada', lastName: 'Finta', studioIds: [] } as never)).id
  await S().shares.add({
    patientId: pid, date: '2026-12-02', recipient: 'Dott. Finto', recipientRole: 'dentista', fields: [], photoIds: [], visitCount: 0, method: 'link',
    fileName: 'x.pdf', linkId: 'link-1', linkExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  } as Omit<ShareRecord, 'id' | 'createdAt' | 'updatedAt'>)
  const rec = await conflictRecord('patients', pid, { kind: 'deleted-elsewhere', lostAt: '2026-12-03T10:00:00.000Z', lostVer: 'v1' })
  await S().db.conflicts.put(await S().encodeRow('conflicts', rec as never))
  render(<MemoryRouter><ToastProvider><ConflictsPage /></ToastProvider></MemoryRouter>)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const conferma = async () => fireEvent.click(await screen.findByRole('button', { name: 'Conferma la cancellazione' }))

it('conferma della cancellazione: il link già mandato si chiude, poi la scheda sparisce', async () => {
  await conferma()
  await waitFor(async () => expect(await S().patients.get(pid)).toBeUndefined())
  expect(h.open.size).toBe(0)
  expect(asked).toHaveLength(1)
})

it('senza rete avvisa del link ancora attivo; rinunciando non cancella niente e la voce resta', async () => {
  h.online = false
  answer = (q) => !q.includes('ancora attivo')
  await conferma()
  await waitFor(() => expect(asked).toHaveLength(2))
  expect(await S().patients.get(pid)).toBeDefined()
  expect(await S().conflicts.count()).toBe(1)
})

it('"Lascia cancellato" su una scheda tolta da un ripristino: chiude il link rimasto e toglie registro e appuntamenti', async () => {
  const s = S()
  const row = (await s.db.patients.get(pid))!
  await s.appointments.save({ patientId: pid, studioId: 's', treatmentTypeId: 't', date: '2026-12-01', time: '09:00', durationMin: 30, status: 'fatto' } as never)
  // La scheda sparisce da sola (lapide arrivata dal cloud), i suoi dati restano.
  await s.db.conflicts.clear()
  await s.db.patients.delete(pid)
  await s.db.graves.put({ tbl: 'patients', id: pid, at: '2026-12-04T10:00:00.000Z' } as never)
  const c = await conflictRecord('patients', pid, { kind: 'edit', lostAt: row.updatedAt, lostVer: row.ver, lostRow: row as never })
  await s.db.conflicts.put(await s.encodeRow('conflicts', c as never))
  s.notifyChanged()
  fireEvent.click(await screen.findByRole('button', { name: 'Lascia cancellato' }))
  await waitFor(async () => expect(await s.shares.byPatient(pid)).toHaveLength(0))
  expect(h.open.size).toBe(0)
  expect(await s.appointments.byPatient(pid)).toHaveLength(0)
  expect(await s.appointments.worked('2026-12-01', '2026-12-31')).toHaveLength(1) // il compenso maturato resta
})

it('i campi nuovi di consensi, condivisioni e compensi non compaiono con il nome interno', () => {
  const names = { studio: () => undefined, treatment: () => undefined, patient: () => undefined }
  const lost = {
    revokes: ['foto'], follows: ['a1'], consentElsewhere: true, delivery: 'in-corso', consentsSeen: ['a1'],
    pay: { model: 'ora', amount: 30, previous: [{ model: 'ora', amount: 25, until: '2026-05', shiftMin: 240 }] },
  }
  const diff = conflictDiff(lost, {}, names)
  expect(diff.map((d) => d.label)).toEqual(['Revoca di', 'Consenso raccolto in altro modo', 'Invio', 'Compenso'])
  expect(diff.map((d) => d.lost).join(' ')).not.toMatch(/previous|until|shiftMin|in-corso/)
  expect(hiddenDiff(lost, {})).toHaveLength(2)
})
