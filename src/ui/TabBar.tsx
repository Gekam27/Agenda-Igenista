import { Link, useLocation, matchPath } from 'react-router-dom'
import { Icon } from './Icon'

const destinations = [
  { to: '/', label: 'Oggi', icon: 'today', related: ['/giorno/*'] },
  { to: '/agenda', label: 'Agenda', icon: 'agenda', related: ['/appuntamento/*'] },
  { to: '/pazienti', label: 'Pazienti', icon: 'patients' },
  { to: '/richiami', label: 'Richiami', icon: 'bell', rail: true },
  { to: '/recap', label: 'Recap', icon: 'riepilogo' },
  { to: '/lavoro', label: 'Lavoro', icon: 'lavoro', rail: true },
  { to: '/studi', label: 'Studi', icon: 'studio', rail: true },
  { to: '/trattamenti', label: 'Trattamenti', icon: 'igiene', rail: true },
  { to: '/impostazioni', label: 'Altro', icon: 'settings', related: ['/privacy', '/esporta-ai'] },
]

export function TabBar() {
  const { pathname } = useLocation()
  return (
    <nav className="tabbar" aria-label="Navigazione principale">
      <div className="tabbar-inner">
        <div className="tabbar-brand">
          <svg width="32" height="32" viewBox="0 0 36 36" fill="none" stroke="currentColor"
            strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
            <path d="M3 6q9 0 15 5 6-5 15-5v22q-9 0-15 4-6-4-15-4zM18 11v21M9 13l4 2m-4 4 4 2m10-6 4-2" />
          </svg>
          <span>Agenda Igienista</span>
        </div>
        {destinations.map(({ to, label, icon, rail, related }) => {
          const active = matchPath({ path: to, end: to === '/' }, pathname) ||
            related?.some(pattern => matchPath(pattern, pathname))
          return (
            <Link key={to} to={to} className={rail ? 'tab rail-only' : 'tab'}
              aria-current={active ? 'page' : undefined}>
              <Icon name={icon} size={21} />
              {label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
