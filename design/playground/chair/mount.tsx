import { createRoot } from 'react-dom/client'
import { getContext, type Context } from './context'
import { leaveOtherStudios } from './lease'
import { Chair } from './Chair'
export function mount(context?: Context) {
  if (document.getElementById('seatDialog')) return
  const el = document.createElement('dialog')
  el.id = 'seatDialog'
  el.setAttribute('aria-label', 'In poltrona')
  document.body.append(el)
  const root = createRoot(el)
  let session = 0
  function quit() {
    root.unmount()
    el.close()
    el.remove()
    if (!context) location.assign('?pazienti')
  }
  function render(p: Context) {
    leaveOtherStudios(p.studio)
    session += 1
    root.render(<Chair key={session} seed={!context && session === 1} p={p} quit={quit} change={render} />)
  }
  el.oncancel = (e) => e.preventDefault()
  el.showModal()
  render(context ?? getContext())
}
