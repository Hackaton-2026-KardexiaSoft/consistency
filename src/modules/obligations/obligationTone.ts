import type { Obligation } from '../../models'
import { semaphoreForDate, type SemaphoreSettings } from '../calendar/semaphoreSettings'

/** Estado visual de una obligación: combina su estatus con la fecha límite. */
export type ObligationTone = 'done' | 'progress' | 'soon' | 'late'

export const TONE_ORDER: ObligationTone[] = ['done', 'progress', 'soon', 'late']

export function localDateKey(date = new Date()): string {
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${m}-${d}`
}

export function obligationTone(
  o: Pick<Obligation, 'status' | 'dueDate'>,
  settings?: SemaphoreSettings,
  today = localDateKey(),
): ObligationTone {
  if (o.status === 'DONE') return 'done'
  if (o.status === 'OVERDUE' || (!!o.dueDate && o.dueDate < today)) return 'late'
  return semaphoreForDate(o.dueDate, false, settings) === 'green' ? 'progress' : 'soon'
}
