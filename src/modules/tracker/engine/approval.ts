// Aprobación semanal (CU-07, RF-APR-01 a 04): reglas de pantalla sin Firestore.
import { addDays, fmtDay } from './dates'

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

// Tarjeta «Personas»: cuántas semanas del equipo ya tienen aprobación.
export function closedWeeksLabel(n: number): string {
  return `${n} ${n === 1 ? 'semana cerrada' : 'semanas cerradas'}`
}
