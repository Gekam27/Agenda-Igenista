/** Usi facoltativi bloccati da un no (foto, richiami) e usi clinici che restano. Store vero, dati sintetici. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgendaStore } from '../data/dexieStore'
import type { Consent, ConsentPurpose, PhotoKind } from '../data/types'

const h = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('../data', () => ({
  get store() {
    return h.store
  },
  get vault() {
    return (h.store as AgendaStore).vault
  },
}))
vi.mock('../ui/images', () => ({
  prepareImage: async () => ({ image: new Blob(['x'], { type: 'image/jpeg' }), thumb: new Blob(['x'], { type: 'image/jpeg' }) }),
}))
const { PatientCard } = await import('./PatientCard')
const { Recalls } = await import('./Recalls')
const { ToastProvider } = await import('../ui/Feedback')
const { freshStore } = await import('../test/helpers')
const { addDays, today } = await import('../domain/dates')
const { revocationDraft } = await import('../domain/informativa')
const { exportWeek } = await import('../domain/aiExport')

const S = () => h.store as AgendaStore
let pid: string
const sign = (choices: Partial<Consent['choices']> = {}) =>
  S().consents.save({
    patientId: pid, date: '2026-01-01', textVersion: 't', text: 't', controller: 'c', signerName: 'n', signerRole: 'paziente', signature: '',
    choices: { cura: true, foto: true, condivisione: true, promemoria: true, ...choices },
  })
const revoke = async (p: ConsentPurpose | 'tutto') => S().consents.save(revocationDraft(await S().consents.byPatient(pid), p, today()))
const addPhoto = (kind: PhotoKind) => {
  const b = new Blob(['x'], { type: 'image/jpeg' })
  return S().photos.add({ patientId: pid, kind, date: '2026-01-01', image: b, thumb: b, caption: `prova ${kind}` })
}
const kinds = async () => (await S().photos.byPatient(pid)).map((p) => p.kind)
const show = (url: string) =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/pazienti/:id" element={<PatientCard />} />
          <Route path="/richiami" element={<Recalls />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
const choose = async () => {
  await screen.findByText('Foto e documenti')
  const input = document.querySelector<HTMLInputElement>('input[type=file][multiple]')!
  fireEvent.change(input, { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } })
  return screen.findByRole('dialog')
}

beforeEach(async () => {
  h.store = (await freshStore()).store
  Element.prototype.scrollIntoView ??= () => {}
  URL.createObjectURL = () => 'blob:finto'
  URL.revokeObjectURL = () => {}
  const studio = await S().studios.save({ name: 'Studio 1', color: 'verde', weekdays: [] } as never)
  pid = (await S().patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [studio.id], phone: '333 123 4567' })).id
  await S().visits.save({ patientId: pid, date: addDays(today(), -400), notes: 'Igiene.' } as never)
})
afterEach(cleanup)

const NO: [string, () => Promise<unknown>][] = [
  ['negato', () => sign({ foto: false, promemoria: false })],
  ['revocato', async () => (await sign(), await revoke('foto'), revoke('promemoria'))],
  ['revocato per intero', async () => (await sign(), revoke('tutto'))],
]
const YES: [string, () => Promise<unknown>][] = [
  ['assente', async () => {}],
  ['dato', () => sign()],
  ['negato solo per la condivisione', () => sign({ condivisione: false })],
]

describe('aggiungere foto', () => {
  it.each(NO)('consenso %s: solo documenti', async (_, setup) => {
    await setup()
    show(`/pazienti/${pid}`)
    await screen.findByText(/si possono aggiungere solo documenti/)
    const sheet = await choose()
    expect(within(sheet).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Documento'])
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva' }))
    await waitFor(async () => expect(await kinds()).toEqual(['documento']))
  })

  it.each(YES)('consenso %s: tutto come prima', async (_, setup) => {
    await setup()
    show(`/pazienti/${pid}`)
    const sheet = await choose()
    expect(within(sheet).getAllByRole('radio')).toHaveLength(3)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva' }))
    await waitFor(async () => expect(await kinds()).toEqual(['intraorale']))
  })

  it('il no arriva mentre si sceglie il tipo: la foto non si salva', async () => {
    await sign()
    show(`/pazienti/${pid}`)
    const sheet = await choose()
    const read = S().consents.byPatient
    // La pagina non ha ancora riletto.
    const now = [...(await read(pid)), { ...(await read(pid))[0], ...revocationDraft(await read(pid), 'foto', today()), id: 'r', createdAt: new Date().toISOString() }]
    S().consents.byPatient = async () => now
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva' }))
    await screen.findByText(/Il consenso alle foto è revocato/)
    expect(await kinds()).toEqual([])
  })

  it('le foto già in scheda si vedono e si correggono, ma non cambiano tipo', async () => {
    await sign()
    await addPhoto('radiografia')
    await revoke('foto')
    show(`/pazienti/${pid}`)
    fireEvent.click(await screen.findByRole('button', { name: /^Radiografia del/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Modifica foto' }))
    await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>('Tipo').disabled).toBe(true))
    fireEvent.change(screen.getByLabelText('Didascalia'), { target: { value: 'zona 36' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    await waitFor(async () => expect((await S().photos.byPatient(pid))[0]).toMatchObject({ caption: 'zona 36', kind: 'radiografia' }))
  })

  it('foto profilo: bloccata anche quella', async () => {
    await sign({ foto: false })
    show(`/pazienti/${pid}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Altre azioni' }))
    await screen.findByRole('button', { name: 'Cambia foto profilo' })
    const input = document.querySelector<HTMLInputElement>('input[capture=user]')!
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } })
    await screen.findByText(/Il consenso alle foto è negato/)
    expect(await kinds()).toEqual([])
  })
})

describe('richiami', () => {
  it.each(NO)('consenso %s: niente telefonata né WhatsApp, ma la scadenza e «Fissa» restano', async (_, setup) => {
    await setup()
    show('/richiami')
    await screen.findByText(/Non vuole promemoria dei richiami/)
    expect(screen.getByText(/Scaduto a/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Fissa' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Chiama' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'WhatsApp' })).toBeNull()
  })

  it.each(YES)('consenso %s: telefonata e WhatsApp disponibili', async (_, setup) => {
    await setup()
    show('/richiami')
    expect(await screen.findByRole('link', { name: 'Chiama' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'WhatsApp' })).toBeTruthy()
  })

  it('il no arriva con il messaggio aperto: il messaggio si chiude', async () => {
    await sign()
    show('/richiami')
    fireEvent.click(await screen.findByRole('button', { name: 'WhatsApp' }))
    await screen.findByRole('link', { name: 'Apri WhatsApp' })
    await revoke('promemoria')
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Apri WhatsApp' })).toBeNull())
    expect(screen.getByText(/Non vuole promemoria dei richiami/)).toBeTruthy()
  })

  it('il telefono in scheda resta: serve per la cura e gli appuntamenti', async () => {
    await sign({ promemoria: false })
    show(`/pazienti/${pid}`)
    expect((await screen.findByRole('link', { name: '333 123 4567' })).getAttribute('href')).toBe('tel:3331234567')
  })

  it('l’esportazione per l’AI dice a chi non proporre messaggi', async () => {
    await sign({ promemoria: false })
    expect((await exportWeek(S(), today(), { anonymous: true })).text).toMatch(/Non vuole promemoria/)
    await sign()
    expect((await exportWeek(S(), today(), { anonymous: true })).text).not.toMatch(/Non vuole promemoria/)
  })
})
