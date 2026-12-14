import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './theme/tokens.css'
import './theme/base.css'
import App from './App'
import { startAutoLock } from './platform/autolock'
import { requestPersistentStorage } from './platform/storage'

registerSW({ immediate: true })
requestPersistentStorage()
startAutoLock()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
