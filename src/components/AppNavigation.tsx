import {
  Activity, BarChart3, CheckCheck, Inbox, PiggyBank, RadioTower, RefreshCw, SlidersHorizontal, CalendarRange, Briefcase, CalendarDays, ClipboardList, Clock3, FileText,
  FolderOpen, Grid2X2, History, KanbanSquare, LayoutDashboard, ListChecks,
  Monitor, ReceiptText, Settings2, UsersRound, Wallet, type LucideIcon,
} from 'lucide-react'
import { Link, NavLink } from 'react-router-dom'
import type { Role } from '../models'

// manage: no lo ve el contador (OPERATOR); admin: solo administración.
type Item = { label: string; path: string; icon: LucideIcon; manage?: boolean; admin?: boolean }

const sections: { label: string; items: Item[]; adminOnly?: boolean }[] = [
  // Time Tracker (ERS v0.3): primero, porque es el flujo principal de la demo.
  { label: 'Time Tracker', items: [
    { label: 'Mi bandeja del día', path: '/inbox', icon: Inbox },
    { label: 'Aprobación semanal', path: '/approval', icon: CheckCheck, manage: true },
    { label: 'Planeación y carga', path: '/planning', icon: CalendarRange, manage: true },
    { label: 'Monitor en vivo', path: '/monitor', icon: RadioTower, manage: true },
    { label: 'Margen por cliente', path: '/margin', icon: PiggyBank, admin: true },
    { label: 'Configuración del tracker', path: '/tracker-settings', icon: SlidersHorizontal, admin: true },
    { label: 'Sincronizar con el proveedor', path: '/provider-sync', icon: RefreshCw, admin: true },
  ] },
  { label: 'Trabajo', items: [
    { label: 'Tareas', path: '/tasks', icon: ClipboardList },
    { label: 'Kanban', path: '/kanban', icon: KanbanSquare },
    { label: 'Registro de tiempos', path: '/time-tracker', icon: Clock3 },
    { label: 'Historial de actividades', path: '/activities', icon: History },
    { label: 'Sugerencias de horas', path: '/suggestions', icon: Activity },
    { label: 'Mi captura', path: '/capture', icon: Settings2 },
  ] },
  { label: 'Despacho', items: [
    { label: 'Clientes', path: '/clients', icon: UsersRound, manage: true },
    { label: 'Expedientes', path: '/expedientes', icon: FolderOpen },
    { label: 'Proyectos', path: '/projects', icon: Briefcase, manage: true },
    { label: 'Obligaciones fiscales', path: '/obligations', icon: ListChecks },
    { label: 'Calendario fiscal', path: '/calendar', icon: CalendarDays },
  ] },
  { label: 'Análisis', items: [
    { label: 'Panel del equipo', path: '/team', icon: BarChart3, manage: true },
    { label: 'Reportes', path: '/reports', icon: FileText, manage: true },
  ] },
  { label: 'Administración', adminOnly: true, items: [
    { label: 'Usuarios', path: '/users', icon: Grid2X2 },
    { label: 'Aplicaciones', path: '/tracked-apps', icon: Monitor },
    { label: 'Tarifas por cliente', path: '/rates', icon: ReceiptText },
    { label: 'Costo por hora', path: '/costs', icon: Wallet },
  ] },
]

export function WorkspaceBrand({ to, onNavigate, tone = 'dark' }: { to?: string; onNavigate?: () => void; tone?: 'dark' | 'light' }) {
  const cls = 'inline-flex min-h-11 shrink-0 items-center gap-2.5 text-inherit no-underline'
  const content = (
    <>
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-brass font-display text-lg font-semibold text-ink">S</span>
      <span className="grid leading-tight">
        <span className={`font-display text-[1.2rem] font-semibold ${tone === 'dark' ? 'text-white' : 'text-ink'}`}>Siscount</span>
        <span className={`text-[0.66rem] font-medium tracking-[0.12em] uppercase ${tone === 'dark' ? 'text-nav-label' : 'text-muted'}`}>Despacho contable</span>
      </span>
    </>
  )
  return to
    ? <Link to={to} onClick={onNavigate} className={cls}>{content}</Link>
    : <span className={cls}>{content}</span>
}

export function AppNavigation({ base, role, onNavigate }: { base: string; role: Role; onNavigate?: () => void }) {
  const admin = role === 'ADMIN' || role === 'SUPERUSER'
  const renderLink = ({ label, path, icon: Icon }: Item) => (
    <NavLink key={path} to={base + path} end={!path} onClick={onNavigate} className={({ isActive }) =>
      `flex min-h-10 items-center gap-3 rounded-[7px] px-3 py-2 text-[0.875rem] leading-snug no-underline max-lg:min-h-11 ${
        isActive
          ? 'bg-white/10 font-semibold text-white shadow-[inset_3px_0_0_var(--brass)]'
          : 'text-nav-text hover:bg-white/6 hover:text-white'
      }`
    }>
      <Icon size={17} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
      {label}
    </NavLink>
  )

  return (
    <nav aria-label="Navegación principal" className="flex flex-col gap-5 px-3 pb-6">
      {renderLink({ label: 'Inicio', path: '', icon: LayoutDashboard })}
      {sections.map(section => {
        if (section.adminOnly && !admin) return null
        const items = section.items.filter(item => (!item.manage || role !== 'OPERATOR') && (!item.admin || admin))
        if (!items.length) return null
        return (
          <section key={section.label} aria-label={section.label}>
            <p className="mx-3 mt-0 mb-1.5 text-[0.66rem] font-semibold tracking-[0.12em] text-nav-label uppercase">{section.label}</p>
            <div className="grid gap-0.5">{items.map(renderLink)}</div>
          </section>
        )
      })}
    </nav>
  )
}
