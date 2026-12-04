import { NavLink, Outlet } from 'react-router-dom'
import { homeRouteForRole, useAuth } from '../../hooks/useAuth'
import { SETTINGS_ITEMS } from '../../components/navigationConfig'

/**
 * Configuración del despacho: agrupa Usuarios, Aplicaciones, Tarifas y Costos
 * con un submenú a la izquierda. Cada sección conserva su ruta.
 */
export default function SettingsLayout() {
  const { profile } = useAuth()
  if (!profile) return null
  const base = homeRouteForRole(profile.role)
  return (
    <div className="min-w-0">
      <header className="mb-6 grid gap-1.5 border-0 border-b border-solid border-border pb-5">
        <p className="eyebrow">Administración</p>
        <h1 className="m-0">Configuración</h1>
        <p className="m-0 text-sm text-muted">Equipo, captura automática, tarifas y costos del despacho.</p>
      </header>
      <div className="flex flex-wrap items-start gap-6 lg:flex-nowrap">
        <nav aria-label="Secciones de configuración" className="w-full shrink-0 lg:w-56">
          <ul className="m-0 flex list-none gap-1 overflow-x-auto p-0 lg:grid">
            {SETTINGS_ITEMS.map(({ label, path, icon: Icon }) => (
              <li key={path} className="shrink-0">
                <NavLink to={base + path} className={({ isActive }) =>
                  `flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm no-underline ${isActive ? 'bg-surface font-semibold text-ink shadow-[inset_3px_0_0_var(--brass),0_1px_2px_rgba(20,28,46,0.08)]' : 'text-muted hover:bg-surface hover:text-ink'}`}>
                  <Icon size={17} strokeWidth={1.75} aria-hidden="true" />{label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 flex-1">
          <Outlet />
        </div>
      </div>
    </div>
  )
}
