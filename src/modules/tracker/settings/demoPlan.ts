// Datos de prueba de la demo: las decisiones sin Firestore (demoData.ts lee y escribe).
import type { AppUser, Client } from '../../../models'
import type { FeeData } from '../data'
import type { IdlePeriod, LevelCost, ProcessKey, TrackerBlock, WeekApproval } from '../types'
import { emptyBlock } from '../engine/consolidate'
import { freezeCost, levelCostAt } from '../engine/costing'
import { fmtDay, fmtMonth, lastDayOfMonth, parseDateKey, weekKeyOf } from '../engine/dates'

// Iguala de prueba del cliente i (RF-COB-01). Uno de cada siete lleva una iguala baja para el margen
// negativo; el que queda sin iguala muestra el aviso de HU-32.
export function demoFee(c: Pick<Client, 'type'>, i: number, today: string, withoutFee: boolean): FeeData {
  return {
    monthlyFee: withoutFee ? 0 : i % 7 === 0 ? 1800 : c.type === 'LEGAL_ENTITY' ? 6500 + ((i * 1300) % 9000) : 2500 + ((i * 700) % 3000),
    feePackage: c.type === 'LEGAL_ENTITY' ? 'Contabilidad, impuestos y nómina' : 'Contabilidad e impuestos',
    extraHourlyRate: 650,
    annualAdjustment: `${Number(today.slice(0, 4)) + 1}-01-01`,
  }
}

// Clientes que quedan sin iguala (HU-32): uno de cada siete (i % 7 === 6) y, con menos de 7 clientes
// activos, también el último activo en el mismo orden, para que el margen siempre muestre uno (#20).
export function clientsWithoutFee(clients: Pick<Client, 'id' | 'status'>[]): Set<string> {
  const ids = new Set(clients.filter((_, i) => i % 7 === 6).map((c) => c.id))
  const active = clients.filter((c) => c.status === 'ACTIVE')
  if (active.length && active.length < 7) ids.add(active[active.length - 1].id)
  return ids
}

// Solo los campos vacíos de la iguala (0, '' o ausentes): nunca reemplaza un valor (#19).
export function missingFeeFields(current: Partial<FeeData>, demo: FeeData): Partial<FeeData> {
  const out: Partial<FeeData> = {}
  if (!current.monthlyFee && demo.monthlyFee) out.monthlyFee = demo.monthlyFee
  if (!current.feePackage?.trim()) out.feePackage = demo.feePackage
  if (!current.extraHourlyRate) out.extraHourlyRate = demo.extraHourlyRate
  if (!current.annualAdjustment) out.annualAdjustment = demo.annualAdjustment
  return out
}

// Para la bitácora (RF-ADM-06): el valor que tenía cada campo antes de llenarlo.
export function previousValues(current: object, filled: object): Record<string, unknown> {
  return Object.fromEntries(Object.keys(filled).map((k) => [k, (current as Record<string, unknown>)[k] ?? null]))
}

// ===== Mes simulado con horas ya aprobadas (anexo A.4, frente 1): da contenido al tablero de margen =====

