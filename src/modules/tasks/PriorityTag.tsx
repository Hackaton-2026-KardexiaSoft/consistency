import { ChevronsUp, ChevronUp, Circle, CircleAlert, CircleCheck, CircleDot, Minus } from 'lucide-react'
import type { TaskPriority, TaskStatus } from '../../models'

const PRIORITY = {
  HIGH: { label: 'Alta', cls: 'text-danger-ink', icon: ChevronsUp },
  MEDIUM: { label: 'Media', cls: 'text-warning-ink', icon: ChevronUp },
  LOW: { label: 'Baja', cls: 'text-muted', icon: Minus },
} as const

/** Prioridad con icono de flecha: no depende sólo del color. */
export function PriorityTag({ priority = 'MEDIUM' }: { priority?: TaskPriority }) {
  const { label, cls, icon: Icon } = PRIORITY[priority] ?? PRIORITY.MEDIUM
  return (
    <span className={`inline-flex items-center gap-1 text-[0.8rem] font-semibold ${cls}`}>
      <Icon size={14} strokeWidth={2.4} aria-hidden="true" />
      <span><span className="sr-only">Prioridad </span>{label}</span>
    </span>
  )
}

const STATUS = {
  PENDING: { label: 'Pendiente', cls: 'bg-subtle text-muted border-border', icon: Circle },
  IN_PROGRESS: { label: 'En progreso', cls: 'bg-info-soft text-info-ink border-transparent', icon: CircleDot },
  COMPLETED: { label: 'Completada', cls: 'bg-success-soft text-success-ink border-transparent', icon: CircleCheck },
} as const

/** Estado de la tarea; si está vencida se marca en rojo con su propio icono. */
export function TaskStatusBadge({ status, overdue = false }: { status: TaskStatus; overdue?: boolean }) {
  const base = STATUS[status] ?? STATUS.PENDING
  const late = overdue && status !== 'COMPLETED'
  const Icon = late ? CircleAlert : base.icon
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border border-solid px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${late ? 'border-transparent bg-danger-soft text-danger-ink' : base.cls}`}>
      <Icon size={12} strokeWidth={2.4} aria-hidden="true" />
      {base.label}{late && ' · vencida'}
    </span>
  )
}
