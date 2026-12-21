import { createRoot } from 'react-dom/client'
import './fonts.css'

const root = createRoot(document.getElementById('root')!)
window.addEventListener('seat', (e) => {
  const context = (e as CustomEvent).detail
  void import('./chair/mount').then(({ mount }) => mount(context))
})
if (new URLSearchParams(location.search).has('poltrona')) {
  void import('./chair/mount').then(({ mount }) => mount())
} else if (new URLSearchParams(location.search).has('pazienti')) {
  void import('./patients/Patients').then(({ Patients }) => root.render(<Patients />))
} else if (new URLSearchParams(location.search).has('agenda')) {
  void import('./agenda/Agenda').then(({ Agenda }) => root.render(<Agenda />))
} else if (new URLSearchParams(location.search).has('oggi')) {
  void import('./oggi/Explore').then(({ Explore }) => root.render(<Explore />))
} else {
  void import('./Playground').then(({ Playground }) => root.render(<Playground />))
}
