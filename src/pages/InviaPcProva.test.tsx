/**
 * UI minima di prova del telefono (Fase 4) contro il server finto e un PcReceiver vero: nota sintetica in memoria,
 * invito incollato, codice, conferma, anteprima con sezione esclusa, invio, ritiro, revoca. Solo dati sintetici.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeRemote } from '../transfer/fakeRemote'
import { PcReceiver } from '../transfer/pc'
import { SYNTHETIC_PERSONAL_MARKER } from '../transfer/synthetic'
import { TEST_MODE_KEY } from '../ui/testMode'

vi.mock('../data', () => ({
  store: {
    subscribe: () => () => {},
    visits: { range: async () => [], get: async () => undefined },
    patients: { get: async () => undefined },
  },
}))

import { InviaPcProva } from './InviaPcProva'

beforeEach(() => localStorage.setItem(TEST_MODE_KEY, '1'))
afterEach(() => {
  cleanup()
  localStorage.clear()
})

function setup() {
  const fake = createFakeRemote()
  const pc = new PcReceiver({ remote: fake.pc, now: Date.now, setTimer: () => 0, clearTimer: () => {} })
  render(
    <MemoryRouter>
      <InviaPcProva remote={fake.remote} />
    </MemoryRouter>,
  )
  return { fake, pc }
}

async function pairUi(pc: PcReceiver) {
  fireEvent.click(screen.getByRole('button', { name: /nota sintetica di prova/ }))
  const { inviteText } = await pc.start('Poltrona 2')
  fireEvent.change(screen.getByLabelText(/incolla l’invito/), { target: { value: inviteText } })
  fireEvent.click(screen.getByRole('button', { name: 'Usa l’invito' }))
  await screen.findByTestId('codice-telefono')
  await pc.tick()
  expect(screen.getByTestId('codice-telefono').textContent!.replace(/\s/g, '')).toBe(pc.code)
  expect(screen.getByText('Poltrona 2')).toBeInTheDocument()
}

describe('prova: invia la nota al PC (telefono)', () => {
  it('modalità di test spenta: la prova non parte e rimanda alle Impostazioni', () => {
    localStorage.removeItem(TEST_MODE_KEY)
    const fake = createFakeRemote()
    render(
      <MemoryRouter>
        <InviaPcProva remote={fake.remote} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('modalita-test-spenta')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /nota sintetica di prova/ })).toBeNull()
    expect(screen.getByRole('link', { name: /Attivala nelle Impostazioni/ }).getAttribute('href')).toBe('/impostazioni#test')
  })

  it('abbina, conferma, esclude una sezione, invia; il PC riceve solo il resto e mai il personale', async () => {
    const { pc } = setup()
    await pairUi(pc)
    fireEvent.click(screen.getByRole('button', { name: 'Sì, è lo stesso codice' }))
    await screen.findByRole('region', { name: 'Anteprima' })
    expect(screen.getByText(/P\.S\./)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(new RegExp(`Paziente:.*${SYNTHETIC_PERSONAL_MARKER}`))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Richiamo' }))
    fireEvent.click(screen.getByRole('button', { name: /Invia al PC/ }))
    await waitFor(() => expect(screen.getByTestId('stato-invio').textContent).toMatch(/Inviata/))
    await pc.tick()
    const note = pc.reveal()
    expect(note.sections.map((s) => s.section)).not.toContain('richiamo')
    expect(JSON.stringify(note)).not.toContain(SYNTHETIC_PERSONAL_MARKER)
    expect(JSON.stringify(note)).toMatch(/18%/)
  })

  it('revoca dal telefono: il PC si azzera', async () => {
    const { pc } = setup()
    await pairUi(pc)
    fireEvent.click(screen.getByRole('button', { name: 'Sì, è lo stesso codice' }))
    await screen.findByRole('region', { name: 'Anteprima' })
    fireEvent.click(screen.getByRole('button', { name: 'Revoca il collegamento' }))
    await waitFor(() => expect(screen.getByTestId('stato-invio').textContent).toMatch(/Collegamento chiuso/))
    await pc.tick()
    expect(pc.state).toBe('revocata')
  })

  it('uscendo dalla pagina dopo l’abbinamento il collegamento si chiude; nessuna nota vera elencata', async () => {
    const fake = createFakeRemote()
    const pc = new PcReceiver({ remote: fake.pc, now: Date.now, setTimer: () => 0, clearTimer: () => {} })
    const view = render(
      <MemoryRouter>
        <InviaPcProva remote={fake.remote} />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('radio')).toBeNull()
    await pairUi(pc)
    view.unmount()
    await waitFor(async () => {
      await pc.tick()
      expect(pc.state).toBe('revocata')
    })
  })

  it('invito non valido: errore chiaro', async () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: /nota sintetica di prova/ }))
    fireEvent.change(screen.getByLabelText(/incolla l’invito/), { target: { value: 'AIP1.abc' } })
    fireEvent.click(screen.getByRole('button', { name: 'Usa l’invito' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/non è un invito valido/)
  })

  it('senza cloud configurato: errore chiaro, niente collegamento', async () => {
    render(
      <MemoryRouter>
        <InviaPcProva />
      </MemoryRouter>,
    )
    expect((await screen.findByRole('alert')).textContent).toMatch(/cloud non è configurato/)
    fireEvent.click(screen.getByRole('button', { name: /nota sintetica di prova/ }))
    expect(screen.queryByRole('button', { name: 'Usa l’invito' })).toBeNull()
  })
})
