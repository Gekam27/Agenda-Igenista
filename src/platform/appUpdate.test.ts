import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reloadWhenIdle, trackEdits } from './appUpdate'

let stop: () => void
let cancel: () => void
beforeEach(() => {
  vi.useFakeTimers()
  stop = trackEdits()
  cancel = () => {}
})
afterEach(() => {
  cancel()
  stop()
  vi.useRealTimers()
  document.body.innerHTML = ''
  document.body.className = ''
})

function type(html = '<textarea></textarea>') {
  document.body.innerHTML = html
  const el = document.body.firstElementChild as HTMLTextAreaElement
  el.value = 'testo'
  el.dispatchEvent(new Event('input', { bubbles: true }))
  return el
}

it('senza modifiche aperte ricarica subito', () => {
  const reload = vi.fn()
  cancel = reloadWhenIdle(reload)
  expect(reload).toHaveBeenCalledTimes(1)
})

it('con un modulo in compilazione aspetta che venga chiuso, poi ricarica una volta sola', () => {
  const el = type()
  const reload = vi.fn()
  cancel = reloadWhenIdle(reload)
  vi.advanceTimersByTime(60_000)
  expect(reload).not.toHaveBeenCalled()
  el.remove()
  vi.advanceTimersByTime(30_000)
  expect(reload).toHaveBeenCalledTimes(1)
})

it('dopo la chiusura lascia il tempo di finire l’ultimo salvataggio', () => {
  const el = type()
  const reload = vi.fn()
  cancel = reloadWhenIdle(reload)
  el.remove()
  vi.advanceTimersByTime(2_000)
  expect(reload).not.toHaveBeenCalled()
  vi.advanceTimersByTime(4_000)
  expect(reload).toHaveBeenCalledTimes(1)
})

it('durante la seduta in poltrona non ricarica mai', () => {
  document.body.classList.add('chair-on')
  const reload = vi.fn()
  cancel = reloadWhenIdle(reload)
  vi.advanceTimersByTime(20 * 60_000)
  expect(reload).not.toHaveBeenCalled()
  document.body.classList.remove('chair-on')
  vi.advanceTimersByTime(10_000)
  expect(reload).toHaveBeenCalledTimes(1)
})
