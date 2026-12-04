import type { Task, TaskPriority, TaskStatus } from '../../models'

// Textos y reglas de tareas compartidos por la lista, el Kanban, el detalle y los paneles.
export const STATUS_LABEL: Record<TaskStatus, string> = {
  PENDING: 'Pendiente',
  IN_PROGRESS: 'En progreso',
  COMPLETED: 'Completada'
}

export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  LOW: 'Baja',
  MEDIUM: 'Media',
  HIGH: 'Alta'
}

export function localToday() {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function isOverdue(t: Task): boolean {
  return t.status !== 'COMPLETED' &&
    !!t.dueDate &&
    t.dueDate < localToday()
}
