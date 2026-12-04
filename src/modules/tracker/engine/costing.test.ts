import { describe, expect, it } from 'vitest'
import type { Client } from '../../../models'
import type { ClientFeeHistory, LevelCost } from '../types'
import type { ClientMarginRow } from './costing'
import { feeForMonth, feeHistoryAfterSave, MARGIN_EXPORT_HEADERS, marginExportRows, marginWarnings, planLevelCost, suggestedFee, validateLevelCost } from './costing'

const client = (id: string, extra: Partial<Client> = {}): Client => ({
  id,
  name: `Cliente ${id}`,
  type: 'PHYSICAL_PERSON',
  status: 'ACTIVE',
  email: '',
  phone: '',
  createdAt: 0,
  ...extra,
})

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

describe('iguala sugerida (RF-COB-03)', () => {
  const costs = [lc('n1', 1, 180, '2025-01-01'), lc('n2', 2, 240, '2025-01-01'), lc('n3', 3, 320, '2025-01-01')]
  // Persona física con actividad empresarial: ISR 2 h N2, IVA 1.5 h N2, DIOT 1 h N1, balanza 1 h N2 y contabilidad 6 h N1.
  const hector = client('hector', { taxpayerTypes: ['PF_AE'] })

  it('costea solo las obligaciones del paquete en el mes, sin órdenes ad hoc ni extras', () => {
    // 4.5 h × 240 + 7 h × 180 = 2,340 × 1.35
    expect(suggestedFee(hector, '2026-12', costs)).toBe(3159)
    expect(suggestedFee(hector, '2026-12', costs, 0.5)).toBe(3510)
  })

  it('sirve para un mes sin órdenes generadas, como el mes simulado', () => {
    expect(suggestedFee(hector, '2026-11', costs)).toBe(3159)
  })

  it('suma las obligaciones anuales en su mes', () => {
    // Abril: declaración anual de la persona física, 4 h N3.
    expect(suggestedFee(hector, '2027-04', costs)).toBe(4887)
    expect(suggestedFee(hector, '2027-04', costs.filter((c) => c.level !== 3))).toBeNull()
  })

  it('usa el costo del nivel vigente en el vencimiento de cada obligación', () => {
    const changing = [lc('n1', 1, 180, '2025-01-01'), lc('n2a', 2, 240, '2025-01-01', '2026-12-10'), lc('n2b', 2, 280, '2026-12-11')]
    // Balanza (vence el 3) a 240; ISR e IVA (vencen el 17) a 280: 240 + 560 + 420 + 180 + 1,080 = 2,480 × 1.35
    expect(suggestedFee(hector, '2026-12', changing)).toBe(3348)
  })

  it('sin costo para algún nivel o sin paquete no hay sugerencia', () => {
    expect(suggestedFee(hector, '2026-12', costs.filter((c) => c.level !== 1))).toBeNull()
    expect(suggestedFee(client('baja', { taxpayerTypes: ['PF_AE'], status: 'INACTIVE' }), '2026-12', costs)).toBeNull()
  })
})

