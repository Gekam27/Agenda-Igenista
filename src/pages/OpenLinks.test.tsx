/** Link aperti senza scheda: la schermata, con server e registro finti. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ActiveLink } from '../share/link'

const h = vi.hoisted(() => ({ links: [] as ActiveLink[] | null, fail: false, revoked: [] as string[] }))
vi.mock('../data', () => ({
  store: { subscribe: () => () => {}, shares: { list: async () => [{ linkId: 'noto', patientId: 'p' }, { linkId: 'orfano', patientId: 'x' }] }, patients: { list: async () => [{ id: 'p' }] } },
  vault: {},
}))
vi.mock('../sync/cloud', async (orig) => ({ ...(await orig<object>()), cloudConfigured: () => true }))
vi.mock('../share/link', () => ({
  activeLinks: async () => {
    if (h.fail) throw new Error('serve la rete')
    return h.links
  },
  revokeShareLink: async (id: string) => {
    h.revoked.push(id)
    h.links = h.links!.filter((l) => l.id !== id)
  },
}))
const { UnknownLinks, UnknownLinksNotice } = await import('./OpenLinks')
const { ToastProvider } = await import('../ui/Feedback')

const link = (id: string): ActiveLink => ({ id, createdAt: '2026-12-20T14:30:00Z', expiresAt: '2026-12-27T14:30:00Z', opened: 1, maxOpens: 5 })
beforeEach(() => {
  Object.assign(h, { links: [link('noto'), link('orfano')], fail: false, revoked: [] })
  vi.stubGlobal('confirm', () => true)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const show = (el: React.ReactNode) => render(<ToastProvider><MemoryRouter>{el}</MemoryRouter></ToastProvider>)

it('elenca solo quelli senza scheda e li revoca', async () => {
  show(<UnknownLinks />)
  fireEvent.click(await screen.findByRole('button', { name: /Revoca il link creato il 20 dicembre 2026/ }))
  await screen.findByText(/^Nessuno/)
  expect(h.revoked).toEqual(['orfano'])
})

it('senza rete o senza accesso non dice che non ce ne sono', async () => {
  h.fail = true
  show(<UnknownLinks />)
  expect((await screen.findByRole('alert')).textContent).toMatch(/rete/)
  h.fail = false
  h.links = null
  fireEvent.click(screen.getByRole('button', { name: 'Riprova' }))
  expect(await screen.findByRole('link', { name: 'Accedi' })).toBeTruthy()
  expect(screen.queryByText(/^Nessuno/)).toBeNull()
})

it('accanto al ripristino avvisa solo se ce ne sono', async () => {
  show(<UnknownLinksNotice />)
  await screen.findByText(/Un link già mandato è ancora aperto/)
  cleanup()
  h.links = [link('noto')]
  show(<UnknownLinksNotice />)
  await new Promise((r) => setTimeout(r, 50))
  expect(screen.queryByText(/ancora apert/)).toBeNull()
})
