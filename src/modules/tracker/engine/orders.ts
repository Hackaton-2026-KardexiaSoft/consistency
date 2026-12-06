// Planeación: plantillas de obligaciones, generación de órdenes y carga
// (RF-PLA-01 a 08, RN-09 a RN-11, anexo A.2). Las fechas son datos de prueba
// configurables: cambian con la Resolución Miscelánea y por estado.
import type { AppUser, Client } from '../../../models'
import type { BlockStatus, ProcessKey, TaxpayerType, TrackerBlock, WorkOrder } from '../types'
import { lastDayOfMonth, weekDays } from './dates'
import { REAL_STATUSES, UNRECONCILED_STATUSES } from './approval'

export type Periodicity = 'MONTHLY' | 'BIWEEKLY' | 'BIMONTHLY' | 'ANNUAL'

export interface ObligationTemplate {
  key: string
  name: string
  process: ProcessKey
  periodicity: Periodicity
  dueDay: number // día del mes; 31 = último día
  months?: number[] // 1 a 12, para bimestral y anual
  appliesTo: TaxpayerType[]
  standardHours: number
  requiredLevel: number
}

export const OBLIGATION_TEMPLATES: ObligationTemplate[] = [
  { key: 'ISR_PROV', name: 'Pago provisional de ISR', process: 'IMPUESTOS', periodicity: 'MONTHLY', dueDay: 17, appliesTo: ['PM', 'PF_AE', 'RESICO'], standardHours: 2, requiredLevel: 2 },
  { key: 'IVA', name: 'Declaración de IVA', process: 'IMPUESTOS', periodicity: 'MONTHLY', dueDay: 17, appliesTo: ['PM', 'PF_AE', 'RESICO'], standardHours: 1.5, requiredLevel: 2 },
  { key: 'RETENCIONES', name: 'Entero de retenciones', process: 'IMPUESTOS', periodicity: 'MONTHLY', dueDay: 17, appliesTo: ['PATRON'], standardHours: 1, requiredLevel: 2 },
  { key: 'DIOT', name: 'DIOT', process: 'IMPUESTOS', periodicity: 'MONTHLY', dueDay: 28, appliesTo: ['PM', 'PF_AE'], standardHours: 1, requiredLevel: 1 },
  { key: 'CONTA_ELECT', name: 'Contabilidad electrónica (balanza)', process: 'CONTABILIDAD', periodicity: 'MONTHLY', dueDay: 3, appliesTo: ['PM', 'PF_AE'], standardHours: 1, requiredLevel: 2 },
  { key: 'CONTA_MES', name: 'Contabilidad del mes', process: 'CONTABILIDAD', periodicity: 'MONTHLY', dueDay: 12, appliesTo: ['PM', 'PF_AE', 'RESICO'], standardHours: 6, requiredLevel: 1 },
  { key: 'NOMINA', name: 'Nómina y timbrado', process: 'NOMINAS', periodicity: 'BIWEEKLY', dueDay: 15, appliesTo: ['PATRON'], standardHours: 3, requiredLevel: 1 },
  { key: 'IMSS', name: 'Cuotas IMSS', process: 'NOMINAS', periodicity: 'MONTHLY', dueDay: 17, appliesTo: ['PATRON'], standardHours: 1.5, requiredLevel: 2 },
  { key: 'RCV', name: 'RCV e Infonavit', process: 'NOMINAS', periodicity: 'BIMONTHLY', dueDay: 17, months: [1, 3, 5, 7, 9, 11], appliesTo: ['PATRON'], standardHours: 1.5, requiredLevel: 2 },
  { key: 'ISN', name: 'Impuesto sobre nómina estatal', process: 'NOMINAS', periodicity: 'MONTHLY', dueDay: 17, appliesTo: ['PATRON'], standardHours: 0.5, requiredLevel: 1 },
  { key: 'PRIMA_RT', name: 'Prima de riesgo de trabajo', process: 'NOMINAS', periodicity: 'ANNUAL', dueDay: 28, months: [2], appliesTo: ['PATRON'], standardHours: 2, requiredLevel: 3 },
  { key: 'CONST_SUELDOS', name: 'Constancias e informativa de sueldos', process: 'NOMINAS', periodicity: 'ANNUAL', dueDay: 15, months: [2], appliesTo: ['PATRON'], standardHours: 4, requiredLevel: 3 },
  { key: 'ANUAL_PM', name: 'Declaración anual (PM)', process: 'IMPUESTOS', periodicity: 'ANNUAL', dueDay: 31, months: [3], appliesTo: ['PM'], standardHours: 10, requiredLevel: 4 },
  { key: 'ANUAL_PF', name: 'Declaración anual (PF)', process: 'IMPUESTOS', periodicity: 'ANNUAL', dueDay: 30, months: [4], appliesTo: ['PF_AE', 'RESICO'], standardHours: 4, requiredLevel: 3 },
  { key: 'PTU', name: 'PTU', process: 'NOMINAS', periodicity: 'ANNUAL', dueDay: 30, months: [5], appliesTo: ['PATRON'], standardHours: 4, requiredLevel: 3 },
  { key: 'AGUINALDO', name: 'Aguinaldo', process: 'NOMINAS', periodicity: 'ANNUAL', dueDay: 20, months: [12], appliesTo: ['PATRON'], standardHours: 3, requiredLevel: 2 },
]

const MONTH_SHORT = ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sep.', 'oct.', 'nov.', 'dic.']

function due(month: string, day: number): string {
  const d = Math.min(day, lastDayOfMonth(month))
  return `${month}-${String(d).padStart(2, '0')}`
}

