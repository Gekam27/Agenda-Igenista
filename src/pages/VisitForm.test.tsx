/** VisitForm con lo store vero (IndexedDB finto) e dati sintetici: interruzioni, modifiche concorrenti, omonimi. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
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
let jump: (to: string) => void = () => {}
function Where() {
  const nav = useNavigate()
  jump = (to) => void nav(to)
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
  sessionStorage.clear()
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

  it('pagina cambiata mentre si salva: la visita è salvata e non si viene riportati indietro', async () => {
    const a = await appt()
    open(`/pazienti/${pid}/visita?appt=${a.id}`)
    await write('x')
    let go = () => {}
    const real = S().appointments.setStatus
    vi.spyOn(S().appointments, 'setStatus').mockImplementationOnce(async (id, st) => {
      await new Promise<void>((r) => (go = r))
      return real(id, st)
    })
    pressSave()
    await settle()
    expect(screen.getByRole('heading', { name: 'Note della seduta' })).toBeInTheDocument()
    act(() => jump('/prima?altra'))
    await act(async () => go())
    await settle()
    expect(screen.getByTestId('where').textContent).toBe('/prima?altra')
    expect((await S().appointments.get(a.id))?.status).toBe('fatto')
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

describe('uscita dall’app: due eventi di seguito', () => {
  const leave = () =>
    act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      window.dispatchEvent(new Event('pagehide'))
    })

  it('note cambiate altrove: il secondo salvataggio non le copre', async () => {
    const v = await S().visits.save({ patientId: pid, date: '2026-12-01', notes: 'base' })
    open(`/pazienti/${pid}/visita/${v.id}`)
    await write('mie')
    await S().visits.save({ ...v, notes: 'dal tablet' })
    await leave()
    await screen.findByText('dal tablet')
    await settle()
    expect((await S().visits.get(v.id))?.notes).toBe('dal tablet')
    pressSave()
    await screen.findByText('prima')
    expect((await S().visits.get(v.id))?.notes).toBe('mie')
  })

  it('visita eliminata altrove: il secondo salvataggio non la ricrea', async () => {
    const v = await S().visits.save({ patientId: pid, date: '2026-12-01', notes: 'base' })
    open(`/pazienti/${pid}/visita/${v.id}`)
    await write('mie')
    await S().visits.remove(v.id)
    await leave()
    await screen.findByText(/eliminata mentre la modificavi/)
    await settle()
    expect(await S().visits.byPatient(pid)).toEqual([])
  })
})

describe('difetti trovati dalla revisione indipendente', () => {
  it("appuntamento passato all'omonimo mentre si scrive: le note non finiscono nella sua visita", async () => {
    const a = await appt()
    open(`/pazienti/${pid}/visita?appt=${a.id}`)
    await write('nota di A')
    const b = await S().patients.save({ firstName: 'Mario', lastName: 'Prova', studioIds: [] })
    await S().appointments.save({ ...a, patientId: b.id })
    await S().visits.save({ patientId: b.id, appointmentId: a.id, date: a.date, notes: '' })
    await background()
    await waitFor(async () => expect(await S().visits.byPatient(pid)).toMatchObject([{ notes: 'nota di A' }]))
    expect(await S().visits.byPatient(b.id)).toMatchObject([{ notes: '' }])
  })

  it("avviso arrivato in background, poi l'app si blocca: il testo torna, cifrato nel frattempo", async () => {
    const v = await S().visits.save({ patientId: pid, date: '2026-12-01', notes: 'base' })
    open(`/pazienti/${pid}/visita/${v.id}`)
    await write('testo lungo scritto qui')
    await S().visits.save({ ...v, notes: 'dal tablet' })
    await background()
    await screen.findByText('dal tablet')
    await waitFor(() => expect(sessionStorage.length).toBe(1))
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('testo lungo')
    cleanup()
    open(`/pazienti/${pid}/visita/${v.id}`)
    await waitFor(async () => expect(((await notes()) as HTMLTextAreaElement).value).toBe('testo lungo scritto qui'))
    expect(screen.getByText('dal tablet')).toBeInTheDocument()
    expect((await S().visits.get(v.id))?.notes).toBe('dal tablet')
    pressSave()
    await screen.findByText('prima')
    expect((await S().visits.get(v.id))?.notes).toBe('testo lungo scritto qui')
    expect(sessionStorage.length).toBe(0)
  })

  it('note altrui arrivate con il salvataggio mentre si scrivono le proprie: avviso, niente sovrascrittura', async () => {
    const v = await S().visits.save({ patientId: pid, date: '2026-12-01', notes: 'base' })
    open(`/pazienti/${pid}/visita/${v.id}`)
    await waitFor(async () => expect(((await notes()) as HTMLTextAreaElement).value).toBe('base'))
    await S().visits.save({ ...v, notes: 'dal tablet' })
    fireEvent.change(screen.getByLabelText('Indice di placca (%)'), { target: { value: '30' } })
    let go = () => {}
    const real = S().visits.save
    vi.spyOn(S().visits, 'save').mockImplementationOnce(async (d) => {
      await new Promise<void>((r) => (go = r))
      return real(d)
    })
    await background()
    await settle()
    await write('mie, mentre salvava')
    await act(async () => go())
    expect(await screen.findByText('dal tablet')).toBeInTheDocument()
    await background()
    await settle()
    expect(await S().visits.get(v.id)).toMatchObject({ notes: 'dal tablet', plaqueIndex: 30 })
    expect(((await notes()) as HTMLTextAreaElement).value).toBe('mie, mentre salvava')
  })

  it('uno spazio finale nelle note salvate non è una modifica', async () => {
    const v = await S().visits.save({ patientId: pid, date: '2026-12-01', notes: 'dettate ' })
    open(`/pazienti/${pid}/visita/${v.id}`)
    await notes()
    await S().visits.save({ ...v, notes: 'dal tablet' })
    fireEvent.change(screen.getByLabelText('Indice di placca (%)'), { target: { value: '30' } })
    pressSave()
    await screen.findByText('prima')
    expect(await S().visits.get(v.id)).toMatchObject({ notes: 'dal tablet', plaqueIndex: 30 })
  })

  it("dalla visita di A a quella di B senza passare da altre pagine: il modulo è quello di B", async () => {
    const b = await S().patients.save({ firstName: 'Bea', lastName: 'Prova', studioIds: [] })
    const va = await S().visits.save({ patientId: pid, date: '2026-12-01', notes: 'di A' })
    const vb = await S().visits.save({ patientId: b.id, date: '2026-12-01', notes: 'di B' })
    open(`/pazienti/${pid}/visita/${va.id}`)
    await waitFor(async () => expect(((await notes()) as HTMLTextAreaElement).value).toBe('di A'))
    act(() => jump(`/pazienti/${b.id}/visita/${vb.id}`))
    await waitFor(async () => expect(((await notes()) as HTMLTextAreaElement).value).toBe('di B'))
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
