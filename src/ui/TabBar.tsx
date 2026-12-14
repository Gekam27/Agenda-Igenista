import { NavLink } from 'react-router-dom'
import { Icon } from './Icon'

const TABS = [
  { to: '/', label: 'Oggi', icon: 'today', end: true },
  { to: '/agenda', label: 'Agenda', icon: 'agenda' },
  { to: '/pazienti', label: 'Pazienti', icon: 'patients' },
  { to: '/recap', label: 'Recap', icon: 'recap' },
  { to: '/impostazioni', label: 'Altro', icon: 'settings' },
]

export function TabBar() {
  return (
    <nav className="tabbar" aria-label="Navigazione principale">
      <div className="tabbar-inner">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `tab${isActive ? ' active' : ''}`}>
            <Icon name={t.icon} />
            {t.label}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
