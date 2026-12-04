import { Columns3, List } from 'lucide-react'
import { NavLink } from 'react-router-dom'

export function TaskViewLinks({ base }: { base: string }) {
  return (
    <nav aria-label="Vista de tareas" className="inline-flex gap-0.5 rounded-[9px] bg-segment p-[3px]">
      {([{ path: 'tasks', label: 'Lista', icon: List }, { path: 'kanban', label: 'Kanban', icon: Columns3 }]).map(({ path, label, icon: Icon }) => (
        <NavLink key={path} end to={`${base}/${path}`} className={({ isActive }) =>
          `inline-flex min-h-9 items-center gap-1.5 rounded-[7px] px-3.5 text-sm font-semibold no-underline ${isActive ? 'bg-white text-ink shadow-[0_1px_2px_rgba(20,28,46,.15)]' : 'text-muted hover:text-ink'}`}>
          <Icon size={15} strokeWidth={1.8} aria-hidden="true" />{label}
        </NavLink>
      ))}
    </nav>
  )
}
