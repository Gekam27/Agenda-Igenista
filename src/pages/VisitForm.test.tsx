/** VisitForm con lo store vero (IndexedDB finto) e dati sintetici: interruzioni, modifiche concorrenti, omonimi. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgendaStore } from '../data/dexieStore'

const h = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('../data', () => ({
  get store() {
    return h.store
  },
  get vault() {
    return (h.store as AgendaStore).vault
  },
}))
const { VisitForm } = await import('./VisitForm')
const { ToastProvider } = await import('../ui/Feedback')
const { freshStore } = await import('../test/helpers')

const S = () => h.store as AgendaStore
function Where() {
  const l = useLocation()
  return <output data-testid="where">{l.pathname + l.search}</output>
}
function open(url: string) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/prima', url]} initialIndex={1}>
        <Where />
        <Routes>
          <Route path="/prima" element={<p>prima</p>} />
          <Route path="/pazienti/:id/visita" element={<VisitForm />} />
          <Route path="/pazienti/:id/visita/:visitId" element={<VisitForm />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
}
const notes = () => screen.findByLabelText('Note cliniche')
const write = async (text: string) => fireEvent.change(await notes(), { target: { value: text } })
const background = () => act(async () => void window.dispatchEvent(new Event('pagehide')))
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 150)))
const pressSave = () => fireEvent.click(screen.getByRole('button', { name: /^Salva/ }))

let pid = ''
beforeEach(async () => {
  h.store = (await freshStore()).store
  pid = (await S().patients.save({ firstName: 'Mario', lastName: 'Prova', birthDate: '1970-01-02', studioIds: [] })).id
})
afterEach(cleanup)

async function appt(patientId = pid) {
  return S().appointments.save({ patientId, date: '2026-12-01', time: '09:00', durationMin: 30, studioId: 's', treatmentTypeId: 't', status: 'previsto' })
}

describe('interruzioni', () => {
  it("l'app va in background: le note sono salvate, una volta sola, e l'indirizzo riapre quella visita", async () => {
    open(`/pazienti/${pid}/visita`)
    await write('appunti a metà')
    await background()
    await waitFor(async () => expect((await S().visits.byPatient(pid)).map((v) => v.notes)).toEqual(['appunti a metà']))
    const [v] = await S().visits.byPatient(pid)
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain(`visita=${v.id}`))
    await write('appunti a metà, finiti')
    pressSave()
    await screen.findByText('prima')
    expect((await S().visits.byPatient(pid)).map((x) => x.notes)).toEqual(['appunti a metà, finiti'])
  })

  it("il salvataggio automatico non segna fatto l'appuntamento; il pulsante sì", async () => {
    const a = await appt()
    open(`/pazienti/${pid}/visita?appt=${a.id}`)
    await write('x')
    await background()
    await waitFor(async () => expect(await S().visits.byAppointment(a.id)).toBeDefined())
    expect((await S().appointments.get(a.id))?.status).toBe('previsto')
    pressSave()
    await screen.findByText('prima')
    expect((await S().appointments.get(a.id))?.status).toBe('fatto')
    expect(await S().visits.byPatient(pid)).toHaveLength(1)
  })

  it('modulo aperto e non toccato: in background non si crea niente', async () => {
    open(`/pazienti/${pid}/visita`)
    await notes()
    await background()
    await settle()
    expect(await S().visits.byPatient(pid)).toEqual([])
  })
})

describe('modifiche da un altro dispositivo', () => {
  it('note cambiate altrove: si vede l’altra versione, poi si decide', async () => {
    const v = await S().visits.save({ patientId: pid, date: '2026-12-01', notes: 'base' })
    open(`/pazienti/${pid}/visita/${v.id}`)
    await waitFor(async () => expect(((await notes()) as HTMLTextAreaElement).value).toBe('base'))
    await S().visits.save({ ...v, notes: 'dal tablet', nextTime: 'filo' })
    await write('dal telefono')
    pressSave()
    expect(await screen.findByText('dal tablet')).toBeInTheDocument()
    expect((await S().visits.get(v.id))?.notes).toBe('dal tablet')
    pressSave()
    await screen.findByText('prima')
    expect(await S().visits.get(v.id)).toMatchObject({ notes: 'dal telefono', nextTime: 'filo' })
  })

  it('la poltrona ha già creato la visita di questo appuntamento: nessuna seconda visita', async () => {
    const a = await appt()
    open(`/pazienti/${pid}/visita?appt=${a.id}`)
    await notes()
    await S().visits.save({ patientId: pid, appointmentId: a.id, date: a.date, notes: 'dalla poltrona' })
    fireEvent.change(screen.getByLabelText('Indice di placca (%)'), { target: { value: '30' } })
    pressSave()
    await screen.findByText('prima')
    expect(await S().visits.byPatient(pid)).toMatchObject([{ notes: 'dalla poltrona', plaqueIndex: 30 }])
  })

  it('visita eliminata altrove: non torna da sola, solo premendo Salva di nuovo', async () => {
    const v = await S().visits.save({ patientId: pid, date: '2026-12-01', notes: 'base' })
    open(`/pazienti/${pid}/visita/${v.id}`)
    await write('modifica')
    await S().visits.remove(v.id)
    await background()
    expect(await screen.findByText(/eliminata mentre la modificavi/)).toBeInTheDocument()
    await background()
    await settle()
    expect(await S().visits.byPatient(pid)).toEqual([])
    pressSave()
    await screen.findByText('prima')
    expect(await S().visits.byPatient(pid)).toMatchObject([{ notes: 'modifica' }])
  })

  it('paziente cancellato altrove: il modulo si chiude e non lascia visite orfane', async () => {
    open(`/pazienti/${pid}/visita`)
    await write('x')
    await act(async () => S().patients.remove(pid))
    expect(await screen.findByText('Paziente non trovato')).toBeInTheDocument()
    await background()
    await settle()
    expect(await S().visits.byPatient(pid)).toEqual([])
  })
})

describe('omonimi e indirizzi sbagliati', () => {
  it('in testata nome e data di nascita', async () => {
    open(`/pazienti/${pid}/visita`)
    expect(await screen.findByText('Mario Prova · 02/01/1970')).toBeInTheDocument()
  })

  it('visita di un altro paziente: non si apre in questa cartella', async () => {
    const other = await S().patients.save({ firstName: 'Mario', lastName: 'Prova', studioIds: [] })
    const v = await S().visits.save({ patientId: other.id, date: '2026-12-01', notes: 'di un altro' })
    open(`/pazienti/${pid}/visita/${v.id}`)
    expect(await screen.findByText('Visita non disponibile')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('di un altro')).toBeNull()
  })

  it("appuntamento passato a un omonimo: modificare la vecchia visita non segna fatto l'appuntamento dell'altro", async () => {
    const a = await appt()
    const v = await S().visits.save({ patientId: pid, appointmentId: a.id, date: a.date, notes: 'x' })
    const other = await S().patients.save({ firstName: 'Mario', lastName: 'Prova', studioIds: [] })
    await S().appointments.save({ ...a, patientId: other.id })
    open(`/pazienti/${pid}/visita/${v.id}`)
    await write('y')
    pressSave()
    await screen.findByText('prima')
    expect((await S().appointments.get(a.id))?.status).toBe('previsto')
  })
})
