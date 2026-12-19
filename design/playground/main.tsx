import { createRoot } from 'react-dom/client'
import './fonts.css'
import './playground.css'
import { Playground } from './Playground'

createRoot(document.getElementById('root')!).render(<Playground />)
