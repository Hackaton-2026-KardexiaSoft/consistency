import { Columns3, List } from 'lucide-react'
import { NavLink } from 'react-router-dom'

export function TaskViewLinks({ base }: { base: string }) {
  return (
    <nav aria-label="Vista de tareas" className="inline-flex gap-1 rounded-xl border border-solid border-border bg-surface p-1">
      {([{ path: 'tasks', label: 'Lista', icon: List }, { path: 'kanban', label: 'Kanban', icon: Columns3 }]).map(({ path, label, icon: Icon }) => (
        <NavLink key={path} end to={`${base}/${path}`} className={({ isActive }) =>
          `inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold no-underline ${isActive ? 'bg-accent-soft text-action' : 'text-muted hover:bg-brand-soft'}`}>
          <Icon size={16} aria-hidden="true" />{label}
        </NavLink>
      ))}
    </nav>
  )
}
