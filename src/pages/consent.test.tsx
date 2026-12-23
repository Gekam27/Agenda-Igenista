/** Consenso e condivisione con lo store vero (IndexedDB finto). Il server dei link è finto, dati sintetici. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgendaStore } from '../data/dexieStore'
import type { Consent, ShareRecord } from '../data/types'

const h = vi.hoisted(() => ({
  store: undefined as unknown,
  /** Link sul server: id → aperto. */
  server: new Map<string, boolean>(),
  online: true,
  pdf: [] as unknown[],
  n: 0,
}))
vi.mock('../data', () => ({
  get store() {
    return h.store
  },
}))
vi.mock('../sync/cloud', () => ({ currentSession: async () => ({ userId: 'u' }) }))
vi.mock('../share/deliver', () => ({ deliverPdf: async (...a: unknown[]) => (h.pdf.push(a), true) }))
vi.mock('../share/link', async (orig) => ({
  ...(await orig<object>()),
  linkStats: async () => ({}),
  createShareLink: async () => {
    const id = `link-${++h.n}`
    h.server.set(id, true)
    return { id, url: `https://x/#${id}`, expiresAt: new Date(Date.now() + 86_400_000).toISOString(), maxOpens: 5 }
  },
  revokeShareLink: async (id: string) => {
    if (!h.online) throw new Error('Nessuna connessione')
    if (!h.server.has(id)) throw new Error('zero righe')
    h.server.set(id, false)
  },
}))
const { SharePatient } = await import('./SharePatient')
const { ConsentPage } = await import('./ConsentPage')
const { closeRefusedLinks } = await import('../share/consentLinks')
const { ToastProvider } = await import('../ui/Feedback')
const { freshStore } = await import('../test/helpers')

const S = () => h.store as AgendaStore
let pid: string
const sign = (choices: Partial<Consent['choices']> = {}) =>
  S().consents.save({
    patientId: pid, date: '2026-12-01', textVersion: 't', text: 't', controller: 'c', signerName: 'n', signerRole: 'paziente', signature: '',
    choices: { cura: true, foto: true, condivisione: true, promemoria: true, ...choices },
  })
const mandato = (linkId: string, photoIds: string[] = []) => {
  h.server.set(linkId, true)
  return S().shares.add({
    patientId: pid, date: '2026-12-02', recipient: 'Dott. Finto', recipientRole: 'dentista', fields: [], photoIds, visitCount: 0, method: 'link', fileName: 'x.pdf',
    linkId, linkExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  } as Omit<ShareRecord, 'id' | 'createdAt' | 'updatedAt'>)
}
const show = (page: 'condividi' | 'consenso') =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[`/pazienti/${pid}/${page}`]}>
        <Routes>
          <Route path="/pazienti/:id/condividi" element={<SharePatient />} />
          <Route path="/pazienti/:id/consenso" element={<ConsentPage />} />
          <Route path="*" element={<p>scheda</p>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
const pdfButton = () => screen.findByRole<HTMLButtonElement>('button', { name: /Crea PDF/ })
const linkButton = () => screen.findByRole<HTMLButtonElement>('button', { name: /Manda il link/ })
const register = async () => (await S().shares.byPatient(pid)).map((s) => [s.linkId, !!s.linkRevokedAt])

beforeEach(async () => {
  h.store = (await freshStore()).store
  h.server.clear()
  h.online = true
  h.pdf = []
  HTMLCanvasElement.prototype.getContext = (() => ({ fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} })) as never
  pid = (await S().patients.save({ firstName: 'Ada', lastName: 'Prova', studioIds: [], dentist: 'Dott. Finto' })).id
  Object.defineProperty(navigator, 'share', { configurable: true, value: async () => {} })
})
afterEach(cleanup)

