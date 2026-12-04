import type { Task } from '../../models'
import type { ObligationTone } from '../obligations/obligationTone'
import { localDateKey } from '../obligations/obligationTone'

/** Días hábiles hasta la fecha límite (negativo si ya venció). */
export function daysUntil(dueDate: string, today = localDateKey()): number {
  const parse = (v: string) => Date.parse(`${v}T00:00:00Z`)
  return Math.round((parse(dueDate) - parse(today)) / 86400000)
}

/** Tono del semáforo de una tarea: misma escala que las obligaciones. */
export function taskTone(t: Pick<Task, 'status' | 'dueDate'>, today = localDateKey()): ObligationTone {
  if (t.status === 'COMPLETED') return 'done'
  if (!t.dueDate) return 'progress'
  const days = daysUntil(t.dueDate, today)
  if (days < 0) return 'late'
  if (days <= 3) return 'soon'
  return 'progress'
}

/** Texto corto del plazo: "Vencida hace 2 días", "Vence hoy", "En 5 días". */
export function deadlineText(t: Pick<Task, 'status' | 'dueDate'>, today = localDateKey()): string {
  if (t.status === 'COMPLETED') return 'Completada'
  if (!t.dueDate) return 'Sin fecha'
  const days = daysUntil(t.dueDate, today)
  if (days < 0) return days === -1 ? 'Venció ayer' : `Vencida hace ${-days} días`
  if (days === 0) return 'Vence hoy'
  if (days === 1) return 'Vence mañana'
  return `En ${days} días`
}
