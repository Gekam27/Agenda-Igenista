import { createRoot } from 'react-dom/client'
import './fonts.css'

const root = createRoot(document.getElementById('root')!)
if (new URLSearchParams(location.search).has('pazienti')) {
  void import('./patients/Patients').then(({ Patients }) => root.render(<Patients />))
} else if (new URLSearchParams(location.search).has('agenda')) {
  void import('./agenda/Agenda').then(({ Agenda }) => root.render(<Agenda />))
} else if (new URLSearchParams(location.search).has('oggi')) {
  void import('./oggi/Explore').then(({ Explore }) => root.render(<Explore />))
} else {
  void import('./Playground').then(({ Playground }) => root.render(<Playground />))
}