// Tipos de contribuyente del cliente; si no se capturaron, se deducen del tipo de persona.
export function taxpayerTypesOf(client: Client): TaxpayerType[] {
  if (client.taxpayerTypes?.length) return client.taxpayerTypes
  const base: TaxpayerType[] = [client.type === 'LEGAL_ENTITY' ? 'PM' : 'PF_AE']
  if ((client.employees ?? 0) > 0) base.push('PATRON')
  return base
}

// RF-PLA-07: el contador de cartera es el responsable por defecto de las órdenes del cliente.
// Si no se capturó, se usa el responsable general solo cuando es un contador.
export function portfolioOwnerId(client: Client, users?: AppUser[]): string {
  // Un contador dado de baja no recibe órdenes nuevas: quedan sin asignar para el coordinador.
  if (client.accountantId) return !users || users.find((u) => u.id === client.accountantId)?.active ? client.accountantId : ''
  const r = client.responsibleUserId ?? ''
  if (!users) return r
  const u = users.find((x) => x.id === r)
  return u && u.active && u.role === 'OPERATOR' ? r : ''
}

// CU-09 / HU-30: órdenes del mes para cada cliente activo. Id determinista: no se duplica (RN-09).
// Con la lista de usuarios se respeta RN-11: si el contador no tiene el nivel, la orden queda sin asignar.
export function generateOrders(clients: Client[], month: string, users?: AppUser[], now = Date.now()): WorkOrder[] {
  const m = Number(month.slice(5, 7))
  const out: WorkOrder[] = []
  for (const client of clients.filter((c) => c.status === 'ACTIVE')) {
    const types = taxpayerTypesOf(client)
    for (const t of OBLIGATION_TEMPLATES) {
      if (!t.appliesTo.some((a) => types.includes(a))) continue
      if (t.months && !t.months.includes(m)) continue
      const periods: { period: string; dueDate: string; label: string }[] =
        t.periodicity === 'BIWEEKLY'
          ? [
              { period: `${month}-Q1`, dueDate: due(month, 15), label: `1ª quincena ${MONTH_SHORT[m - 1]}` },
              { period: `${month}-Q2`, dueDate: due(month, 31), label: `2ª quincena ${MONTH_SHORT[m - 1]}` },
            ]
          : [{ period: month, dueDate: due(month, t.dueDay), label: `${MONTH_SHORT[m - 1]} ${month.slice(0, 4)}` }]
      const owner = portfolioOwnerId(client, users)
      const fits = !users || canAssign(users.find((u) => u.id === owner), t)
      for (const p of periods) {
        const assignedUserId = owner && fits ? owner : ''
        out.push({
          id: `${client.id}_${t.key}_${p.period}`,
          clientId: client.id,
          templateKey: t.key,
          name: `${t.name} ${p.label}`,
          process: t.process,
          period: p.period,
          dueDate: p.dueDate,
          assignedUserId,
          requiredLevel: t.requiredLevel,
          standardHours: t.standardHours,
          status: assignedUserId ? 'ASSIGNED' : 'GENERATED',
          isExtra: false,
          createdAt: now,
          updatedAt: now,
        })
      }
    }
  }
  return out
}

// RN-11: solo se asigna a un colaborador con nivel igual o mayor al requerido.
export function canAssign(user: Pick<AppUser, 'level'> | undefined, order: Pick<WorkOrder, 'requiredLevel'>): boolean {
  return !!user && (user.level ?? 1) >= order.requiredLevel
}

export interface WorkloadRow {
  userId: string
  plannedHours: number
  availableHours: number
  realHours: number // confirmadas o aprobadas
  pendingHours: number // sugeridas, sin clasificar o pendientes: aún sin confirmar
  orders: number
  overloaded: boolean
}

const toHours = (minutes: number) => Math.round((minutes / 60) * 10) / 10

// HU-31: horas planeadas (órdenes asignadas que vencen en la semana, también las concluidas) contra
// disponibles y avance real. Planeado y real se cuentan igual que en Aprobación (#33).
export function weeklyWorkload(users: AppUser[], orders: WorkOrder[], blocks: TrackerBlock[], weekKey: string): WorkloadRow[] {
  const days = new Set(weekDays(weekKey))
  return users.map((u) => {
    const mine = orders.filter((o) => o.assignedUserId === u.id && days.has(o.dueDate))
    const plannedHours = Math.round(mine.reduce((s, o) => s + o.standardHours, 0) * 10) / 10
    const availableHours = u.weeklyHours ?? 40
    const week = blocks.filter((b) => b.userId === u.id && b.weekKey === weekKey)
    const minutesIn = (statuses: readonly BlockStatus[]) => week.filter((b) => statuses.includes(b.status)).reduce((s, b) => s + b.minutes, 0)
    return {
      userId: u.id,
      plannedHours,
      availableHours,
      realHours: toHours(minutesIn(REAL_STATUSES)),
      pendingHours: toHours(minutesIn(UNRECONCILED_STATUSES)),
      orders: mine.length,
      overloaded: plannedHours > availableHours,
    }
  })
}

// RF-PLA-04: semáforo de vencimiento.
export function orderSemaphore(dueDate: string, today: string, redDays = 2, yellowDays = 5): 'red' | 'yellow' | 'green' {
  const ms = new Date(`${dueDate}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()
  const days = Math.round(ms / 86400000)
  if (days <= redDays) return 'red'
  if (days <= yellowDays) return 'yellow'
  return 'green'
}
