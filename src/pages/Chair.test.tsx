/**
 * Revisione finale #3/#7 — Chair (In poltrona) con la dettatura: le ultime parole dette finiscono SALVATE nelle
 * note della visita (non solo in memoria) con "Fine seduta"/"Salva ed esci", con "Esci", quando la pagina va in
 * background (pagehide) e quando la pagina viene smontata (gesto indietro). Store finto in memoria, finto
 * riconoscitore Web Speech, dati esclusivamente sintetici. Nessuna modifica visiva: si usano i pulsanti esistenti.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UA, fakeCtor } from '../ui/dictation/testing/fakeWebSpeech'
import type { SRCtor } from '../ui/dictation/webSpeech'

const fake = vi.hoisted(() => {
  type Saved = { id: string; notes: string; [k: string]: unknown }
  const saves: Saved[] = []
  const listeners = new Set<() => void>()
  const store = {
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    patients: { get: async (id: string) => ({ id, firstName: 'Anna', lastName: 'Bianchi', studioIds: ['s-1'] }) },
    appointments: { get: async () => undefined, setStatus: async () => {} },
    settings: { get: async () => ({}) },
    treatmentTypes: { get: async () => undefined },
    visits: {
      byAppointment: async () => undefined,
      get: async () => undefined,
      byPatient: async () => [],
      save: async (v: Saved) => {
        const saved = { ...v, id: v.id ?? 'visita-sintetica-1' }
        saves.push(saved)
        return saved
      },
    },
  }
  return { store, saves }
})

vi.mock('../data', () => ({ store: fake.store, vault: { unlocked: true, onChange: () => () => {} } }))

const { Chair } = await import('./Chair')

type W = { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }

function Home() {
  const nav = useNavigate()
  return (
    <button type="button" onClick={() => nav('/poltrona/p-sintetico')}>
      apri
    </button>
  )
}

/** Monta Chair con un finto riconoscimento locale e la dettatura già avviata. */
async function chairDictating() {
  const f = fakeCtor({ available: ['available'] })
  Object.defineProperty(window.navigator, 'userAgent', { value: UA.desktopChrome, configurable: true })
  ;(window as unknown as W).SpeechRecognition = f.ctor
  localStorage.setItem('dettatura-locale-avviso-letto', '1')
  const { ToastProvider } = await import('../ui/Feedback')
  const view = render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/', '/poltrona/p-sintetico']} initialIndex={1}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/poltrona/:id" element={<Chair />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
  const mic = await screen.findByRole('button', { name: /Detta le note/ })
  await act(async () => mic.click())
  await waitFor(() => expect(f.instances).toHaveLength(1))
  await waitFor(() => expect(screen.getByRole('button', { name: /Sto ascoltando/ })).toBeInTheDocument())
  return { f, rec: f.instances[0], view }
}

const lastSavedNotes = () => fake.saves.at(-1)?.notes

beforeEach(() => {
  fake.saves.length = 0
})

afterEach(() => {
  cleanup()
  delete (window as unknown as W).SpeechRecognition
  localStorage.clear()
  vi.useRealTimers()
})

describe('Chair — revisione finale #3/#7: le ultime parole dettate vengono SALVATE nella visita', () => {
  it('"Salva ed esci": definitivo in arrivo dopo lo stop e intermedio rimasto sono nelle note salvate', async () => {
    const { rec } = await chairDictating()
    act(() => rec.final('placca 30% non sanguina'))
    act(() => rec.interim('tasca 5 mm sul'))
    act(() => screen.getByRole('button', { name: /Salva ed esci/ }).click())
    await act(async () => {
      rec.final('tasca 5 mm sul 26')
      rec.end()
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'apri' })).toBeInTheDocument())
    expect(lastSavedNotes()).toBe('Placca 30% non sanguina Tasca 5 mm sul 26')
  })

  it('"Esci" mentre arriva l’ultima frase: la frase è salvata', async () => {
    const { rec } = await chairDictating()
    act(() => rec.interim('mobilità grado 1 sul 41'))
    act(() => screen.getByRole('button', { name: /Esci/ }).click())
    await act(async () => rec.end())
    await waitFor(() => expect(screen.getByRole('button', { name: 'apri' })).toBeInTheDocument())
    expect(lastSavedNotes()).toBe('Mobilità grado 1 sul 41')
  })

  it('pagehide (app chiusa o in background): l’intermedio è nel salvataggio fatto SUBITO, senza aspettare il salvataggio automatico', async () => {
    const { rec } = await chairDictating()
    act(() => rec.final('sondaggio fatto'))
    act(() => rec.interim('nessun sanguinamento sul 16'))
    vi.useFakeTimers() // i timer della pagina in background sono fermi: il salvataggio automatico non parte
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0) // solo le microtask della coda dei salvataggi
    expect(fake.saves.length).toBeGreaterThan(0)
    expect(lastSavedNotes()).toBe('Sondaggio fatto Nessun sanguinamento sul 16')
  })

  it('app in background (visibilitychange hidden): stesso comportamento di pagehide', async () => {
    const { rec } = await chairDictating()
    act(() => rec.interim('forse 4 mm al 36'))
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    try {
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(0)
      expect(lastSavedNotes()).toBe('Forse 4 mm al 36')
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    }
  })

  it('smontaggio (gesto indietro) mentre si detta: l’intermedio viene consegnato e salvato', async () => {
    const { rec, view } = await chairDictating()
    act(() => rec.final('placca 20%'))
    act(() => rec.interim('BOP 12%'))
    vi.useFakeTimers()
    view.unmount()
    await vi.advanceTimersByTimeAsync(0)
    expect(lastSavedNotes()).toBe('Placca 20% BOP 12%')
  })
})
