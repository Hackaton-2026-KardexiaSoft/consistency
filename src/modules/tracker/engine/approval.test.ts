import { describe, expect, it } from 'vitest'
import { closedWeeksLabel } from './approval'

describe('aprobación semanal', () => {
  it('cuenta las semanas cerradas en singular y plural (#34)', () => {
    expect(closedWeeksLabel(0)).toBe('0 semanas cerradas')
    expect(closedWeeksLabel(1)).toBe('1 semana cerrada')
    expect(closedWeeksLabel(3)).toBe('3 semanas cerradas')
  })
})
