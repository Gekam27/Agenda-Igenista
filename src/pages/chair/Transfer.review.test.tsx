/**
 * Casi della revisione integrata della PR 52 (2026-12-24): risposta persa all'abbinamento con lo stesso QR, e
 * chiusura del PC mentre la nota viene ritirata. Solo dati sintetici.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeRemote } from '../../transfer/fakeRemote'
import { PcReceiver } from '../../transfer/pc'
import { syntheticApprovedVisit } from '../../transfer/synthetic'

const synthetic = syntheticApprovedVisit(new Date('2026-12-23T09:00:00Z'))

vi.mock('../../data', () => ({
  store: {
    visits: { get: async (id: string) => (id === synthetic.visit.id ? synthetic.visit : undefined) },
    patients: { get: async (id: string) => (id === synthetic.patient.id ? synthetic.patient : undefined) },
  },
}))

import { Transfer } from './Transfer'

afterEach(cleanup)

describe('revisione integrata della PR 52', () => {
  it('risposta persa alla creazione: riprovo con lo stesso QR', async () => {
    const fake = createFakeRemote()
    let first = true
    const remote = Object.assign(Object.create(fake.remote) as typeof fake.remote, { createSession: async (r: Parameters<typeof fake.remote.createSession>[0]) => { await fake.remote.createSession(r); if (first) { first = false; throw new TypeError('Failed to fetch') } } })
    const pc = new PcReceiver({ remote: fake.pc, now: Date.now, setTimer: () => 0, clearTimer: () => {} })
    render(<Transfer visit={synthetic.visit} status={async () => ({ state: 'approvata' as const })} close={() => {}} remote={remote} />)
    const { inviteText } = await pc.start('Riunito')
    const use = () => {
      fireEvent.change(screen.getByLabelText(/Incolla l’invito/), { target: { value: inviteText } })
      fireEvent.click(screen.getByRole('button', { name: 'Usa l’invito' }))
    }
    use()
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: /Nuovo codice/ }))
    use()
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.getByRole('heading').textContent).toBe('Verifica il codice')
  })
  it('PC: chiudo mentre sta ritirando la nota: resta chiusa', async () => {
    const fake = createFakeRemote()
    let release = () => {}
    const pcr = Object.assign(Object.create(fake.pc) as typeof fake.pc, { pcEnd: async (a: string, b: string) => { await new Promise<void>((r) => (release = r)); return fake.pc.pcEnd(a, b) } })
    const pc = new PcReceiver({ remote: pcr, now: Date.now, setTimer: () => 0, clearTimer: () => {} })
    const { inviteText } = await pc.start('Riunito')
    render(<Transfer visit={synthetic.visit} status={async () => ({ state: 'approvata' as const })} close={() => {}} remote={fake.remote} />)
    fireEvent.change(screen.getByLabelText(/Incolla l’invito/), { target: { value: inviteText } })
    fireEvent.click(screen.getByRole('button', { name: 'Usa l’invito' }))
    await screen.findByRole('heading', { name: 'Verifica il codice' })
    await pc.tick()
    fireEvent.click(screen.getByRole('button', { name: /Conferma postazione/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Invia nota/ }))
    await screen.findByRole('heading', { name: 'Nota in attesa' })
    const t = pc.tick()
    await vi.waitFor(() => expect(String(release)).not.toBe('() => {}'), { timeout: 3000 })
    await pc.close()
    expect(pc.state).toBe('chiusa')
    release()
    await t
    expect(pc.state).toBe('chiusa')
  })
})
