import { describe, expect, it } from 'vitest'
import type { AppUser, Client } from '../../../models'
import type { BlockStatus, LevelCost } from '../types'
import { clientMargins } from '../engine/costing'
import { clientsWithoutFee, demoFee, finishedWorkdays, missingFeeFields, planSimulatedMonth, planWeekApprovals, previousValues, simulationMessage, workdays } from './demoPlan'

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

describe('simular mes aprobado', () => {
  const staff = [{ id: 'op1', name: 'Andrea Cruz', role: 'OPERATOR', active: true, level: 2 }] as AppUser[]
  const costs = [{ id: 'lc2', level: 2, hourlyCost: 240, validFrom: '2025-01-01', validTo: '' }] as LevelCost[]
  const clients = [
    { id: 'c0', name: 'Café La Esquina', type: 'LEGAL_ENTITY', status: 'ACTIVE', accountantId: 'op1', monthlyFee: 1800 },
    { id: 'c1', name: 'Constructora Aurora', type: 'LEGAL_ENTITY', status: 'ACTIVE', accountantId: 'op1', monthlyFee: 7800 },
  ] as Client[]
  const base = {
    month: '2026-11',
    days: finishedWorkdays('2026-11', '2026-12-03'),
    clients,
    staff,
    costs,
    existingIds: new Set<string>(),
    closedWeeks: new Set<string>(),
    actorId: 'admin',
    now: 1,
  }

  it('solo usa días de semanas terminadas (#15, #32)', () => {
    expect(workdays('2026-11')).toHaveLength(21)
    // Hoy jueves 3 dic: la semana del lun 30 nov sigue en curso.
    const days = finishedWorkdays('2026-11', '2026-12-03')
    expect(days).toHaveLength(20)
    expect(days[0]).toBe('2026-11-02')
    expect(days[days.length - 1]).toBe('2026-11-27')
    // El lunes 7 dic esa semana ya terminó.
    expect(finishedWorkdays('2026-11', '2026-12-07')).toContain('2026-11-30')
    // Diciembre todavía no tiene una semana terminada.
    expect(finishedWorkdays('2026-12', '2026-12-03')).toEqual([])
  })

  it('congela el costo como al aprobar y no repite bloques ni toca semanas aprobadas (TT-12)', () => {
    const planned = planSimulatedMonth(base)
    expect(planned.length).toBeGreaterThan(0)
    expect(planned.every((p) => p.block.weekKey < '2026-11-30' && p.block.status === 'APPROVED' && p.block.approvedBy === 'admin')).toBe(true)
    expect(planned.every((p) => p.block.frozenLevel === 2 && p.block.frozenCostId === 'lc2')).toBe(true)
    const first = planned[0].block
    expect(first.frozenCost).toBe(Math.round((first.minutes / 60) * 240 * 100) / 100)
    // Una segunda corrida no repite ids.
    expect(planSimulatedMonth({ ...base, existingIds: new Set(planned.map((p) => p.id)) })).toEqual([])
    // Una semana con weekApprovals no recibe horas nuevas.
    const closed = planSimulatedMonth({ ...base, closedWeeks: new Set(['op1_2026-11-02']) })
    expect(closed.map((p) => p.id)).toEqual(planned.filter((p) => p.block.weekKey !== '2026-11-02').map((p) => p.id))
    // Sin nivel no se inventa uno: queda sin costo, igual que al aprobar.
    const noLevel = planSimulatedMonth({ ...base, staff: [{ ...staff[0], level: undefined }] })
    expect(noLevel[0].block).toMatchObject({ frozenLevel: null, frozenCost: null, frozenCostId: null })
  })

  it('cierra cada persona y semana simuladas sin tocar aprobaciones ni semanas con pendientes (#15, #32)', () => {
    const blk = (id: string, userId: string, weekKey: string, status: BlockStatus, minutes: number, frozenCost: number | null) => ({ id, userId, weekKey, month: '2026-11', status, minutes, frozenCost })
    const blocks = [
      blk('simblk_c0_2026-11_0', 'op1', '2026-11-02', 'APPROVED', 60, 100.333),
      blk('simblk_c0_2026-11_1', 'op1', '2026-11-02', 'APPROVED', 45, 50.333),
      blk('b-descartado', 'op1', '2026-11-02', 'DISCARDED', 30, null),
      blk('simblk_c1_2026-11_0', 'op2', '2026-11-09', 'APPROVED', 50, 200),
      blk('b-confirmado', 'op2', '2026-11-09', 'CONFIRMED', 40, null),
      blk('simblk_c2_2026-11_0', 'op3', '2026-11-16', 'APPROVED', 30, 90),
      blk('simblk_c3_2026-11_0', 'op4', '2026-11-23', 'APPROVED', 70, 280),
      // Bloque de una corrida anterior en la semana en curso: esa semana no se cierra.
      blk('simblk_c1_2026-11_16', 'op1', '2026-11-30', 'APPROVED', 74, 296),
    ]
    const idle = [
      { userId: 'op4', weekKey: '2026-11-23', resolution: 'PENDING' as const },
      { userId: 'op1', weekKey: '2026-11-02', resolution: 'DISCARD' as const },
    ]
    const { create, open } = planWeekApprovals({
      month: '2026-11',
      today: '2026-12-03',
      blocks,
      idle,
      closedWeeks: new Set(['op3_2026-11-16']),
      actor: { id: 'admin', name: 'Laura Méndez' },
      now: 5,
    })
    expect(create).toEqual([
      { id: 'op1_2026-11-02', userId: 'op1', weekKey: '2026-11-02', status: 'APPROVED', approvedBy: 'admin', approvedByName: 'Laura Méndez', approvedAt: 5, totalMinutes: 105, totalCost: 150.67 },
    ])
    expect(open).toEqual(['op2_2026-11-09', 'op4_2026-11-23'])
  })

  it('con pocos clientes deja sin iguala al último activo y sigue saliendo un margen negativo (#20)', () => {
    // El seed local: 4 clientes activos, ninguno cae en i % 7 === 6.
    const four = [
      { id: 'c0', name: 'Café La Esquina', type: 'LEGAL_ENTITY', status: 'ACTIVE', accountantId: 'op1' },
      { id: 'c1', name: 'Constructora Aurora', type: 'LEGAL_ENTITY', status: 'ACTIVE', accountantId: 'op1' },
      { id: 'c2', name: 'Dr. Héctor Villanueva', type: 'PHYSICAL_PERSON', status: 'ACTIVE', accountantId: 'op1' },
      { id: 'c3', name: 'Grupo Textil', type: 'LEGAL_ENTITY', status: 'ACTIVE', accountantId: 'op1' },
    ] as Client[]
    const noFee = clientsWithoutFee(four)
    expect([...noFee]).toEqual(['c3'])
    const withFee = four.map((c, i) => ({ ...c, ...missingFeeFields(c, demoFee(c, i, '2026-12-03', noFee.has(c.id))) }))
    expect(withFee.map((c) => c.monthlyFee)).toEqual([1800, 7800, 3900, undefined])
    const planned = planSimulatedMonth({ ...base, clients: withFee })
    const margins = clientMargins(planned.map((p) => ({ id: p.id, ...p.block })), withFee)
    expect(margins.find((r) => r.clientId === 'c3')?.fee).toBeNull()
    expect(margins.find((r) => r.clientId === 'c0')!.margin).toBeLessThan(0)
    // Con siete o más activos se conserva la regla de uno de cada siete.
    const nine = Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, status: 'ACTIVE' as const }))
    expect([...clientsWithoutFee(nine)]).toEqual(['c6'])
  })

  it('dice qué simuló y qué cerró, en singular o plural', () => {
    const nov = finishedWorkdays('2026-11', '2026-12-03')
    const oct = finishedWorkdays('2026-10', '2026-12-03')
    expect(simulationMessage({ month: '2026-11', days: nov, blocks: 40, weeks: 16, open: 0 })).toBe(
      'Se simularon 40 bloques aprobados de noviembre 2026, hasta el vie 27 nov (solo semanas terminadas), y se cerraron 16 semanas.'
    )
    expect(simulationMessage({ month: '2026-10', days: oct, blocks: 1, weeks: 1, open: 0 })).toBe('Se simuló 1 bloque aprobado de octubre 2026 y se cerró 1 semana.')
    expect(simulationMessage({ month: '2026-11', days: nov, blocks: 0, weeks: 16, open: 0 })).toBe('Noviembre 2026 ya estaba simulado; se cerraron 16 semanas que faltaban.')
    expect(simulationMessage({ month: '2026-11', days: nov, blocks: 0, weeks: 0, open: 1 })).toBe(
      'Noviembre 2026 ya estaba simulado. 1 semana quedó abierta porque tiene horas pendientes de conciliar o aprobar; se cierra al aprobarla en Aprobación semanal.'
    )
    expect(simulationMessage({ month: '2026-10', days: oct, blocks: 12, weeks: 0, open: 2 })).toBe(
      'Se simularon 12 bloques aprobados de octubre 2026. 2 semanas quedaron abiertas porque tienen horas pendientes de conciliar o aprobar; se cierran al aprobarlas en Aprobación semanal.'
    )
  })
})
