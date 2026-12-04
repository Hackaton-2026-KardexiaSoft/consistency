// Costeo y margen (RF-COS-01 a 04, RF-COB-01 a 03, RN-05, RN-06, RN-12).
import type { Client, ClientRate } from '../../../models'
import type { ClientFee, ClientFeeHistory, LevelCost, ProcessKey, TrackerBlock, WorkOrder } from '../types'
import { addDays, shiftMonth } from './dates'
import { generateOrders } from './orders'

const OPEN_END = '9999-12-31'

// Vigencia del costo del nivel en la fecha (la usa freezeCost para guardar de dónde salió el costo).
export function levelCostDocAt(costs: LevelCost[], level: number | undefined | null, dateKey: string): LevelCost | undefined {
  if (!level) return undefined
  return costs.find((c) => c.level === level && c.validFrom <= dateKey && dateKey <= (c.validTo || OPEN_END))
}

// Costo por hora del nivel vigente en la fecha.
export function levelCostAt(costs: LevelCost[], level: number | undefined, dateKey: string): number | undefined {
  return levelCostDocAt(costs, level, dateKey)?.hourlyCost
}

export interface LevelCostInput {
  level: number
  hourlyCost: number
  validFrom: string
  validTo: string // '' = sin fin
}

function levelCostShapeError(candidate: LevelCostInput): string | null {
  if (!(candidate.level >= 1 && candidate.level <= 6)) return 'El nivel debe estar entre 1 y 6.'
  if (!(candidate.hourlyCost > 0)) return 'El costo por hora debe ser mayor a 0.'
  if (!candidate.validFrom) return 'Indica desde cuándo aplica.'
  if (candidate.validTo && candidate.validTo < candidate.validFrom) return 'La fecha final no puede ser anterior a la inicial.'
  return null
}

// Vigencias del mismo nivel que se traslapan con la candidata, de la más antigua a la más reciente.
function levelCostClashes(existing: LevelCost[], candidate: LevelCostInput): LevelCost[] {
  const end = candidate.validTo || OPEN_END
  return existing
    .filter((c) => c.level === candidate.level && candidate.validFrom <= (c.validTo || OPEN_END) && c.validFrom <= end)
    .sort((a, b) => a.validFrom.localeCompare(b.validFrom))
}

const clashMessage = (c: LevelCost) => `Se traslapa con la vigencia ${c.validFrom} → ${c.validTo || 'sin fin'} del nivel ${c.level}.`

// RF-ADM-03: vigencias del mismo nivel que no se traslapan.
export function validateLevelCost(existing: LevelCost[], candidate: LevelCostInput): string | null {
  const shape = levelCostShapeError(candidate)
  if (shape) return shape
  const [clash] = levelCostClashes(existing, candidate)
  return clash ? clashMessage(clash) : null
}

export interface LevelCostPlan {
  error: string | null
  // Vigencia abierta del mismo nivel que se cierra el día anterior a la nueva, en el mismo lote.
  close: { cost: LevelCost; validTo: string } | null
  confirm: string // pregunta antes de cerrarla; '' si no hay que cerrar nada
}

// RF-ADM-03 al agregar una vigencia: para programar un costo futuro, una vigencia nueva sin fecha final
// cierra la vigencia abierta del mismo nivel que empezó antes, si es su único traslape.
// Cualquier otro traslape, incluida una vigencia nueva con fecha final, se rechaza.
export function planLevelCost(existing: LevelCost[], candidate: LevelCostInput): LevelCostPlan {
  const shape = levelCostShapeError(candidate)
  if (shape) return { error: shape, close: null, confirm: '' }
  const clashes = levelCostClashes(existing, candidate)
  if (!clashes.length) return { error: null, close: null, confirm: '' }
  const [open] = clashes
  const closable = clashes.length === 1 && !open.validTo && open.validFrom < candidate.validFrom
  if (closable && !candidate.validTo) {
    const validTo = addDays(candidate.validFrom, -1)
    return {
      error: null,
      close: { cost: open, validTo },
      confirm: `La vigencia actual del nivel ${open.level} (desde ${open.validFrom}) se cerrará el ${validTo}. ¿Continuar?`,
    }
  }
  const hint = closable ? ' Para cerrarla el día anterior, deja vacía la fecha final.' : ''
  return { error: clashMessage(open) + hint, close: null, confirm: '' }
}

