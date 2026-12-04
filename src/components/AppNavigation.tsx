import { Link, NavLink, useLocation } from 'react-router-dom'
import type { Role } from '../models'
import { HOME_ITEM, sectionsFor, type NavItem } from './navigationConfig'

export function WorkspaceBrand({ to, onNavigate, tone = 'dark', compact = false }: {
  to?: string
  onNavigate?: () => void
  tone?: 'dark' | 'light'
  /** Solo el monograma (menú contraído). */
  compact?: boolean
}) {
  const cls = 'inline-flex min-h-11 shrink-0 items-center gap-2.5 text-inherit no-underline'
  const content = (
    <>
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-brass font-display text-lg font-semibold text-ink">S</span>
      <span className={compact ? 'sr-only' : 'grid leading-tight'}>
        <span className={`font-display text-[1.2rem] font-semibold ${tone === 'dark' ? 'text-white' : 'text-ink'}`}>Siscount</span>
        <span className={`text-[0.66rem] font-medium tracking-[0.12em] uppercase ${tone === 'dark' ? 'text-nav-label' : 'text-muted'}`}>Despacho contable</span>
      </span>
    </>
  )
  return to
    ? <Link to={to} onClick={onNavigate} className={cls}>{content}</Link>
    : <span className={cls}>{content}</span>
}

export function AppNavigation({ base, role, onNavigate, collapsed = false }: {
  base: string
  role: Role
  onNavigate?: () => void
  /** Franja de iconos: las etiquetas quedan solo para lectores de pantalla y como título. */
  collapsed?: boolean
}) {
  const { pathname } = useLocation()
  const matches = (item: NavItem) =>
    [item.path, ...(item.also ?? [])].some(p => p && (pathname === base + p || pathname.startsWith(base + p + '/')))

  const renderLink = (item: NavItem) => {
    const { label, path, icon: Icon } = item
    return (
      <NavLink
        key={label}
        to={base + path}
        end={!path}
        onClick={onNavigate}
        title={collapsed ? label : undefined}
        className={({ isActive }) => {
          const active = isActive || matches(item)
          return `flex min-h-10 items-center rounded-[7px] text-[0.875rem] leading-snug no-underline max-lg:min-h-11 ${collapsed ? 'justify-center px-0' : 'gap-3 px-3 py-2'} ${
            active
              ? 'bg-white/10 font-semibold text-white shadow-[inset_3px_0_0_var(--brass)]'
              : 'text-nav-text hover:bg-white/6 hover:text-white'
          }`
        }}
      >
        <Icon size={collapsed ? 19 : 17} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
        <span className={collapsed ? 'sr-only' : undefined}>{label}</span>
      </NavLink>
    )
  }

  return (
    <nav aria-label="Navegación principal" className={`flex flex-col pb-6 ${collapsed ? 'gap-3 px-2.5' : 'gap-5 px-3'}`}>
      {renderLink(HOME_ITEM)}
      {sectionsFor(role).map(section => (
        <section key={section.label} aria-label={section.label}>
          {collapsed
            ? <hr aria-hidden="true" className="mx-2 mt-0 mb-3 border-0 border-t border-solid border-white/10" />
            : <p className="mx-3 mt-0 mb-1.5 text-[0.66rem] font-semibold tracking-[0.12em] text-nav-label uppercase">{section.label}</p>}
          <div className="grid gap-0.5">{section.items.map(renderLink)}</div>
        </section>
      ))}
    </nav>
  )
}
