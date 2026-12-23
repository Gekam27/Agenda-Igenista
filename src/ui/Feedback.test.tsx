import { StrictMode, useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Sheet, ToastProvider, useToast } from './Feedback'

afterEach(cleanup)

function Page({ autoFocus = false, onClose = () => {} }: { autoFocus?: boolean; onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  const [inner, setInner] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Apri foglio</button>
      <a href="#dietro">Dietro</a>
      {open && (
        <Sheet title="Foglio" onClose={() => { onClose(); setOpen(false) }}>
          <input aria-label="Campo" autoFocus={autoFocus} />
          <button onClick={() => setInner(true)}>Ultimo</button>
          {inner && <Sheet title="Interno" onClose={() => setInner(false)}>contenuto</Sheet>}
        </Sheet>
      )}
    </>
  )
}
const openSheet = () => {
  const opener = screen.getByRole('button', { name: 'Apri foglio' })
  opener.focus()
  fireEvent.click(opener)
  return opener
}
const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey })

it('aprendo un foglio il fuoco entra nel foglio e alla chiusura torna dov’era', () => {
  render(<Page />)
  const opener = openSheet()
  expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(opener).toHaveFocus()
})

it('rispetta il campo con autoFocus e torna comunque al pulsante di partenza', () => {
  render(<Page autoFocus />)
  const opener = openSheet()
  expect(screen.getByLabelText('Campo')).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: 'Chiudi' }))
  expect(opener).toHaveFocus()
})

it('con Tab non si esce dal foglio, in nessuna delle due direzioni', () => {
  render(<Page />)
  openSheet()
  const close = screen.getByRole('button', { name: 'Chiudi' })
  const last = screen.getByRole('button', { name: 'Ultimo' })
  last.focus()
  tab()
  expect(close).toHaveFocus()
  tab(true)
  expect(last).toHaveFocus()
})

it('Esc chiude solo il foglio più in alto', () => {
  const onClose = vi.fn()
  render(<Page onClose={onClose} />)
  openSheet()
  fireEvent.click(screen.getByRole('button', { name: 'Ultimo' }))
  expect(screen.getAllByRole('dialog')).toHaveLength(2)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
})

it('l’avviso compare in una zona annunciata già presente nella pagina', () => {
  function Button() {
    const toast = useToast()
    return <button onClick={() => toast('Salvato')}>Salva</button>
  }
  render(<ToastProvider><Button /></ToastProvider>)
  const live = screen.getByRole('status')
  expect(live).toBeEmptyDOMElement()
  fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
  expect(live).toHaveTextContent('Salvato')
})

it('se chi chiude il foglio sposta il fuoco altrove, il fuoco resta lì', () => {
  function Dictate() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Apri</button>
        <textarea aria-label="Note" />
        {open && (
          <Sheet title="Foglio" onClose={() => setOpen(false)}>
            <button onClick={() => { setOpen(false); screen.getByLabelText('Note').focus() }}>Scrivi</button>
          </Sheet>
        )}
      </>
    )
  }
  render(<Dictate />)
  screen.getByRole('button', { name: 'Apri' }).focus()
  fireEvent.click(screen.getByRole('button', { name: 'Apri' }))
  fireEvent.click(screen.getByRole('button', { name: 'Scrivi' }))
  expect(screen.getByLabelText('Note')).toHaveFocus()
})

it('anche con StrictMode il campo con autoFocus tiene il fuoco', () => {
  render(<StrictMode><Page autoFocus /></StrictMode>)
  openSheet()
  expect(screen.getByLabelText('Campo')).toHaveFocus()
})
