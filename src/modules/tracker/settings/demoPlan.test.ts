import { describe, expect, it } from 'vitest'
import { demoFee, missingFeeFields, previousValues } from './demoPlan'

describe('completar datos de prueba', () => {
  it('solo llena los campos vacíos de la iguala (#19)', () => {
    const demo = demoFee({ type: 'PHYSICAL_PERSON' }, 2, '2026-12-03', false)
    expect(demo).toEqual({ monthlyFee: 3900, feePackage: 'Contabilidad e impuestos', extraHourlyRate: 650, annualAdjustment: '2027-01-01' })
    // Iguala vacía con paquete y tarifa propios: se respetan.
    const mine = { monthlyFee: 0, feePackage: 'Paquete E2E Laura', extraHourlyRate: 900, annualAdjustment: '' }
    expect(missingFeeFields(mine, demo)).toEqual({ monthlyFee: 3900, annualAdjustment: '2027-01-01' })
    // Todo capturado: no cambia nada.
    expect(missingFeeFields({ monthlyFee: 4200, feePackage: 'Básico', extraHourlyRate: 700, annualAdjustment: '2027-03-01' }, demo)).toEqual({})
    // Sin documento de iguala: se llena completa.
    expect(missingFeeFields({}, demo)).toEqual(demo)
  })

  it('el cliente que queda sin iguala conserva la iguala en 0', () => {
    const demo = demoFee({ type: 'LEGAL_ENTITY' }, 3, '2026-12-03', true)
    expect(demo.monthlyFee).toBe(0)
    expect(missingFeeFields({}, demo)).not.toHaveProperty('monthlyFee')
  })

  it('guarda el valor anterior de cada campo que llena (RF-ADM-06)', () => {
    const before = { monthlyFee: 0, feePackage: 'Paquete E2E Laura', rfc: undefined }
    expect(previousValues(before, { monthlyFee: 3900, rfc: 'VIHD821003AB1' })).toEqual({ monthlyFee: 0, rfc: null })
  })
})
