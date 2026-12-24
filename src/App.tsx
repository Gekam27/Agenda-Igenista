import { useEffect, useState } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { store, vault } from './data'
import { ensureDefaultTreatments } from './domain/seed'
import { startNotificationLoop } from './notifications/client'
import { refreshMorningPush } from './notifications/push'
import { startAutoSync } from './sync'
import { Agenda } from './pages/Agenda'
import { AiExport } from './pages/AiExport'
import { Chair } from './pages/Chair'
import { AppointmentForm } from './pages/AppointmentForm'
import { LockOfferScreen, RecoveryKeyScreen, SetupScreen, UnlockScreen } from './pages/Lock'
import { Oggi } from './pages/Oggi'
import { ConsentPage } from './pages/ConsentPage'
import { PatientCard } from './pages/PatientCard'
import { PatientView } from './pages/PatientView'
import { PatientForm, PatientList } from './pages/Patients'
import { Privacy } from './pages/Privacy'
import { Recap } from './pages/Recap'
import { Recalls } from './pages/Recalls'
import { ConflictsPage } from './pages/Conflicts'
import { Settings } from './pages/Settings'
import { SharedCardPage } from './pages/SharedCard'
import { startConsentGuard } from './share/consentGuard'
import { LINK_ROUTE } from './share/link'
import { SharePatient } from './pages/SharePatient'
import { StudioForm, StudioList, TreatmentList } from './pages/Studios'
import { VisitForm } from './pages/VisitForm'
import { DeadlinesPage, DocsPage, EcmPage, Work } from './pages/Work'
import { ToastProvider } from './ui/Feedback'
import { useUnlocked } from './ui/hooks'
import { APP_TITLE, pageTitle } from './ui/pageTitle'
import { TabBar } from './ui/TabBar'

/** Titolo scritto nella pagina: nella build di prova comincia con "PROVA". */
const baseTitle = document.title || APP_TITLE

function ScrollTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
    document.title = pageTitle(pathname, baseTitle)
    return () => {
      document.title = baseTitle
    }
  }, [pathname])
  return null
}

/** Il link di una scheda condivisa si apre senza cassaforte (è per il dentista). */
function Root() {
  const { pathname } = useLocation()
  if (pathname.startsWith(`${LINK_ROUTE}/`))
    return (
      <Routes>
        <Route path={`${LINK_ROUTE}/:id/:key`} element={<SharedCardPage />} />
      </Routes>
    )
  return <Gate />
}

function Gate() {
  const { pathname } = useLocation()
  const unlocked = useUnlocked()
  const [setUp, setSetUp] = useState<boolean>()
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null)
  // Primo avvio in corso (nuova agenda, backup o altro dispositivo): alla fine si suggerisce il blocco, una volta.
  const [offerLock, setOfferLock] = useState(false)
  useEffect(() => {
    const update = (exists: boolean) => {
      setSetUp(exists)
      if (!exists) setOfferLock(true)
    }
    // Se il blocco all'apertura è spento, la cassaforte si apre da sola.
    const check = () =>
      vault
        .openFromDevice()
        .catch(() => false)
        .then(() => vault.isSetUp())
        .then(update)
    check()
    return vault.onChange(() => {
      if (!vault.unlocked) check()
      else vault.isSetUp().then(update)
    })
  }, [])
  useEffect(() => {
    if (unlocked) ensureDefaultTreatments(store).catch(() => {})
    if (unlocked) refreshMorningPush(store).catch(() => {})
  }, [unlocked])

  useEffect(() => {
    // Blocco già attivo su questo dispositivo: niente da suggerire, nemmeno se poi si spegne.
    if (unlocked && offerLock && vault.requireUnlock) setOfferLock(false)
  }, [unlocked, offerLock])

  if (setUp === undefined) return null
  if (!setUp) return <SetupScreen onDone={(k) => { setRecoveryKey(k); setSetUp(true) }} />
  if (recoveryKey) return <RecoveryKeyScreen recoveryKey={recoveryKey} onDone={() => setRecoveryKey(null)} />
  if (!unlocked) return <UnlockScreen />
  if (offerLock && !vault.requireUnlock) return <LockOfferScreen onDone={() => setOfferLock(false)} />
  return (
    <>
      <ScrollTop />
      <Routes>
        <Route path="/" element={<Oggi />} />
        <Route path="/giorno/:date" element={<Oggi />} />
        <Route path="/agenda" element={<Agenda />} />
        <Route path="/appuntamento/nuovo" element={<AppointmentForm />} />
        <Route path="/appuntamento/:id" element={<AppointmentForm />} />
        <Route path="/pazienti" element={<PatientList />} />
        <Route path="/pazienti/nuovo" element={<PatientForm />} />
        <Route path="/pazienti/:id" element={<PatientCard />} />
        <Route path="/pazienti/:id/vista" element={<PatientView />} />
        <Route path="/pazienti/:id/modifica" element={<PatientForm />} />
        <Route path="/pazienti/:id/visita" element={<VisitForm />} />
        <Route path="/pazienti/:id/visita/:visitId" element={<VisitForm />} />
        <Route path="/pazienti/:id/condividi" element={<SharePatient />} />
        <Route path="/pazienti/:id/consenso" element={<ConsentPage />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/pazienti/:id/poltrona" element={<Chair />} />
        <Route path="/studi" element={<StudioList />} />
        <Route path="/studi/nuovo" element={<StudioForm />} />
        <Route path="/studi/:id" element={<StudioForm />} />
        <Route path="/trattamenti" element={<TreatmentList />} />
        <Route path="/lavoro" element={<Work />} />
        <Route path="/lavoro/ecm" element={<EcmPage />} />
        <Route path="/lavoro/scadenze" element={<DeadlinesPage />} />
        <Route path="/lavoro/documenti" element={<DocsPage />} />
        <Route path="/recap" element={<Recap />} />
        <Route path="/richiami" element={<Recalls />} />
        <Route path="/impostazioni" element={<Settings />} />
        <Route path="/da-rivedere" element={<ConflictsPage />} />
        <Route path="/esporta-ai" element={<AiExport />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {!pathname.endsWith('/vista') && <TabBar />}
    </>
  )
}

export default function App() {
  useEffect(() => {
    startNotificationLoop()
    startConsentGuard()
    startAutoSync()
  }, [])
  return (
    <HashRouter>
      <ToastProvider>
        <div className="app">
          <Root />
        </div>
      </ToastProvider>
    </HashRouter>
  )
}
