// Aprobación semanal (CU-07, RF-APR-01 a 04): reglas de pantalla sin Firestore.

// Tarjeta «Personas»: cuántas semanas del equipo ya tienen aprobación.
export function closedWeeksLabel(n: number): string {
  return `${n} ${n === 1 ? 'semana cerrada' : 'semanas cerradas'}`
}
