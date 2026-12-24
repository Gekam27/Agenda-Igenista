/**
 * QA Fase 4 — pagina PC nel DOM (jsdom): testo della nota assente dal DOM prima di "Mostra nota", nessun campo
 * modificabile per la nota, spellcheck=false, sparizione dopo 5 minuti / pagehide / revoca, niente storage/cookie,
 * stato del telefono "ritirata" (mai "letta"). Telefono = PhoneTransfer reale, server = fake con la semantica SQL.
 * La pagina vera in un browser vero è provata in e2e/poltrona-trasferimento.spec.ts.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { approvedNoteHash } from '../../domain/chair/organize/approve'
import { PcPage } from '../../pc/PcPage'
import type { TransferRemote } from '../remote'
import { loadQa, type QaApi } from './adapter'
import { CLINICAL, PERSONAL, World, newCtl, wrapRemote, type Hasher } from './harness'

let api: QaApi
const hash = approvedNoteHash as unknown as Hasher
const NOTE_LINES = CLINICAL.flatMap((s) => s.lines)

beforeAll(async () => {
  api = await loadQa()
})

let storageWrites: string[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } })
  storageWrites = []
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string) {
    storageWrites.push(`storage:${k}`)
  })
  vi.spyOn(indexedDB, 'open').mockImplementation((n: string) => {
    storageWrites.push(`indexedDB:${n}`)
    throw new Error('vietato')
  })
  const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')!
  vi.spyOn(document, 'cookie', 'set').mockImplementation((v: string) => {
    storageWrites.push(`cookie:${v}`)
    desc.set?.call(document, v)
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const realSetTimeout = globalThis.setTimeout.bind(globalThis)

async function step(w: World, ms = 2_000) {
  w.clock.advance(ms)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
async function waitUntil(w: World, pred: () => boolean, max = 30) {
  for (let i = 0; i < max && !pred(); i++) {
    // la cifratura (WebCrypto) finisce fuori dalle microtask: un giro vero del ciclo degli eventi (timer vero salvato
    // prima di quelli finti) evita che, con la CI carica, il tempo finto corra avanti prima che la nota sia decifrata.
    await act(async () => {
      await new Promise<void>((r) => realSetTimeout(r, 0))
    })
    await step(w, 1_000)
  }
  expect(pred()).toBe(true)
}

const html = () => document.body.innerHTML
const hasNoteText = () => NOTE_LINES.some((l) => html().includes(l))

async function toNoteReady(w: World) {
  const pcCtl = newCtl()
  render(<PcPage remote={wrapRemote(api, w.server.pc(), pcCtl) as unknown as TransferRemote} now={() => w.clock.now()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Mostra il codice QR' }))
  await waitUntil(w, () => !!screen.queryByTestId('invito'))
  const invite = screen.getByTestId('invito').textContent!.trim()
  const F = w.phone()
  const paired = await F.phone.pair(F.phone.parseQr(invite))
  await waitUntil(w, () => !!screen.queryByTestId('codice'))
  expect(screen.getByTestId('codice').textContent!.replace(/\D/g, '')).toBe(paired.code)
  F.phone.confirmStation(paired.code)
  await F.phone.send('vis-qa-1')
  await waitUntil(w, () => !!screen.queryByRole('button', { name: 'Mostra nota' }))
  return { F, pcCtl, paired }
}

describe('QA4-D pagina PC (DOM)', () => {
  it('D1 nota ricevuta: testo assente dal DOM prima di Mostra; dopo = sezioni approvate; niente personali', async () => {
    const w = new World(api, hash)
    const { F } = await toNoteReady(w)
    expect(screen.getByText(/Nota ricevuta/)).toBeInTheDocument()
    expect(hasNoteText()).toBe(false)
    expect(html()).not.toContain('Zelinda')
    fireEvent.click(screen.getByRole('button', { name: 'Mostra nota' }))
    for (const l of NOTE_LINES) expect(screen.getByText(l)).toBeInTheDocument()
    expect(html()).not.toContain(PERSONAL)
    expect(html()).not.toContain('Quaglierini')
    expect(html()).not.toContain('diciotto per cento')
    // nessun campo modificabile per la nota; spellcheck=false sulla pagina
    const note = document.querySelector('.pc-note, [aria-label="Nota"]')!
    expect(note).not.toBeNull()
    expect(note.querySelectorAll('input, textarea, [contenteditable="true"], [contenteditable=""]').length).toBe(0)
    expect(document.querySelectorAll('textarea').length).toBe(0)
    expect(note.closest('[spellcheck="false"]')).not.toBeNull()
    // il telefono: "ritirata", mai "letta"
    expect(await F.phone.refresh()).toBe('ritirata')
    expect(storageWrites).toEqual([])
  })

  it('D2 Copia solo su clic, per sezione e per tutta la nota', async () => {
    const w = new World(api, hash)
    await toNoteReady(w)
    const wt = navigator.clipboard.writeText as unknown as ReturnType<typeof vi.fn>
    expect(wt).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Mostra nota' }))
    expect(wt).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Copia «Osservazioni cliniche»/ }))
    await act(async () => {})
    expect(wt).toHaveBeenCalledTimes(1)
    const copied = String(wt.mock.calls[0][0])
    expect(copied).toContain('Non si osserva sanguinamento al sondaggio')
    expect(copied).not.toContain('Lucidatura')
    fireEvent.click(screen.getByRole('button', { name: 'Copia tutta la nota' }))
    await act(async () => {})
    for (const l of NOTE_LINES) expect(String(wt.mock.calls[1][0])).toContain(l)
    expect(String(wt.mock.calls[1][0])).not.toContain(PERSONAL)
  })

  it('D3 dopo 5 minuti dall\'arrivo la nota sparisce dal DOM (anche se mostrata)', async () => {
    const w = new World(api, hash)
    await toNoteReady(w)
    fireEvent.click(screen.getByRole('button', { name: 'Mostra nota' }))
    expect(hasNoteText()).toBe(true)
    await step(w, api.T.PC_NOTE_TTL_MS + 3_000)
    await waitUntil(w, () => !hasNoteText(), 5)
    expect(screen.queryByRole('button', { name: 'Mostra nota' })).toBeNull()
  })

  it('D4 pagehide: nota cancellata dal DOM', async () => {
    const w = new World(api, hash)
    await toNoteReady(w)
    fireEvent.click(screen.getByRole('button', { name: 'Mostra nota' }))
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(hasNoteText()).toBe(false)
  })

  it('D5 revoca dal telefono prima del ritiro: il PC non mostra nulla e lo dice', async () => {
    const w = new World(api, hash)
    const pcCtl = newCtl()
    render(<PcPage remote={wrapRemote(api, w.server.pc(), pcCtl) as unknown as TransferRemote} now={() => w.clock.now()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Mostra il codice QR' }))
    await waitUntil(w, () => !!screen.queryByTestId('invito'))
    const F = w.phone()
    const paired = await F.phone.pair(F.phone.parseQr(screen.getByTestId('invito').textContent!.trim()))
    await waitUntil(w, () => !!screen.queryByTestId('codice'))
    F.phone.confirmStation(paired.code)
    pcCtl.down.add('*')
    await F.phone.send('vis-qa-1')
    await F.phone.revoke()
    pcCtl.down.clear()
    await waitUntil(w, () => /chiuso il collegamento/.test(document.body.textContent ?? ''))
    expect(screen.queryByRole('button', { name: 'Mostra nota' })).toBeNull()
    expect(hasNoteText()).toBe(false)
    expect(screen.queryByTestId('codice')).toBeNull()
  })

  it('D6 "Ho finito": DOM vuoto della nota e del codice', async () => {
    const w = new World(api, hash)
    await toNoteReady(w)
    fireEvent.click(screen.getByRole('button', { name: 'Mostra nota' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ho finito' }))
    await act(async () => {})
    expect(hasNoteText()).toBe(false)
    expect(screen.queryByTestId('codice')).toBeNull()
  })

  it('D7 smontaggio della pagina: niente timer di polling che restano attivi', async () => {
    const w = new World(api, hash)
    const pcCtl = newCtl()
    const { unmount } = render(<PcPage remote={wrapRemote(api, w.server.pc(), pcCtl) as unknown as TransferRemote} now={() => w.clock.now()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Mostra il codice QR' }))
    await waitUntil(w, () => !!screen.queryByTestId('invito'))
    unmount()
    const n = pcCtl.log.length
    await step(w, 10_000)
    expect(pcCtl.log.length).toBe(n)
  })
})