// RN-06: costo congelado al aprobar. frozenCostId dice qué vigencia de levelCosts se usó:
// las reglas comprueban que nivel, costo por hora y fechas coincidan con ese documento (TT-12).
export function freezeCost(
  block: Pick<TrackerBlock, 'minutes' | 'date'>,
  level: number | undefined | null,
  costs: LevelCost[]
): { frozenLevel: number | null; frozenHourlyCost: number | null; frozenCost: number | null; frozenCostId: string | null } {
  const cost = levelCostDocAt(costs, level, block.date)
  if (!cost) return { frozenLevel: level ?? null, frozenHourlyCost: null, frozenCost: null, frozenCostId: null }
  return {
    frozenLevel: level ?? null,
    frozenHourlyCost: cost.hourlyCost,
    frozenCost: Math.round((block.minutes / 60) * cost.hourlyCost * 100) / 100,
    frozenCostId: cost.id,
  }
}

export interface ClientMarginRow {
  clientId: string
  clientName: string
  fee: number | null // iguala; null = sin iguala
  extras: number
  cost: number
  minutes: number
  margin: number
  marginPct: number | null
  missingCostMinutes: number
  missingExtraRate: boolean
}

type FeeValues = Pick<ClientFee, 'monthlyFee' | 'extraHourlyRate'>

// Iguala y tarifa de extras que rigieron en un mes (YYYY-MM): la primera entrada del historial, ordenado por
// until, con until >= mes; si no hay, los valores actuales. Sin historial son siempre los actuales.
export function feeForMonth(fee: FeeValues & Pick<ClientFee, 'history'>, month: string): FeeValues {
  const past = [...(fee.history ?? [])].sort((a, b) => a.until.localeCompare(b.until)).find((h) => h.until >= month)
  return past ? { monthlyFee: past.monthlyFee, extraHourlyRate: past.extraHourlyRate } : { monthlyFee: fee.monthlyFee, extraHourlyRate: fee.extraHourlyRate }
}

// Historial al guardar la iguala: si cambian la iguala o la tarifa de extras, los valores anteriores rigen hasta el
// mes anterior al del cambio, así los meses cerrados no se recalculan con la iguala nueva (RN-12).
// Si ya hay una entrada para ese mes (otro cambio en el mismo mes) se conserva: guarda lo que de verdad rigió.
export function feeHistoryAfterSave(
  prev: (FeeValues & Pick<ClientFee, 'history'>) | undefined,
  next: FeeValues,
  changeMonth: string,
  changedBy: string,
  changedAt: number
): ClientFeeHistory[] {
  const history = prev?.history ?? []
  if (!prev) return history
  const before = { monthlyFee: prev.monthlyFee ?? 0, extraHourlyRate: prev.extraHourlyRate ?? 0 }
  if (before.monthlyFee === (next.monthlyFee ?? 0) && before.extraHourlyRate === (next.extraHourlyRate ?? 0)) return history
  // La primera iguala que se captura (antes no había iguala ni tarifa ni historial) vale también para los meses
  // anteriores: es un dato que faltaba, no un cambio de precio. Así el mes simulado no queda «sin iguala».
  if (!before.monthlyFee && !before.extraHourlyRate && !history.length) return history
  const until = shiftMonth(changeMonth, -1)
  if (history.some((h) => h.until === until)) return history
  return [...history, { until, ...before, changedAt, changedBy }].sort((a, b) => a.until.localeCompare(b.until))
}

function extraRate(client: Client | undefined, rates: ClientRate[], dateKey: string): number | undefined {
  if (client?.extraHourlyRate) return client.extraHourlyRate
  return rates.find((r) => r.clientId === client?.id && r.validFrom <= dateKey && dateKey <= (r.validTo || OPEN_END))?.hourlyRate
}

