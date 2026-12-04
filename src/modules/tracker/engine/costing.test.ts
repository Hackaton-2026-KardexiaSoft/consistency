import { describe, expect, it } from 'vitest'
import type { LevelCost } from '../types'
import { planLevelCost, validateLevelCost } from './costing'

const lc = (id: string, level: number, hourlyCost: number, validFrom: string, validTo = ''): LevelCost => ({
  id,
  level,
  hourlyCost,
  validFrom,
  validTo,
  createdAt: 0,
  createdBy: '',
})

describe('vigencias del costo por nivel (RF-ADM-03)', () => {
  const costs = [lc('n6', 6, 750, '2025-01-01'), lc('n2-vieja', 2, 200, '2025-01-01', '2025-12-31'), lc('n2', 2, 240, '2026-01-01')]

  it('programa un costo futuro cerrando la vigencia abierta el día anterior', () => {
    const plan = planLevelCost(costs, { level: 6, hourlyCost: 800, validFrom: '2027-01-01', validTo: '' })
    expect(plan.error).toBeNull()
    expect(plan.close).toEqual({ cost: costs[0], validTo: '2026-12-31' })
    expect(plan.confirm).toBe('La vigencia actual del nivel 6 (desde 2025-01-01) se cerrará el 2026-12-31. ¿Continuar?')
  })

  it('cierra la vigencia abierta aunque el nivel tenga vigencias anteriores ya cerradas', () => {
    const plan = planLevelCost(costs, { level: 2, hourlyCost: 260, validFrom: '2026-03-01', validTo: '' })
    expect(plan.error).toBeNull()
    expect(plan.close?.cost.id).toBe('n2')
    expect(plan.close?.validTo).toBe('2026-02-28')
  })

  it('sin traslape no cierra nada', () => {
    expect(planLevelCost(costs, { level: 3, hourlyCost: 320, validFrom: '2026-01-01', validTo: '' })).toEqual({ error: null, close: null, confirm: '' })
    expect(planLevelCost(costs, { level: 2, hourlyCost: 180, validFrom: '2024-01-01', validTo: '2024-12-31' })).toEqual({ error: null, close: null, confirm: '' })
  })

  it('una vigencia nueva con fecha final que se traslapa sigue dando error', () => {
    const plan = planLevelCost(costs, { level: 6, hourlyCost: 800, validFrom: '2027-01-01', validTo: '2027-12-31' })
    expect(plan.close).toBeNull()
    expect(plan.error).toBe('Se traslapa con la vigencia 2025-01-01 → sin fin del nivel 6. Para cerrarla el día anterior, deja vacía la fecha final.')
  })

  it('no cierra una vigencia que empieza el mismo día o después de la nueva', () => {
    expect(planLevelCost(costs, { level: 6, hourlyCost: 800, validFrom: '2025-01-01', validTo: '' })).toEqual({
      error: 'Se traslapa con la vigencia 2025-01-01 → sin fin del nivel 6.',
      close: null,
      confirm: '',
    })
    expect(planLevelCost(costs, { level: 6, hourlyCost: 800, validFrom: '2024-06-01', validTo: '' }).close).toBeNull()
  })

  it('no cierra nada si también se traslapa con una vigencia cerrada', () => {
    const plan = planLevelCost(costs, { level: 2, hourlyCost: 260, validFrom: '2025-06-01', validTo: '' })
    expect(plan.close).toBeNull()
    expect(plan.error).toBe('Se traslapa con la vigencia 2025-01-01 → 2025-12-31 del nivel 2.')
  })

  it('valida nivel, costo y fechas antes de buscar traslapes', () => {
    expect(planLevelCost(costs, { level: 7, hourlyCost: 800, validFrom: '2027-01-01', validTo: '' }).error).toBe('El nivel debe estar entre 1 y 6.')
    expect(planLevelCost(costs, { level: 6, hourlyCost: 0, validFrom: '2027-01-01', validTo: '' }).error).toBe('El costo por hora debe ser mayor a 0.')
    expect(planLevelCost(costs, { level: 6, hourlyCost: 800, validFrom: '', validTo: '' }).error).toBe('Indica desde cuándo aplica.')
    expect(planLevelCost(costs, { level: 6, hourlyCost: 800, validFrom: '2027-01-01', validTo: '2026-12-31' }).error).toBe('La fecha final no puede ser anterior a la inicial.')
  })

  it('validateLevelCost sigue rechazando cualquier traslape', () => {
    expect(validateLevelCost(costs, { level: 6, hourlyCost: 800, validFrom: '2027-01-01', validTo: '' })).toMatch(/traslapa/)
    expect(validateLevelCost(costs, { level: 4, hourlyCost: 420, validFrom: '2027-01-01', validTo: '' })).toBeNull()
  })
})