describe('condividere', () => {
  it.each([
    ['negato', () => sign({ condivisione: false })],
    ['revocato', async () => S().consents.save({ ...(await sign()), revokedAt: '2026-12-03T10:00:00.000Z' })],
    ['revocato', async () => S().consents.save({ ...(await sign()), revoked: { condivisione: '2026-12-03T10:00:00.000Z' } })],
  ])('consenso %s: PDF e link bloccati', async (state, setup) => {
    await setup()
    show('condividi')
    expect((await pdfButton()).disabled).toBe(true)
    expect((await linkButton()).disabled).toBe(true)
    expect(screen.getByText(`Consenso alla condivisione ${state}`)).toBeTruthy()
    expect(screen.queryByText(/Ho già il consenso/)).toBeNull()
  })

  it('no a foto e promemoria: la condivisione resta possibile, le foto no, i documenti sì', async () => {
    await sign({ foto: false, promemoria: false })
    const b = new Blob(['x'], { type: 'image/jpeg' })
    for (const kind of ['radiografia', 'documento'] as const) await S().photos.add({ patientId: pid, kind, date: '2026-12-01', image: b, thumb: b, caption: kind })
    show('condividi')
    expect((await pdfButton()).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: /radiografia/ })).toBeNull()
    expect(screen.getByRole('button', { name: /documento/ })).toBeTruthy()
    expect(screen.getByText(/Foto e radiografie non si possono allegare/)).toBeTruthy()
  })

  it('consenso assente: serve la dichiarazione, e il registro la ricorda', async () => {
    show('condividi')
    expect((await pdfButton()).disabled).toBe(true)
    expect(screen.getByText('Manca il consenso firmato')).toBeTruthy()
    fireEvent.click(screen.getByLabelText(/Ho già il consenso/))
    fireEvent.click(await pdfButton())
    await waitFor(async () => expect((await S().shares.byPatient(pid))[0]?.consentElsewhere).toBe(true))
  })

  it('consenso firmato ma destinatario «altro»: non basta il sì per il dentista', async () => {
    await sign()
    show('condividi')
    expect((await pdfButton()).disabled).toBe(false)
    fireEvent.click(screen.getByRole('radio', { name: 'Altro' }))
    expect((await pdfButton()).disabled).toBe(true)
    expect(screen.getByText('Consenso non previsto per questo destinatario')).toBeTruthy()
  })

  it('revocato altrove mentre la pagina è aperta: non esce niente', async () => {
    const c = await sign()
    show('condividi')
    const button = await pdfButton()
    // La pagina non ha ancora riletto il consenso.
    const read = S().consents.byPatient
    S().consents.byPatient = async (id) => (await read(id)).map((x) => (x.id === c.id ? { ...x, revokedAt: '2026-12-03T10:00:00.000Z' } : x))
    fireEvent.click(button)
    await screen.findByText(/la scheda non si può mandare/)
    expect(h.pdf).toHaveLength(0)
    expect(await register()).toEqual([])
  })

  it('il link è nel registro prima di uscire dal telefono; annullato, si revoca e non compare', async () => {
    await sign()
    let during: unknown
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async () => {
        during = await register()
        throw new DOMException('no', 'AbortError')
      },
    })
    show('condividi')
    fireEvent.click(await linkButton())
    await waitFor(async () => expect((await register())[0]?.[1]).toBe(true))
    expect(during).toEqual([[`link-${h.n}`, false]])
    expect(h.server.get(`link-${h.n}`)).toBe(false)
    expect(screen.queryByText('Già condivisa')).toBeNull()
  })
})

describe('revocare', () => {
  const revoke = async (what: string) => {
    show('consenso')
    fireEvent.click(await screen.findByRole('button', { name: 'Revoca' }))
    fireEvent.click(await screen.findByRole('button', { name: what }))
    await screen.findByText(/^Consenso revocato\./)
  }

  it('la condivisione: il link già mandato si chiude sul server, le altre finalità restano', async () => {
    await sign()
    await mandato('a')
    await revoke('Invio della scheda al mio dentista o ortodontista')
    expect(h.server.get('a')).toBe(false)
    expect(await register()).toEqual([['a', true]])
    const [c] = await S().consents.byPatient(pid)
    expect(c.revokedAt).toBeUndefined()
    expect(Object.keys(c.revoked!)).toEqual(['condivisione'])
    expect(c.choices.condivisione).toBe(true) // ciò che è stato firmato non si riscrive
  })

  it('i promemoria: i link restano aperti', async () => {
    await sign()
    await mandato('a')
    await revoke('Promemoria dei richiami via telefono o WhatsApp')
    expect(h.server.get('a')).toBe(true)
  })

  it('senza rete: la revoca del consenso vale subito, il link NON risulta chiuso e si chiude al giro dopo', async () => {
    await sign()
    await mandato('a')
    h.online = false
    await revoke('Tutto il consenso')
    expect(screen.getByText(/è ancora aperto/)).toBeTruthy()
    expect(await register()).toEqual([['a', false]])
    expect(await closeRefusedLinks(S())).toEqual({ closed: 0, left: 1 })
    h.online = true
    // Anche se intanto ha rifirmato sì: quel link era stato revocato.
    await sign()
    expect(await closeRefusedLinks(S())).toEqual({ closed: 1, left: 0 })
    expect(h.server.get('a')).toBe(false)
    expect(await register()).toEqual([['a', true]])
    expect(await closeRefusedLinks(S())).toEqual({ closed: 0, left: 0 })
  })

  it('un nuovo consenso non fa tornare sì da solo ciò che era stato negato', async () => {
    await sign({ condivisione: false })
    show('consenso')
    expect((await screen.findByLabelText<HTMLInputElement>('Invio della scheda al mio dentista o ortodontista')).checked).toBe(false)
    expect(screen.getByLabelText<HTMLInputElement>('Promemoria dei richiami via telefono o WhatsApp').checked).toBe(true)
  })
})
