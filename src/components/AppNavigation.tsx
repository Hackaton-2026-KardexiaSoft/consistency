import {
  Activity, BarChart3, Briefcase, CalendarDays, ClipboardList, Clock3, FileText,
  FolderOpen, Grid2X2, History, KanbanSquare, LayoutDashboard, ListChecks,
  Monitor, ReceiptText, Settings2, UsersRound, Wallet, type LucideIcon,
} from 'lucide-react'
import { Link, NavLink } from 'react-router-dom'
import type { Role } from '../models'

type Item = { label: string; path: string; icon: LucideIcon; manage?: boolean }

const sections: { label: string; items: Item[]; adminOnly?: boolean }[] = [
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

export function WorkspaceBrand({ to, onNavigate }: { to: string; onNavigate?: () => void }) {
  return (
    <Link to={to} onClick={onNavigate} className="inline-flex min-h-11 shrink-0 items-center gap-2.5 text-inherit no-underline">
      <img src="/logo.png" alt="" width={36} height={36} className="rounded-lg bg-white object-contain p-0.5" onError={e => { e.currentTarget.hidden = true }} />
      <span className="text-lg font-bold tracking-tight">Siscount</span>
    </Link>
  )
}

export function AppNavigation({ base, role, onNavigate }: { base: string; role: Role; onNavigate?: () => void }) {
  const admin = role === 'ADMIN' || role === 'SUPERUSER'
  const renderLink = ({ label, path, icon: Icon }: Item) => (
    <NavLink key={path} to={base + path} end={!path} onClick={onNavigate} className={({ isActive }) =>
      `flex min-h-9 items-center gap-2.5 rounded-lg px-3 py-2 text-[0.85rem] leading-snug no-underline max-lg:min-h-11 ${
        isActive ? 'bg-accent/18 font-semibold text-[#ccf6e8]' : 'text-[#d5e1e7] hover:bg-white/8 hover:text-white'
      }`
    }>
      <Icon size={16} aria-hidden="true" className="shrink-0" />
      {label}
    </NavLink>
  )

  return (
    <nav aria-label="Navegación principal" className="flex flex-col gap-4 px-3 pb-4">
      {renderLink({ label: 'Inicio', path: '', icon: LayoutDashboard })}
      {sections.map(section => {
        if (section.adminOnly && !admin) return null
        const items = section.items.filter(item => !item.manage || role !== 'OPERATOR')
        if (!items.length) return null
        return (
          <section key={section.label} aria-label={section.label}>
            <p className="mx-3 mt-0 mb-1 text-[0.69rem] font-semibold tracking-wider text-[#aebfc9] uppercase">{section.label}</p>
            <div className="grid">{items.map(renderLink)}</div>
          </section>
        )
      })}
    </nav>
  )
}
