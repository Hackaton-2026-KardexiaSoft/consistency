// RNF-10 Minimización: los eventos crudos se conservan 90 días y luego se borran.
// Los bloques, la inactividad con su evidencia y las aprobaciones se conservan siempre.
import { addDays } from './dates'

export const RAW_EVENT_RETENTION_DAYS = 90

// Primer día que se conserva: se borran los eventos con fecha anterior a este.
export function retentionCutoff(today: string, days = RAW_EVENT_RETENTION_DAYS): string {
  return addDays(today, -days)
}

export function isExpiredEvent(eventDate: string, today: string, days = RAW_EVENT_RETENTION_DAYS): boolean {
  return eventDate < retentionCutoff(today, days)
}

// La purga corre una vez al día (la primera sesión de administración del día).
export function retentionDue(lastRunDay: string | undefined | null, today: string): boolean {
  return !lastRunDay || lastRunDay < today
}