// RN-12: margen = iguala + extras cobrados − costo de bloques aprobados del mes.
export function clientMargins(blocks: TrackerBlock[], clients: Client[], rates: ClientRate[] = []): ClientMarginRow[] {
  const approved = blocks.filter((b) => b.status === 'APPROVED' && b.clientId)
  const byClient = new Map<string, TrackerBlock[]>()
  for (const b of approved) byClient.set(b.clientId, [...(byClient.get(b.clientId) ?? []), b])

  const ids = new Set<string>([...byClient.keys(), ...clients.filter((c) => c.status === 'ACTIVE' && c.monthlyFee).map((c) => c.id)])
  const rows: ClientMarginRow[] = []
  for (const id of ids) {
    const client = clients.find((c) => c.id === id)
    const list = byClient.get(id) ?? []
    const cost = list.reduce((s, b) => s + (b.frozenCost ?? 0), 0)
    const missingCostMinutes = list.filter((b) => b.frozenCost == null).reduce((s, b) => s + b.minutes, 0)
    let extras = 0
    let missingExtraRate = false
    for (const b of list.filter((x) => x.isExtra)) {
      const rate = extraRate(client, rates, b.date)
      if (rate === undefined) missingExtraRate = true
      else extras += (b.minutes / 60) * rate
    }
    const fee = client?.monthlyFee ? client.monthlyFee : null
    const income = (fee ?? 0) + extras
    const margin = income - cost
    rows.push({
      clientId: id,
      clientName: client?.name ?? '(cliente eliminado)',
      fee,
      extras: Math.round(extras * 100) / 100,
      cost: Math.round(cost * 100) / 100,
      minutes: list.reduce((s, b) => s + b.minutes, 0),
      margin: Math.round(margin * 100) / 100,
      marginPct: income > 0 ? Math.round((margin / income) * 1000) / 10 : null,
      missingCostMinutes,
      missingExtraRate,
    })
  }
  return rows.sort((a, b) => a.margin - b.margin)
}

// RF-COS-04: faltantes de cada cliente, para no ocultarlos en pantalla ni en los reportes.
export function marginWarnings(r: ClientMarginRow): string[] {
  return [r.fee === null ? 'Sin iguala' : '', r.missingCostMinutes ? 'Horas sin costo' : '', r.missingExtraRate ? 'Extras sin tarifa' : ''].filter(Boolean)
}

// RF-COS-06: las mismas columnas para CSV y Excel.
export const MARGIN_EXPORT_HEADERS = ['Cliente', 'RFC', 'Iguala', 'Extras', 'Costo', 'Margen', 'Margen %', 'Horas aprobadas', 'Avisos']

export function marginExportRows(rows: ClientMarginRow[], rfcOf: (clientId: string) => string): (string | number | null)[][] {
  return rows.map((r) => [r.clientName, rfcOf(r.clientId), r.fee, r.extras, r.cost, r.margin, r.marginPct, Math.round((r.minutes / 60) * 100) / 100, marginWarnings(r).join('; ')])
}

export function processBreakdown(blocks: TrackerBlock[]): { process: ProcessKey; minutes: number; cost: number }[] {
  const acc = new Map<ProcessKey, { minutes: number; cost: number }>()
  for (const b of blocks.filter((x) => x.status === 'APPROVED')) {
    const cur = acc.get(b.process) ?? { minutes: 0, cost: 0 }
    cur.minutes += b.minutes
    cur.cost += b.frozenCost ?? 0
    acc.set(b.process, cur)
  }
  return [...acc.entries()].map(([process, v]) => ({ process, ...v })).sort((a, b) => b.minutes - a.minutes)
}

// RF-COS-03: planeado contra real por orden (horas confirmadas o aprobadas).
export function orderProgress(orders: WorkOrder[], blocks: TrackerBlock[]): { order: WorkOrder; realHours: number; deviationPct: number | null }[] {
  const real = new Map<string, number>()
  for (const b of blocks) {
    if (!b.orderId || (b.status !== 'APPROVED' && b.status !== 'CONFIRMED')) continue
    real.set(b.orderId, (real.get(b.orderId) ?? 0) + b.minutes / 60)
  }
  return orders.map((order) => {
    const realHours = Math.round((real.get(order.id) ?? 0) * 10) / 10
    const deviationPct = order.standardHours > 0 ? Math.round(((realHours - order.standardHours) / order.standardHours) * 100) : null
    return { order, realHours, deviationPct }
  })
}

// RF-COB-03: iguala sugerida = costo estándar mensual del paquete × (1 + margen objetivo).
// El paquete son las obligaciones que las plantillas generan para el cliente en el mes (generateOrders), no las
// órdenes guardadas: no cuenta órdenes ad hoc ni extras, que se cobran aparte, y sirve para cualquier mes aunque
// sus órdenes no se hayan generado. Cada obligación se costea con el costo de su nivel vigente en su vencimiento;
// si falta alguno, no hay sugerencia.
export function suggestedFee(client: Client, month: string, costs: LevelCost[], targetMargin = 0.35): number | null {
  let total = 0
  for (const o of generateOrders([client], month)) {
    const hourly = levelCostAt(costs, Math.max(1, o.requiredLevel), o.dueDate)
    if (hourly === undefined) return null
    total += o.standardHours * hourly
  }
  return total > 0 ? Math.round(total * (1 + targetMargin)) : null
}
