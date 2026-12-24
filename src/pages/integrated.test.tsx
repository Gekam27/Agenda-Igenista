/** Difetti trovati dalla revisione dell'app integrata (24/12/2026). Dati inventati. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgendaStore } from '../data/dexieStore'

const h = vi.hoisted(() => ({ store: undefined as unknown, push: undefined as undefined | (() => void) }))
vi.mock('../data', async (orig) => ({
  ...(await orig<object>()),
  get store() { return h.store },
  get vault() { return (h.store as AgendaStore).vault },
}))
vi.mock('../notifications/push', async (orig) => ({
  ...(await orig<object>()),
  pushAvailability: () => 'ok',
  enablePush: () => new Promise<void>((r) => (h.push = r)),
  refreshMorningPush: async () => {},
}))
vi.mock('./Sync', () => ({ SyncSection: () => null }))
vi.mock('../sync', () => ({ syncNow: async () => ({ state: 'off' }) }))
vi.mock('../sync/leave', () => ({ leaveAccount: async () => {} }))
const { createDexieStore } = await import('../data/dexieStore')
const { VisitForm } = await import('./VisitForm')
const { Settings } = await import('./Settings')
const { Oggi } = await import('./Oggi')
const { ToastProvider } = await import('../ui/Feedback')
const { closeRefusedLinks } = await import('../share/consentLinks')
const { today } = await import('../domain/dates')

const S = () => h.store as AgendaStore
let other: AgendaStore
let n = 0
beforeEach(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  HTMLElement.prototype.scrollIntoView = () => {}
  window.confirm = () => true
  sessionStorage.clear()
  const dbName = `integrata-${Date.now()}-${n++}`
  h.store = createDexieStore({ dbName, fastKdfForTests: true })
  await S().vault.setUp('frase segreta di prova')
  other = createDexieStore({ dbName, fastKdfForTests: true }) as AgendaStore
  await other.vault.unlock('frase segreta di prova')
})
afterEach(cleanup)
const show = (path: string) =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/prima', path]} initialIndex={1}>
        <Routes>
          <Route path="/imp" element={<Settings />} />
          <Route path="/" element={<Oggi />} />
          <Route path="/pazienti/:id/visita" element={<VisitForm />} />
          <Route path="*" element={<p>prima</p>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )

async function patient() {
  const st = await S().studios.save({ name: 'Uno', color: '#112233', weekdays: [] })
  const p = await S().patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [st.id], phone: '333 1234567' })
  return { st, p }
}
it('visita eliminata dal modulo con un avviso aperto: il testo non torna riaprendo l’appuntamento', async () => {
  const { st, p } = await patient()
  const t = await S().treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: 'x' })
  const a = await S().appointments.save({ patientId: p.id, studioId: st.id, treatmentTypeId: t.id, date: today(), time: '09:00', durationMin: 40, status: 'previsto' })
  const v = await S().visits.save({ patientId: p.id, appointmentId: a.id, date: today(), notes: 'inizio' })
  const url = `/pazienti/${p.id}/visita?appt=${a.id}`
  show(url)
  const box = await screen.findByLabelText('Note cliniche')
  await other.visits.save({ ...v, notes: 'altro telefono' })
  fireEvent.change(box, { target: { value: 'testo da buttare' } })
  fireEvent.click(screen.getByRole('button', { name: /^Salva/ }))
  await screen.findByText(/è cambiata altrove/)
  await waitFor(() => expect(sessionStorage.length).toBe(1))
  fireEvent.click(screen.getByRole('button', { name: 'Elimina' }))
  await screen.findByText('prima')
  expect(await S().visits.get(v.id)).toBeUndefined()
  cleanup()
  show(url)
  expect((await screen.findByLabelText<HTMLTextAreaElement>('Note cliniche')).value).toBe('')
})

it('impostazioni: attivare la notifica (rete lenta) non annulla una scelta fatta intanto', async () => {
  show('/imp')
  fireEvent.click(await screen.findByLabelText('Buongiorno anche ad app chiusa'))
  await waitFor(() => expect(h.push).toBeTruthy())
  fireEvent.change(screen.getByLabelText('Richiamo predefinito in mesi'), { target: { value: '3' } })
  await waitFor(async () => expect((await S().settings.get()).recallMonthsDefault).toBe(3))
  await act(async () => h.push!())
  await waitFor(async () => expect((await S().settings.get()).pushMorning).toBe(true))
  expect((await S().settings.get()).recallMonthsDefault).toBe(3)
})

it('Oggi: «Non presentato» che non riesce lo dice', async () => {
  const { st, p } = await patient()
  const t = await S().treatmentTypes.save({ name: 'Igiene', durationMin: 40, color: 'x' })
  await S().appointments.save({ patientId: p.id, studioId: st.id, treatmentTypeId: t.id, date: today(), time: '09:00', durationMin: 40, status: 'previsto' })
  S().appointments.setStatus = async () => { throw new Error('Spazio esaurito') }
  show('/')
  fireEvent.click(await screen.findByRole('button', { name: /Gestisci seduta/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Non presentato' }))
  await new Promise((r) => setTimeout(r, 200))
  expect(document.body.textContent).toContain('Spazio esaurito')
})

it('ripristino di un backup: i link mandati dopo restano revocabili (o si avvisa)', async () => {
  const { p } = await patient()
  const file = await S().backup.exportAll()
  await S().shares.add({ patientId: p.id, date: today(), recipient: 'D', recipientRole: 'dentista', fields: [], photoIds: [], visitCount: 0, method: 'link', fileName: 'x', linkId: 'L', linkExpiresAt: new Date(Date.now() + 5 * 864e5).toISOString() })
  await S().backup.importAll(file, { passphrase: 'frase segreta di prova' })
  const base = { patientId: p.id, date: today(), textVersion: 't', text: 't', controller: 'c', signerName: 'n', signerRole: 'paziente' as const, signature: '' }
  await S().consents.save({ ...base, choices: { cura: true, foto: false, condivisione: false, promemoria: false } })
  const r = await closeRefusedLinks(S())
  expect(r.closed + r.left).toBe(1)
})
