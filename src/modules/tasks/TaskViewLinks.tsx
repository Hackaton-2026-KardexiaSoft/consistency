import { CalendarDays, Columns3, List } from 'lucide-react'
import { NavLink } from 'react-router-dom'

/** Pestañas de las vistas de tareas: Lista, Kanban y Calendario. */
export function TaskViewLinks({ base }: { base: string }) {
  const tabs = [
    { to: `${base}/tasks`, label: 'Lista', icon: List },
    { to: `${base}/kanban`, label: 'Kanban', icon: Columns3 },
    { to: `${base}/calendar?mostrar=task`, label: 'Calendario', icon: CalendarDays },
  ]
  return (
    <nav aria-label="Vistas de tareas" className="mb-5 flex gap-1 overflow-x-auto border-0 border-b border-solid border-border print:hidden">
      {tabs.map(({ to, label, icon: Icon }) => (
        <NavLink key={label} end to={to} className={({ isActive }) =>
          `-mb-px inline-flex min-h-11 items-center gap-2 border-0 border-b-2 border-solid px-4 text-sm font-semibold whitespace-nowrap no-underline ${isActive ? 'border-brass text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
          <Icon size={16} strokeWidth={1.8} aria-hidden="true" />{label}
        </NavLink>
      ))}
    </nav>
  )
}
