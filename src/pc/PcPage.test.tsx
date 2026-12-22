import { SECTION_TITLES } from '../domain/chair/organize/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Patient, Visit } from '../data/types'
import { createFakeRemote } from '../transfer/fakeRemote'
import { PhoneTransfer, type BuildPayload } from '../transfer/phone'
import { PC_NOTE_TTL_MS } from '../transfer/types'
import { PcPage } from './PcPage'

const patient = { id: 'p1', firstName: 'Zelinda', lastName: 'Quaglierini', birthDate: '1970-05-05', studioIds: [] } as unknown as Patient
const visit = {
  id: 'v1',
  patientId: 'p1',
  date: '2026-12-22',
  notes: '',
  approvedNote: { version: 1, hash: 'h', sections: [{ section: 'prestazioni', lines: ['RIGA-SINTETICA-ABC'] }, { section: 'richiamo', lines: ['Tra 4 mesi (sintetico)'] }] },
} as unknown as Visit
const build: BuildPayload = ({ visit: v, now }) => ({
  v: 1,
  kind: 'nota-approvata',
  patient: { initials: 'Z.Q.', birthDate: '1970-05-05' },
  visitDate: v.date,
  noteVersion: 1,
  noteHash: 'h',
  sections: v.approvedNote!.sections.map((s) => ({ section: s.section, title: SECTION_TITLES[s.section], lines: [...s.lines] })),
  sentAt: now.toISOString(),
})

let t = Date.parse('2026-12-22T09:00:00Z')
const now = () => t
async function advance(ms: number) {
  t += ms
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
async function flush() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await vi.advanceTimersByTimeAsync(0)
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('pagina PC', () => {
  it('invito → codice → nota nascosta → mostrata → copia → Ho finito', async () => {
    const fake = createFakeRemote({ now })
    render(<PcPage remote={fake.pc} now={now} />)
    fireEvent.change(screen.getByLabelText(/Nome della postazione/), { target: { value: 'Poltrona 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mostra il codice QR' }))
    await vi.waitFor(() => expect(screen.getByTestId('invito')).toBeInTheDocument())
    expect(screen.getByRole('img', { name: /Codice QR/ })).toBeInTheDocument()
    const invite = screen.getByTestId('invito').textContent!

    const phone = new PhoneTransfer({ remote: fake.remote, now, newId: () => crypto.randomUUID(), loadVisit: async () => ({ visit, patient }), buildPayload: build })
    const info = await phone.pair(phone.parseQr(invite))
    expect(info.label).toBe('Poltrona 2')
    await advance(2000)
    await vi.waitFor(() => expect(screen.getByTestId('codice').textContent!.replace(/\s/g, '')).toBe(info.code))

    phone.confirmStation(info.code)
    await phone.send('v1')
    await advance(2000)
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Mostra nota' })).toBeInTheDocument())
    // il testo NON è nel DOM prima del clic
    expect(document.body.textContent).not.toContain('RIGA-SINTETICA-ABC')
    expect(document.querySelector('input, textarea, [contenteditable]')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Mostra nota' }))
    expect(screen.getByText('RIGA-SINTETICA-ABC')).toBeInTheDocument()
    expect(screen.getByText(/Z\.Q\./)).toBeInTheDocument()
    expect(document.querySelector('input, textarea, [contenteditable]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Copia «Prestazioni effettuate»/ }))
    await flush()
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('Prestazioni effettuate\n- RIGA-SINTETICA-ABC')
    fireEvent.click(screen.getByRole('button', { name: 'Copia tutta la nota' }))
    await flush()
    expect(vi.mocked(navigator.clipboard.writeText).mock.calls.at(-1)![0]).toContain('Richiamo\n- Tra 4 mesi (sintetico)')

    fireEvent.click(screen.getByRole('button', { name: 'Ho finito' }))
    await flush()
    expect(document.body.textContent).not.toContain('RIGA-SINTETICA-ABC')
    expect(screen.getByRole('button', { name: 'Nuovo collegamento' })).toBeInTheDocument()
    expect(await phone.refresh()).toBe('ritirata')
  })

  it('la nota sparisce da sola dopo 5 minuti e con pagehide', async () => {
    const fake = createFakeRemote({ now })
    render(<PcPage remote={fake.pc} now={now} />)
    fireEvent.click(screen.getByRole('button', { name: 'Mostra il codice QR' }))
    await vi.waitFor(() => expect(screen.getByTestId('invito')).toBeInTheDocument())
    const phone = new PhoneTransfer({ remote: fake.remote, now, newId: () => crypto.randomUUID(), loadVisit: async () => ({ visit, patient }), buildPayload: build })
    const info = await phone.pair(phone.parseQr(screen.getByTestId('invito').textContent!))
    phone.confirmStation(info.code)
    await phone.send('v1')
    await advance(2000)
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Mostra nota' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Mostra nota' }))
    expect(screen.getByText('RIGA-SINTETICA-ABC')).toBeInTheDocument()
    await advance(PC_NOTE_TTL_MS)
    await advance(2000)
    expect(document.body.textContent).not.toContain('RIGA-SINTETICA-ABC')
    expect(screen.getByText(/Tempo scaduto/)).toBeInTheDocument()
  })

  it('pagehide cancella tutto', async () => {
    const fake = createFakeRemote({ now })
    render(<PcPage remote={fake.pc} now={now} />)
    fireEvent.click(screen.getByRole('button', { name: 'Mostra il codice QR' }))
    await vi.waitFor(() => expect(screen.getByTestId('invito')).toBeInTheDocument())
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(screen.queryByTestId('invito')).toBeNull()
    expect(screen.getByText(/Collegamento chiuso/)).toBeInTheDocument()
  })

  it('senza cloud configurato mostra l’errore', () => {
    render(<PcPage />)
    expect(screen.getByRole('alert').textContent).toMatch(/cloud/)
  })
})
