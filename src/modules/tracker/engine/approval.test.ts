import { describe, expect, it } from 'vitest'
import { closedWeeksLabel, personWeekState, unfinishedWeekWarning, weekEnd, weekInProgress } from './approval'

describe('aprobación semanal', () => {
  it('da el estado de la semana de cada persona', () => {
    const base = { hasApproval: false, pendingDays: 0, confirmed: 0, pending: 0, approved: 0 }
    expect(personWeekState(base)).toBe('EMPTY')
    expect(personWeekState({ ...base, confirmed: 60 })).toBe('READY')
    expect(personWeekState({ ...base, confirmed: 60, pending: 15, pendingDays: 1 })).toBe('INCOMPLETE')
    expect(personWeekState({ ...base, approved: 60, pendingDays: 1 })).toBe('INCOMPLETE') // inactividad sin motivo
    expect(personWeekState({ ...base, hasApproval: true, approved: 60 })).toBe('APPROVED')
  })

  it('horas aprobadas sin documento de semana se ven aprobadas, no «Sin datos» (#15, #32)', () => {
    const base = { hasApproval: false, pendingDays: 0, confirmed: 0, pending: 0, approved: 106 }
    expect(personWeekState(base)).toBe('APPROVED_NO_RECORD')
    // Con algo confirmado o por conciliar todavía se puede aprobar la semana.
    expect(personWeekState({ ...base, confirmed: 30 })).toBe('READY')
    expect(personWeekState({ ...base, pending: 30, pendingDays: 1 })).toBe('INCOMPLETE')
  })

  it('la semana sigue en curso hasta su domingo', () => {
    expect(weekEnd('2026-11-30')).toBe('2026-12-06')
    expect(weekInProgress('2026-11-30', '2026-11-30')).toBe(true)
    expect(weekInProgress('2026-11-30', '2026-12-06')).toBe(true)
    expect(weekInProgress('2026-11-30', '2026-12-07')).toBe(false)
  })

  it('pide confirmación antes de aprobar una semana que no ha terminado (#4)', () => {
    expect(unfinishedWeekWarning('2026-11-30', '2026-12-03', 'Andrea Cruz')).toBe(
      'La semana todavía no termina (hasta el dom 6 dic). Si la apruebas, Andrea Cruz ya no podrá registrar ni corregir los días que faltan. ¿Aprobar de todos modos?'
    )
    expect(unfinishedWeekWarning('2026-11-23', '2026-12-03', 'Andrea Cruz')).toBeNull()
  })

  it('cuenta las semanas cerradas en singular y plural (#34)', () => {
    expect(closedWeeksLabel(0)).toBe('0 semanas cerradas')
    expect(closedWeeksLabel(1)).toBe('1 semana cerrada')
    expect(closedWeeksLabel(3)).toBe('3 semanas cerradas')
  })
})
