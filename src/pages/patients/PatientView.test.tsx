import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { PatientView } from '../PatientView'

vi.mock('../../data', () => ({
  store: {
    subscribe: () => () => {},
    patients: {
      get: async (id: string) => ({
        id,
        firstName: 'Ada',
        lastName: 'TestRiservato',
        allergies: 'allergie-test',
        medicalNotes: 'anamnesi-test',
        phone: 'tel-test',
        taxCode: 'cf-test',
      }),
    },
    visits: {
      byPatient: async (id: string) =>
        id === 'vuoto'
          ? []
          : [
              {
                date: '2025-03-10',
                notes: 'note-test',
                probing: 'sondaggio-test',
                nextTime: 'promemoria-test',
                plaqueIndex: 0,
                bleedingIndex: 12,
              },
            ],
    },
    appointments: { byPatient: async () => [] },
  },
}))

afterEach(cleanup)

function show(id: string) {
  render(
    <MemoryRouter initialEntries={['/pazienti/' + id + '/vista']}>
      <Routes>
        <Route path="/pazienti/:id/vista" element={<PatientView />} />
      </Routes>
    </MemoryRouter>,
  )
}

it('presenta anche lo zero misurato e omette dati privati e appunti', async () => {
  show('misure')
  await screen.findByRole('heading', { name: 'Ciao Ada' })
  expect(screen.getByText('0%')).toBeVisible()
  expect(screen.getByText('12%')).toBeVisible()
  expect(document.body).not.toHaveTextContent(/TestRiservato|-test/)
})

it('distingue la mancanza di misure dallo zero', async () => {
  show('vuoto')
  await screen.findByRole('heading', { name: 'Ciao Ada' })
  expect(screen.queryByText('0%')).toBeNull()
  expect(screen.getByText(/Alla prossima visita misuriamo/)).toBeVisible()
})