describe('iguala de cada mes (RN-12)', () => {
  const h = (until: string, monthlyFee: number, extraHourlyRate = 650): ClientFeeHistory => ({ until, monthlyFee, extraHourlyRate, changedAt: 0, changedBy: 'admin' })

  it('sin historial usa siempre los valores actuales', () => {
    expect(feeForMonth({ monthlyFee: 3900, extraHourlyRate: 650 }, '2026-11')).toEqual({ monthlyFee: 3900, extraHourlyRate: 650 })
    expect(feeForMonth({ monthlyFee: 3900, extraHourlyRate: 650, history: [] }, '2020-01')).toEqual({ monthlyFee: 3900, extraHourlyRate: 650 })
  })

  it('un mes cerrado usa la primera entrada que todavía lo cubre', () => {
    const fee = { monthlyFee: 5000, extraHourlyRate: 800, history: [h('2026-12', 4200, 700), h('2026-10', 3900)] }
    expect(feeForMonth(fee, '2026-09')).toEqual({ monthlyFee: 3900, extraHourlyRate: 650 })
    expect(feeForMonth(fee, '2026-10')).toEqual({ monthlyFee: 3900, extraHourlyRate: 650 })
    expect(feeForMonth(fee, '2026-11')).toEqual({ monthlyFee: 4200, extraHourlyRate: 700 })
    expect(feeForMonth(fee, '2026-12')).toEqual({ monthlyFee: 4200, extraHourlyRate: 700 })
    expect(feeForMonth(fee, '2027-01')).toEqual({ monthlyFee: 5000, extraHourlyRate: 800 })
  })

  it('cambiar la iguala deja la anterior hasta el mes pasado', () => {
    const history = feeHistoryAfterSave({ monthlyFee: 3900, extraHourlyRate: 650 }, { monthlyFee: 0, extraHourlyRate: 650 }, '2026-12', 'admin', 1)
    expect(history).toEqual([{ until: '2026-11', monthlyFee: 3900, extraHourlyRate: 650, changedAt: 1, changedBy: 'admin' }])
    expect(feeForMonth({ monthlyFee: 0, extraHourlyRate: 650, history }, '2026-11').monthlyFee).toBe(3900)
    expect(feeForMonth({ monthlyFee: 0, extraHourlyRate: 650, history }, '2026-12').monthlyFee).toBe(0)
    // En enero el mes pasado es diciembre del año anterior.
    expect(feeHistoryAfterSave({ monthlyFee: 3900, extraHourlyRate: 650 }, { monthlyFee: 3900, extraHourlyRate: 700 }, '2027-01', 'admin', 2)[0].until).toBe('2026-12')
  })

  it('vaciar la iguala y regresarla en el mismo mes no cambia el mes cerrado', () => {
    const first = feeHistoryAfterSave({ monthlyFee: 3900, extraHourlyRate: 650 }, { monthlyFee: 0, extraHourlyRate: 650 }, '2026-12', 'admin', 1)
    const second = feeHistoryAfterSave({ monthlyFee: 0, extraHourlyRate: 650, history: first }, { monthlyFee: 3900, extraHourlyRate: 650 }, '2026-12', 'admin', 2)
    expect(second).toEqual(first)
    expect(feeForMonth({ monthlyFee: 3900, extraHourlyRate: 650, history: second }, '2026-11').monthlyFee).toBe(3900)
  })

  it('si no cambian la iguala ni la tarifa de extras, el historial queda igual', () => {
    const history = [h('2026-10', 3000)]
    expect(feeHistoryAfterSave({ monthlyFee: 3900, extraHourlyRate: 650, history }, { monthlyFee: 3900, extraHourlyRate: 650 }, '2026-12', 'admin', 1)).toBe(history)
    expect(feeHistoryAfterSave(undefined, { monthlyFee: 3900, extraHourlyRate: 650 }, '2026-12', 'admin', 1)).toEqual([])
  })

  it('la primera iguala que se captura no deja historial: vale también para los meses anteriores', () => {
    expect(feeHistoryAfterSave({ monthlyFee: 0, extraHourlyRate: 0 }, { monthlyFee: 3900, extraHourlyRate: 650 }, '2026-12', 'admin', 1)).toEqual([])
    expect(feeForMonth({ monthlyFee: 3900, extraHourlyRate: 650, history: [] }, '2026-11').monthlyFee).toBe(3900)
  })

  it('agrega la entrada nueva después de las anteriores', () => {
    const history = feeHistoryAfterSave({ monthlyFee: 4200, extraHourlyRate: 650, history: [h('2026-10', 3900)] }, { monthlyFee: 5000, extraHourlyRate: 650 }, '2027-02', 'admin', 3)
    expect(history.map((x) => [x.until, x.monthlyFee])).toEqual([
      ['2026-10', 3900],
      ['2027-01', 4200],
    ])
  })
})

describe('exportación del margen (RF-COS-04, RF-COS-06)', () => {
  const row = (extra: Partial<ClientMarginRow> = {}): ClientMarginRow => ({
    clientId: 'c1',
    clientName: 'Cliente c1',
    fee: 3900,
    extras: 0,
    cost: 1200,
    minutes: 90,
    margin: 2700,
    marginPct: 69.2,
    missingCostMinutes: 0,
    missingExtraRate: false,
    ...extra,
  })
  const rfc = (id: string) => (id === 'c1' ? 'AAA010101AAA' : '')

  it('cada fila trae las mismas columnas que el encabezado, con RFC y avisos', () => {
    expect(MARGIN_EXPORT_HEADERS).toEqual(['Cliente', 'RFC', 'Iguala', 'Extras', 'Costo', 'Margen', 'Margen %', 'Horas aprobadas', 'Avisos'])
    const out = marginExportRows([row(), row({ clientId: 'c2', clientName: 'Cliente c2' })], rfc)
    expect(out.every((r) => r.length === MARGIN_EXPORT_HEADERS.length)).toBe(true)
    expect(out[0]).toEqual(['Cliente c1', 'AAA010101AAA', 3900, 0, 1200, 2700, 69.2, 1.5, ''])
    expect(out[1][1]).toBe('')
  })

  it('los faltantes van en la columna de avisos en lugar de ocultarse', () => {
    const r = row({ fee: null, missingCostMinutes: 30, missingExtraRate: true, marginPct: null })
    expect(marginWarnings(r)).toEqual(['Sin iguala', 'Horas sin costo', 'Extras sin tarifa'])
    const [out] = marginExportRows([r], rfc)
    // Sin iguala la celda queda vacía, no en 0.
    expect(out[2]).toBeNull()
    expect(out[6]).toBeNull()
    expect(out[8]).toBe('Sin iguala; Horas sin costo; Extras sin tarifa')
  })

  it('las horas aprobadas se redondean a dos decimales', () => {
    expect(marginExportRows([row({ minutes: 100 })], rfc)[0][7]).toBe(1.67)
    expect(marginWarnings(row())).toEqual([])
  })
})
