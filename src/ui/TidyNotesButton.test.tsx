/**
 * Fase 0 — revisione (punto 12): note già in ordine ma con dubbi (avvisi di tidyNotesReport) → si apre la
 * stessa anteprima con gli avvisi, invece del solo messaggio "già in ordine". Applicare senza cambiamenti
 * non tocca né le note né la storia.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ToastProvider } from './Feedback'
import { TidyNotesButton } from './Notes'
import { tidyNotes } from '../domain/tidyNotes'

afterEach(cleanup)

function setup(notes: string) {
  const onApply = vi.fn()
  render(
    <ToastProvider>
      <TidyNotesButton notes={notes} onApply={onApply} />
    </ToastProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /Sistema le note/ }))
  return onApply
}

describe('TidyNotesButton', () => {
  it('note già in ordine e senza dubbi: solo il messaggio, nessuna anteprima', () => {
    setup(tidyNotes('placca abbondante'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Le note sono già in ordine')
  })

  it('note già in ordine ma con una contraddizione: anteprima con l’avviso', () => {
    const tidy = tidyNotes('sanguinamento: sì\nsanguinamento: no')
    const onApply = setup(tidy)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('compare sia presente sia assente')
    fireEvent.click(screen.getByRole('button', { name: /Usa questa versione/ }))
    expect(onApply).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('note da sistemare: anteprima e applica con la storia', () => {
    const onApply = setup('placca abbondante e poi consigliato scovolino')
    fireEvent.click(screen.getByRole('button', { name: /Usa questa versione/ }))
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(onApply.mock.calls[0][0].notesHistory[0].text).toBe('placca abbondante e poi consigliato scovolino')
  })
})
