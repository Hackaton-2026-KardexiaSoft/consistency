import { Link, NavLink, useLocation } from 'react-router-dom'
import type { Role } from '../models'
import { HOME_ITEM, sectionsFor, type NavItem } from './navigationConfig'

const FIRM = 'Téllez Ponce & Asociados'
const asset = (file: string) => `${import.meta.env.BASE_URL}${file}`

/**
 * Marca del despacho. Sobre fondo tinta se muestra el logo dorado sin fondo;
 * sobre fondo claro, el emblema dentro de un sello tinta (el dorado no contrasta con el papel).
 */
export function WorkspaceBrand({ to, onNavigate, tone = 'dark', compact = false }: {
  to?: string
  onNavigate?: () => void
  tone?: 'dark' | 'light'
  /** Solo el emblema (menú contraído). */
  compact?: boolean
}) {
  const label = to ? `${FIRM} · Siscount, ir al inicio` : `${FIRM} · Siscount`
  let content
  if (tone === 'dark' && !compact) {
    content = (
      <span className="grid w-full justify-items-center gap-2">
        <img src={asset('logo-despacho.png')} alt="" width={176} height={129} className="h-auto w-[176px] max-w-full" />
        <span aria-hidden="true" className="flex w-full items-center gap-2 text-[0.62rem] font-semibold tracking-[0.14em] text-nav-label uppercase">
          <span className="h-px flex-1 bg-white/12" />Siscount<span className="h-px flex-1 bg-white/12" />
        </span>
      </span>
    )
  } else if (tone === 'dark') {
    content = <img src={asset('logo-despacho-emblema.png')} alt="" width={44} height={44} className="size-11" />
  } else {
    content = (
      <>
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-ink">
          <img src={asset('logo-despacho-emblema.png')} alt="" width={32} height={32} className="size-8" />
        </span>
        <span aria-hidden="true" className={compact ? 'hidden' : 'grid leading-tight'}>
          <span className="font-display text-[1.02rem] font-semibold text-ink">Téllez Ponce</span>
          <span className="text-[0.62rem] font-medium tracking-[0.12em] text-muted uppercase">& Asociados · Siscount</span>
        </span>
      </>
    )
  }
  const cls = `inline-flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg text-inherit no-underline ${tone === 'dark' && !compact ? 'w-full' : ''}`
  return to
    ? <Link to={to} onClick={onNavigate} aria-label={label} title={compact ? FIRM : undefined} className={cls}>{content}</Link>
    : <span role="img" aria-label={label} className={cls}>{content}</span>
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