// Días hábiles (lunes a viernes) del mes.
export function workdays(month: string): string[] {
  return Array.from({ length: lastDayOfMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`).filter((d) => {
    const dow = parseDateKey(d).getDay()
    return dow !== 0 && dow !== 6
  })
}

// Solo días de semanas ya terminadas (#15, #32): la semana en curso sigue abierta para el colaborador.
export function finishedWorkdays(month: string, today: string): string[] {
  const current = weekKeyOf(today)
  return workdays(month).filter((d) => weekKeyOf(d) < current)
}

const PROCESS_MIX: ProcessKey[] = ['CONTABILIDAD', 'CONTABILIDAD', 'IMPUESTOS', 'NOMINAS', 'FACTURACION', 'COMUNICACION', 'IMPUESTOS', 'NOMINAS']

export interface PlannedBlock {
  id: string
  block: Omit<TrackerBlock, 'id'>
}

// Bloques aprobados del mes para la cartera de cada contador. El costo se congela con freezeCost y el
// nivel del contador, igual que al aprobar (TT-12: frozenCostId apunta a la vigencia usada). Los ids son
// fijos por cliente y mes: los que ya existen no se repiten, y una semana ya aprobada no recibe horas.
export function planSimulatedMonth(input: {
  month: string
  days: string[] // finishedWorkdays
  clients: Client[] // activos, con su iguala
  staff: AppUser[]
  costs: LevelCost[]
  existingIds: ReadonlySet<string>
  closedWeeks: ReadonlySet<string> // `${userId}_${weekKey}` con weekApprovals
  actorId: string
  now: number
}): PlannedBlock[] {
  const { month, days, staff, costs, now } = input
  const out: PlannedBlock[] = []
  if (!days.length || !staff.length) return out
  const cursor = new Map<string, number>() // usuario+día → siguiente hora libre
  input.clients.forEach((client, ci) => {
    const user = staff.find((u) => u.id === (client.accountantId || client.responsibleUserId)) ?? staff[ci % staff.length]
    // Solo para calcular cuántas horas simular; el costo guardado sale de freezeCost.
    const hourly = levelCostAt(costs, user.level ?? 1, days[0]) ?? 300
    const fee = client.monthlyFee || 4000
    // La mayoría deja margen; uno de cada cinco consume más horas de las que paga (margen negativo).
    const factor = ci % 5 === 0 ? 1.4 : 0.45 + (ci % 4) * 0.1
    let remaining = Math.max(120, Math.round((fee / hourly) * 60 * factor))
    let k = 0
    while (remaining > 0) {
      const date = days[(ci * 3 + k * 2) % days.length]
      const minutes = Math.min(remaining, 30 + ((ci * 17 + k * 23) % 75))
      remaining -= minutes
      const id = `simblk_${client.id}_${month}_${k}`
      k += 1
      if (input.existingIds.has(id) || input.closedWeeks.has(`${user.id}_${weekKeyOf(date)}`)) continue
      const slot = `${user.id}_${date}`
      const t = cursor.get(slot) ?? parseDateKey(date).getTime() + 9 * 3600000
      cursor.set(slot, t + (minutes + 10) * 60000)
      out.push({
        id,
        block: {
          ...emptyBlock(user.id, date, now),
          clientId: client.id,
          process: PROCESS_MIX[(ci + k) % PROCESS_MIX.length],
          start: t,
          end: t + minutes * 60000,
          minutes,
          minutesMeasured: minutes,
          status: 'APPROVED',
          detection: (['PATH', 'ALIAS', 'HEADER', 'LEARNED'] as const)[(ci + k) % 4],
          tools: [{ app: 'EXCEL.EXE', title: `Papel de trabajo ${client.aliases?.[0] ?? client.name}.xlsx`, minutes }],
          isRework: (ci + k) % 13 === 0,
          reworkCause: (ci + k) % 13 === 0 ? 'Información del cliente fuera de plazo' : '',
          isExtra: (ci + k) % 17 === 0,
          approvedBy: input.actorId,
          approvedAt: now,
          ...freezeCost({ minutes, date }, user.level, costs),
        },
      })
    }
  })
  return out
}

type WeekBlock = Pick<TrackerBlock, 'id' | 'userId' | 'weekKey' | 'month' | 'status' | 'minutes' | 'frozenCost'>

// Cada persona y semana terminada con bloques simulados del mes (nuevos o de corridas anteriores) recibe
// su weekApprovals si no lo tiene: así se ve aprobada y se puede reabrir (#15, #32). Nunca se toca una
// aprobación que ya existe. Si la persona tiene en esa semana bloques sin aprobar o inactividad
// pendiente, la semana queda abierta: cerrarla le impediría conciliarlos.
export function planWeekApprovals(input: {
  month: string
  today: string
  blocks: WeekBlock[] // todos los de esas semanas, también los nuevos
  idle: Pick<IdlePeriod, 'userId' | 'weekKey' | 'resolution'>[]
  closedWeeks: ReadonlySet<string>
  actor: Pick<AppUser, 'id' | 'name'>
  now: number
}): { create: WeekApproval[]; open: string[] } {
  const key = (x: { userId: string; weekKey: string }) => `${x.userId}_${x.weekKey}`
  const current = weekKeyOf(input.today)
  const targets = new Map<string, { userId: string; weekKey: string }>()
  for (const b of input.blocks) {
    if (b.id.startsWith('simblk_') && b.month === input.month && b.status === 'APPROVED' && b.weekKey < current) targets.set(key(b), { userId: b.userId, weekKey: b.weekKey })
  }
  const busy = new Set([
    ...input.blocks.filter((b) => b.status !== 'APPROVED' && b.status !== 'DISCARDED').map(key),
    ...input.idle.filter((p) => p.resolution === 'PENDING').map(key),
  ])
  const create: WeekApproval[] = []
  const open: string[] = []
  for (const [id, { userId, weekKey }] of [...targets].sort(([a], [b]) => a.localeCompare(b))) {
    if (input.closedWeeks.has(id)) continue
    if (busy.has(id)) {
      open.push(id)
      continue
    }
    const approved = input.blocks.filter((b) => key(b) === id && b.status === 'APPROVED')
    create.push({
      id,
      userId,
      weekKey,
      status: 'APPROVED',
      approvedBy: input.actor.id,
      approvedByName: input.actor.name,
      approvedAt: input.now,
      totalMinutes: approved.reduce((s, b) => s + b.minutes, 0),
      totalCost: Math.round(approved.reduce((s, b) => s + (b.frozenCost ?? 0), 0) * 100) / 100,
    })
  }
  return { create, open }
}

// Resultado de «Simular mes aprobado», en singular o plural.
export function simulationMessage(r: { month: string; days: string[]; blocks: number; weeks: number; open: number }): string {
  const name = fmtMonth(r.month)
  const closed = r.weeks === 1 ? 'se cerró 1 semana' : `se cerraron ${r.weeks} semanas`
  let text: string
  if (r.blocks) {
    text = r.blocks === 1 ? `Se simuló 1 bloque aprobado de ${name}` : `Se simularon ${r.blocks} bloques aprobados de ${name}`
    const partial = r.days.length > 0 && r.days.length < workdays(r.month).length
    if (partial) text += `, hasta el ${fmtDay(r.days[r.days.length - 1])} (solo semanas terminadas)`
    if (r.weeks) text += `${partial ? ',' : ''} y ${closed}`
    text += '.'
  } else {
    text = `${name[0].toUpperCase()}${name.slice(1)} ya estaba simulado`
    if (r.weeks) text += `; ${closed} que ${r.weeks === 1 ? 'faltaba' : 'faltaban'}`
    text += '.'
  }
  if (r.open === 1) text += ' 1 semana quedó abierta porque tiene horas pendientes de conciliar o aprobar; se cierra al aprobarla en Aprobación semanal.'
  if (r.open > 1) text += ` ${r.open} semanas quedaron abiertas porque tienen horas pendientes de conciliar o aprobar; se cierran al aprobarlas en Aprobación semanal.`
  return text
}
