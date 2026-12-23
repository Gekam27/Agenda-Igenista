/**
 * "Trasferisci al PC" dalla schermata In poltrona (Fase 4) contro il server finto e un PcReceiver vero.
 * Solo dati sintetici: la nota approvata contiene un appunto personale marcato che non deve mai partire.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeRemote } from '../../transfer/fakeRemote'
import { PcReceiver } from '../../transfer/pc'
import { SYNTHETIC_PERSONAL_MARKER, syntheticApprovedVisit } from '../../transfer/synthetic'

const synthetic = syntheticApprovedVisit(new Date('2026-12-23T09:00:00Z'))

vi.mock('../../data', () => ({
  store: {
    visits: { get: async (id: string) => (id === synthetic.visit.id ? synthetic.visit : undefined) },
    patients: { get: async (id: string) => (id === synthetic.patient.id ? synthetic.patient : undefined) },
  },
}))

import { Transfer } from './Transfer'

afterEach(cleanup)

function setup(state: 'approvata' | 'da-riapprovare' = 'approvata') {
  const fake = createFakeRemote()
  const pc = new PcReceiver({ remote: fake.pc, now: Date.now, setTimer: () => 0, clearTimer: () => {} })
  const close = vi.fn()
  const view = render(<Transfer visit={synthetic.visit} status={async () => ({ state })} close={close} remote={fake.remote} />)
  return { fake, pc, close, view }
}

async function pairUi(pc: PcReceiver) {
  const { inviteText } = await pc.start('Riunito 02')
  fireEvent.click(screen.getByText('Non riesci a inquadrare?'))
  fireEvent.change(screen.getByLabelText(/Incolla l’invito/), { target: { value: inviteText } })
  fireEvent.click(screen.getByRole('button', { name: 'Usa l’invito' }))
  await screen.findByRole('heading', { name: 'Verifica il codice' })
  await pc.tick()
  expect(screen.getByTestId('xf-codice').textContent!.replace(/\s/g, '')).toBe(pc.code)
  expect(screen.getByText(/Riunito 02/)).toBeInTheDocument()
}

describe('In poltrona: Trasferisci al PC', () => {
  it('abbina, conferma la postazione, esclude una sezione intera, invia; il PC ritira solo il resto, mai il personale', async () => {
    const { pc, fake } = setup()
    await pairUi(pc)
    fireEvent.click(screen.getByRole('button', { name: /Conferma postazione/ }))
    await screen.findByRole('heading', { name: 'Controlla la nota' })
    expect(document.body.textContent).not.toContain(SYNTHETIC_PERSONAL_MARKER)
    fireEvent.click(screen.getByRole('checkbox', { name: /Richiamo/ }))
    expect(screen.getByText(/Controlla negazioni/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Invia nota/ }))
    await screen.findByRole('heading', { name: 'Nota in attesa' })
    for (const t of fake.server.admin.transfers.values()) expect(t.ciphertext).not.toContain(SYNTHETIC_PERSONAL_MARKER)
    await pc.tick()
    const note = pc.reveal()
    expect(note.sections.map((s) => s.section)).not.toContain('richiamo')
    expect(JSON.stringify(note)).not.toContain(SYNTHETIC_PERSONAL_MARKER)
    expect(JSON.stringify(note)).toMatch(/18%/)
  })

  it('"Non corrisponde": nessun invio, si ricomincia con un nuovo codice', async () => {
    const { pc, fake } = setup()
    await pairUi(pc)
    fireEvent.click(screen.getByRole('button', { name: 'Non corrisponde' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/postazione corretta/)
    expect(fake.server.admin.transfers.size).toBe(0)
    await pc.tick()
    expect(pc.state).toBe('revocata')
    fireEvent.click(screen.getByRole('button', { name: /Nuovo codice/ }))
    await screen.findByRole('heading', { name: 'Associa il computer' })
  })

  it('nota da riapprovare (appunti cambiati dopo l’approvazione): non parte', async () => {
    const { pc, fake } = setup('da-riapprovare')
    await pairUi(pc)
    fireEvent.click(screen.getByRole('button', { name: /Conferma postazione/ }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Approvala di nuovo/)
    expect(fake.server.admin.transfers.size).toBe(0)
  })

  it('revoca dopo l’invio: la nota non ritirata sparisce dal server e il PC si azzera', async () => {
    const { pc, fake } = setup()
    await pairUi(pc)
    fireEvent.click(screen.getByRole('button', { name: /Conferma postazione/ }))
    await screen.findByRole('heading', { name: 'Controlla la nota' })
    fireEvent.click(screen.getByRole('button', { name: /Invia nota/ }))
    await screen.findByRole('heading', { name: 'Nota in attesa' })
    fireEvent.click(screen.getByRole('button', { name: 'Revoca accesso' }))
    await screen.findByRole('heading', { name: 'Accesso revocato' })
    expect(fake.server.admin.transfers.size).toBe(0)
    await pc.tick()
    expect(pc.state).toBe('revocata')
  })

  it('uscendo dalla schermata a metà, il collegamento si chiude', async () => {
    const { pc, view, close } = setup()
    await pairUi(pc)
    fireEvent.click(screen.getByRole('button', { name: /Torna alla nota/ }))
    expect(close).toHaveBeenCalled()
    view.unmount()
    await waitFor(async () => {
      await pc.tick()
      expect(pc.state).toBe('revocata')
    })
  })

  it('invito non valido: errore chiaro, nessuna sessione', async () => {
    const { fake } = setup()
    fireEvent.click(screen.getByText('Non riesci a inquadrare?'))
    fireEvent.change(screen.getByLabelText(/Incolla l’invito/), { target: { value: 'AIP1.abc' } })
    fireEvent.click(screen.getByRole('button', { name: 'Usa l’invito' }))
    expect((await screen.findByRole('heading', { name: 'QR non valido' }))).toBeInTheDocument()
    expect(fake.server.admin.sessions.size).toBe(0)
  })
})
