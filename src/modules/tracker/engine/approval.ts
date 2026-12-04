// Aprobación semanal (CU-07, RF-APR-01 a 04): reglas de pantalla sin Firestore.
import type { BlockStatus } from '../types'
import { addDays, fmtDay } from './dates'

// Horas reales: confirmadas o aprobadas. Sin conciliar: lo que el contador todavía no confirma.
// Aprobación y Carga semanal cuentan con las mismas listas para que sus horas coincidan (#33).
export const REAL_STATUSES: readonly BlockStatus[] = ['CONFIRMED', 'APPROVED']
export const UNRECONCILED_STATUSES: readonly BlockStatus[] = ['SUGGESTED', 'UNCLASSIFIED', 'PENDING']

// Domingo de la semana; la llave de la semana es el lunes.
export function weekEnd(weekKey: string): string {
  return addDays(weekKey, 6)
}

// La semana sigue en curso mientras hoy no pase de su domingo.
export function weekInProgress(weekKey: string, today: string): boolean {
  return today <= weekEnd(weekKey)
}

// Aprobar cierra la semana completa, también los días que faltan (#4). No se bloquea, porque la demo
// aprueba la semana actual el mismo día, pero con la semana en curso se pide confirmación.
export function unfinishedWeekWarning(weekKey: string, today: string, name: string): string | null {
  if (!weekInProgress(weekKey, today)) return null
  return `La semana todavía no termina (hasta el ${fmtDay(weekEnd(weekKey))}). Si la apruebas, ${name} ya no podrá registrar ni corregir los días que faltan. ¿Aprobar de todos modos?`
}

export type WeekState = 'APPROVED' | 'APPROVED_NO_RECORD' | 'INCOMPLETE' | 'READY' | 'EMPTY'

// Estado de la semana de una persona (minutos y días de la semana). Sin documento de semana pero con
// horas aprobadas y nada confirmado ni por conciliar (bloques de «Simular mes aprobado» anteriores),
// la semana se ve aprobada aunque no haya aprobación que reabrir (#15, #32).
export function personWeekState(r: { hasApproval: boolean; pendingDays: number; confirmed: number; pending: number; approved: number }): WeekState {
  if (r.hasApproval) return 'APPROVED'
  if (r.pendingDays > 0 || r.pending > 0) return 'INCOMPLETE'
  if (r.confirmed > 0) return 'READY'
  return r.approved > 0 ? 'APPROVED_NO_RECORD' : 'EMPTY'
}

// Tarjeta «Personas»: cuántas semanas del equipo ya tienen aprobación.
export function closedWeeksLabel(n: number): string {
  return `${n} ${n === 1 ? 'semana cerrada' : 'semanas cerradas'}`
}
