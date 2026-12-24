/**
 * In poltrona, Fase 4 — pagina PC (pc.html): riceve UNA nota approvata dal telefono.
 * Niente account, niente service worker, niente storage, niente supabase-js: solo memoria e fetch anonimo.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../theme/tokens.css'
import '../theme/base.css'
import { PcPage } from './PcPage'

// Mai dentro un iframe (clickjacking): la pagina non parte.
const framed = (() => {
  try {
    return window.top !== window.self
  } catch {
    return true
  }
})()

// Ritorno dalla cache avanti/indietro: si ricarica pulita (niente stato vecchio in memoria).
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {framed ? <p role="alert">Questa pagina non si può aprire dentro un’altra pagina.</p> : <PcPage />}
  </StrictMode>,
)
