/** Scheda paziente e allegati con lo store vero (IndexedDB finto), dati sintetici. Le immagini sono finte. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgendaStore } from '../../data/dexieStore'

const h = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('../../data', () => ({
  get store() {
    return h.store
  },
  get vault() {
    return (h.store as AgendaStore).vault
  },
}))
vi.mock('../../ui/images', () => ({
  prepareImage: async (f: File) => {
    if (f.name.startsWith('rotta')) throw new Error('Questa immagine non si può leggere')
    const b = new Blob(['x'], { type: 'image/jpeg' })
    return { image: b, thumb: b }
  },
}))
const { PatientForm } = await import('../Patients')
const { PatientCard } = await import('../PatientCard')
const { PatientView } = await import('../PatientView')
const { ToastProvider } = await import('../../ui/Feedback')
const { freshStore } = await import('../../test/helpers')
const { today } = await import('../../domain/dates')

const S = () => h.store as AgendaStore
const show = (url: string) =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/pazienti/nuovo" element={<PatientForm />} />
          <Route path="/pazienti/:id/modifica" element={<PatientForm />} />
          <Route path="/pazienti/:id/vista" element={<PatientView />} />
          <Route path="/pazienti/:id" element={<PatientCard />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
const set = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } })
const saveButton = () => screen.getByRole('button', { name: /^Salva/ })
const img = (name: string) => new File(['x'], name, { type: 'image/png' })

beforeEach(async () => {
  h.store = (await freshStore()).store
  Element.prototype.scrollIntoView ??= () => {} // jsdom non ce l'ha
  URL.createObjectURL = () => 'blob:finto'
  URL.revokeObjectURL = () => {}
})
afterEach(cleanup)

it('foto profilo illeggibile su un paziente nuovo: riprovando non nascono due schede', async () => {
  show('/pazienti/nuovo')
  await set('Nome', 'Ada')
  await set('Cognome', 'Prova')
  const file = document.querySelector<HTMLInputElement>('input[type=file]')!
  fireEvent.change(file, { target: { files: [img('rotta.png')] } })
  fireEvent.click(saveButton())
  await screen.findByText('Questa immagine non si può leggere')
  expect(await S().patients.list()).toHaveLength(0)
  fireEvent.change(file, { target: { files: [img('buona.png')] } })
  fireEvent.click(saveButton())
  await screen.findByRole('heading', { name: 'Ada Prova' })
  const all = await S().patients.list()
  expect(all).toHaveLength(1)
  expect(all[0].profilePhotoId).toBeDefined()
})

it('spazio finito mentre si salva la foto: il secondo tentativo aggiorna la stessa scheda', async () => {
  show('/pazienti/nuovo')
  await set('Nome', 'Ada')
  await set('Cognome', 'Prova')
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [img('buona.png')] } })
  const add = vi.spyOn(S().photos, 'add').mockRejectedValueOnce(new Error('Spazio finito'))
  fireEvent.click(saveButton())
  await screen.findByText('Spazio finito')
  fireEvent.click(saveButton())
  await screen.findByRole('heading', { name: 'Ada Prova' })
  expect(add).toHaveBeenCalledTimes(2)
  expect(await S().patients.list()).toHaveLength(1)
})

it('data di nascita nel futuro: non si salva', async () => {
  show('/pazienti/nuovo')
  await set('Nome', 'Ada')
  await set('Cognome', 'Prova')
  await set('Data di nascita', '2099-01-01')
  fireEvent.click(saveButton())
  await screen.findByText('Controlla la data di nascita.')
  expect(await S().patients.list()).toHaveLength(0)
})

it('allergia aggiunta da un altro dispositivo mentre si modifica il telefono: restano entrambe', async () => {
  const p = await S().patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [] })
  show(`/pazienti/${p.id}/modifica`)
  await set('Telefono', '333 111')
  await act(async () => void (await S().patients.save({ ...p, allergies: 'penicillina' })))
  fireEvent.click(saveButton())
  await screen.findByRole('heading', { name: 'Ada Prova' })
  expect(await S().patients.get(p.id)).toMatchObject({ phone: '333 111', allergies: 'penicillina' })
})

it('stessa allergia cambiata in due modi: si vede l’altra e si decide', async () => {
  const p = await S().patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [] })
  show(`/pazienti/${p.id}/modifica`)
  await set('Allergie', 'lattice')
  await act(async () => void (await S().patients.save({ ...p, allergies: 'penicillina' })))
  fireEvent.click(saveButton())
  expect(await screen.findByText(/penicillina/)).toBeInTheDocument()
  expect((await S().patients.get(p.id))?.allergies).toBe('penicillina')
  await set('Allergie', 'lattice, penicillina')
  fireEvent.click(saveButton())
  await screen.findByRole('heading', { name: 'Ada Prova' })
  expect((await S().patients.get(p.id))?.allergies).toBe('lattice, penicillina')
})

it('tre foto, una illeggibile: due salvate, resta da riprovare solo quella, nessun doppione', async () => {
  const p = await S().patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [] })
  show(`/pazienti/${p.id}`)
  await screen.findByText('Ancora nessuna foto')
  const input = document.querySelector<HTMLInputElement>('input[type=file][multiple]')!
  fireEvent.change(input, { target: { files: [img('a.png'), img('rotta.png'), img('b.png')] } })
  fireEvent.click(await screen.findByRole('button', { name: 'Salva' }))
  expect(await screen.findByText(/2 foto aggiunte, 1 no/)).toBeInTheDocument()
  expect(await screen.findByText('Che foto è?')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Salva' })).toBeEnabled())
  expect(await S().photos.byPatient(p.id)).toHaveLength(2)
})

it('vista per il paziente: un richiamo vecchio o già passato non si propone', async () => {
  const p = await S().patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [] })
  await S().visits.save({ patientId: p.id, date: '2020-01-01', notes: '', nextRecall: '2020-07' })
  await S().visits.save({ patientId: p.id, date: today(), notes: '' })
  show(`/pazienti/${p.id}/vista`)
  await screen.findByRole('heading', { name: 'Ciao Ada' })
  expect(screen.queryByText(/Da fissare/)).toBeNull()
})
