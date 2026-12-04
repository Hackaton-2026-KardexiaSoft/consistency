import {
  Activity, BarChart3, Briefcase, CalendarDays, CalendarRange, CheckCheck, ClipboardList, Clock3, FileText,
  FolderOpen, History, Inbox, LayoutDashboard, ListChecks, Monitor, PiggyBank, RadioTower, ReceiptText,
  RefreshCw, Settings2, SlidersHorizontal, UsersRound, Wallet, type LucideIcon,
} from 'lucide-react'
import type { Role } from '../models'

/** manage: no lo ve el contador (OPERATOR); admin: solo Administrador y Superusuario. */
export type NavItem = { label: string; path: string; icon: LucideIcon; manage?: boolean; admin?: boolean; also?: string[] }
export type NavSection = { label: string; items: NavItem[]; adminOnly?: boolean }

/** Submenú de Configuración (solo Administrador y Superusuario). */
export const SETTINGS_ITEMS: NavItem[] = [
  { label: 'Usuarios', path: '/users', icon: UsersRound },
  { label: 'Aplicaciones', path: '/tracked-apps', icon: Monitor },
  { label: 'Tarifas por cliente', path: '/rates', icon: ReceiptText },
  { label: 'Costo por hora', path: '/costs', icon: Wallet },
]

export const HOME_ITEM: NavItem = { label: 'Inicio', path: '', icon: LayoutDashboard }

export const NAV_SECTIONS: NavSection[] = [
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
    { label: 'Tareas', path: '/tasks', icon: ClipboardList, also: ['/kanban'] },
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
    { label: 'Configuración', path: '/users', icon: SlidersHorizontal, also: SETTINGS_ITEMS.map(i => i.path) },
  ] },
]

const EXTRA: Record<string, { section: string; label: string }> = {
  '/notifications': { section: 'Cuenta', label: 'Notificaciones' },
  '/panel-user': { section: 'Cuenta', label: 'Mi perfil' },
  '/kanban': { section: 'Trabajo', label: 'Tareas' },
}

export const isAdminRole = (role?: Role) => role === 'ADMIN' || role === 'SUPERUSER'

/** Secciones visibles para un rol. */
export function sectionsFor(role: Role): NavSection[] {
  return NAV_SECTIONS
    .filter(s => !s.adminOnly || isAdminRole(role))
    .map(s => ({ ...s, items: s.items.filter(i => (!i.manage || role !== 'OPERATOR') && (!i.admin || isAdminRole(role))) }))
    .filter(s => s.items.length > 0)
}

/** Ruta de migas para la barra superior: sección y página según la URL. */
export function routeMeta(pathname: string, base: string): { section?: string; label: string; detail?: boolean } {
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : pathname
  if (!rest || rest === '/') return { label: 'Inicio' }
  const first = '/' + rest.split('/').filter(Boolean)[0]
  const detail = rest.split('/').filter(Boolean).length > 1
  const setting = SETTINGS_ITEMS.find(i => i.path === first)
  if (setting) return { section: 'Configuración', label: setting.label }
  for (const s of NAV_SECTIONS) {
    const item = s.items.find(i => i.path === first)
    if (item) return { section: s.label, label: item.label, detail }
  }
  const extra = EXTRA[first]
  return extra ? { ...extra, detail } : { label: 'Siscount' }
}
