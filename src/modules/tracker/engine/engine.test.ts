import { describe, expect, it } from 'vitest'
import type { Client } from '../../../models'
import type { ClassificationRule, IdlePeriod, LevelCost, TrackerBlock, TrackerEvent, WorkOrder } from '../types'
import { classifyClient, classifyEvents, classifyProcess, isExcluded, isGenericPattern, plannedOrderFor, suggestPattern } from './classify'
import type { IdleChoice } from './consolidate'
import {
  consolidate,
  dayBlockers,
  emptyBlock,
  heldIdleMinutes,
  idleBlocksLog,
  idlePeriodsFrom,
  keptIdleMinutes,
  mergeBlocks,
  mergeWithExisting,
  planIdlePeriods,
  planIdleResolution,
  planSplit,
  processMessage,
  splitMinutes,
  validateAdjust,
} from './consolidate'
import { clientMargins, freezeCost, levelCostAt, validateLevelCost } from './costing'
import { canAssign, generateOrders, orderSemaphore, weeklyWorkload } from './orders'
import { fmtHM, weekKeyOf } from './dates'
import { isExpiredEvent, retentionCutoff, retentionDue } from './retention'
import { isSafeEvidence } from './evidence'

const client = (id: string, extra: Partial<Client> = {}): Client => ({
  id,
  name: `Cliente ${id}`,
  type: 'LEGAL_ENTITY',
  status: 'ACTIVE',
  email: '',
  phone: '',
  createdAt: 0,
  ...extra,
})

const T0 = new Date(2026, 11, 3, 9, 0).getTime()
let n = 0
const ev = (extra: Partial<TrackerEvent>): TrackerEvent => {
  n += 1
  const start = extra.start ?? T0 + n * 60000
  const durationSec = extra.durationSec ?? 600
  return {
    id: `e${n}`,
    userId: 'u1',
    deviceId: 'pc1',
    deviceName: 'PC-1',
    app: 'EXCEL.EXE',
    title: '',
    url: '',
    start,
    end: start + durationSec * 1000,
    durationSec,
    kind: 'WINDOW',
    date: '2026-12-03',
    source: 'SIMULATOR',
    createdAt: 0,
    ...extra,
  }
}

const clients = [
  client('A', { name: 'Abarrotes La Esperanza SA de CV', rfc: 'ALE010101AB1', aliases: ['esperanza'], paths: ['C:/Clientes/Esperanza'] }),
  client('B', { name: 'Constructora Beta', rfc: 'CBE020202CD2', aliases: ['beta', 'cbeta'] }),
  client('C', { name: 'Grupo Gamma', aliases: ['beta'] }),
]

describe('clasificación', () => {
  it('prioriza la ruta sobre alias y reglas (RN-14)', () => {
    const rule: ClassificationRule = { id: 'r', kind: 'KEYWORD', pattern: 'nomina', clientId: 'B', process: '', learned: true, active: true, createdBy: '', createdByName: '', createdAt: 0 }
    const r = classifyClient(ev({ title: 'nomina.xlsx', path: 'C:\\Clientes\\Esperanza\\nomina.xlsx' }), clients, [rule])
    expect(r).toEqual({ clientId: 'A', detection: 'PATH' })
  })

  it('reconoce RFC en el título (nivel 2, RN-23)', () => {
    expect(classifyClient(ev({ title: 'Portal SAT - CBE020202CD2' }), clients).detection).toBe('HEADER')
  })

  it('no adivina si el alias apunta a dos clientes (RN-15)', () => {
    const r = classifyClient(ev({ title: 'Reporte beta.xlsx' }), clients)
    expect(r.clientId).toBe('')
    expect(r.ambiguous?.sort()).toEqual(['B', 'C'])
  })

  it('asigna proceso por palabras clave sin falsos positivos', () => {
    expect(classifyProcess(ev({ title: 'Nomina 2a quincena.xlsx' }))).toBe('NOMINAS')
    expect(classifyProcess(ev({ app: 'chrome.exe', url: 'https://portal.sat.gob.mx/declaraciones' }))).toBe('IMPUESTOS')
    expect(classifyProcess(ev({ app: 'notepad.exe', title: 'manual de usuario' }))).toBe('OTROS')
    expect(classifyProcess(ev({ app: 'WhatsApp.exe', title: 'WhatsApp' }))).toBe('COMUNICACION')
    expect(classifyProcess(ev({ kind: 'SERVER', app: 'mstsc.exe' }))).toBe('TRABAJO_SERVIDOR')
  })

  it('hereda el cliente a una comunicación corta entre trabajo del mismo cliente (RF-CLA-03)', () => {
    const events = [
      ev({ start: T0, durationSec: 1200, title: 'Esperanza balanza.xlsx' }),
      ev({ start: T0 + 1200000, durationSec: 180, app: 'WhatsApp.exe', title: 'WhatsApp' }),
      ev({ start: T0 + 1380000, durationSec: 900, title: 'Esperanza polizas.xlsx' }),
    ]
    const out = classifyEvents(events, { userId: 'u1', clients, rules: [], orders: [], inheritWindowMin: 5 })
    expect(out[1].clientId).toBe('A')
    expect(out[1].detection).toBe('INHERIT')
  })

  it('propone la orden planeada para Trabajo en servidor (HU-26)', () => {
    const order = { id: 'o1', clientId: 'B', process: 'NOMINAS', dueDate: '2026-12-15', status: 'ASSIGNED', period: '2026-12-Q1' } as WorkOrder
    const out = classifyEvents([ev({ kind: 'SERVER', app: 'mstsc.exe', title: 'Escritorio remoto' })], { userId: 'u1', clients, rules: [], orders: [order], inheritWindowMin: 5 })
    expect(out[0]).toMatchObject({ clientId: 'B', orderId: 'o1', detection: 'ORDER' })
  })

  it('el trabajo en servidor toma la orden planeada del propio contador (RF-CLA-04)', () => {
    const order = (id: string, extra: Partial<WorkOrder>) =>
      ({ id, clientId: id.split('_')[0], process: 'CONTABILIDAD', period: '2026-12', dueDate: '2026-12-03', status: 'ASSIGNED', assignedUserId: '', ...extra }) as WorkOrder
    const sinAsignar = order('cli1_CONTA_ELECT_2026-12', { status: 'GENERATED' })
    const propia = order('cli4_CONTA_ELECT_2026-12', { assignedUserId: 'u1' })
    const deOtro = order('cli0_CONTA_ELECT_2026-12', { assignedUserId: 'u2' })
    // La propia gana aunque la sin asignar de otro cliente vence igual y va antes por id.
    expect(plannedOrderFor('2026-12-03', [sinAsignar, propia, deOtro], 'u1')?.id).toBe(propia.id)
    // Sin órdenes propias se usa la sin asignar; la de otra persona nunca.
    expect(plannedOrderFor('2026-12-03', [sinAsignar, deOtro], 'u1')?.id).toBe(sinAsignar.id)
    expect(plannedOrderFor('2026-12-03', [deOtro], 'u1')).toBeUndefined()
    // Empate por vencimiento y luego por id; las concluidas no cuentan.
    const otraPropia = order('cli3_NOMINA_2026-12-Q1', { assignedUserId: 'u1', period: '2026-12-Q1', dueDate: '2026-12-15' })
    const concluida = order('cli0_CONTA_MES_2026-12', { assignedUserId: 'u1', status: 'DONE' })
    expect(plannedOrderFor('2026-12-03', [otraPropia, concluida, propia, order('cli9_IVA_2026-12', { assignedUserId: 'u1' })], 'u1')?.id).toBe(propia.id)
    const srv = ev({ kind: 'SERVER', app: 'mstsc.exe', title: 'SRV-CONTA - Conexión a Escritorio remoto' })
    const out = classifyEvents([srv], { userId: 'u1', clients, rules: [], orders: [sinAsignar, propia], inheritWindowMin: 5 })
    expect(out[0]).toMatchObject({ clientId: 'cli4', orderId: propia.id, detection: 'ORDER' })
  })

  it('un día de octubre no toma órdenes de diciembre (RF-CLA-04)', () => {
    const dic = { id: 'cli4_CONTA_ELECT_2026-12', clientId: 'cli4', period: '2026-12', dueDate: '2026-12-03', status: 'ASSIGNED', assignedUserId: 'u1' } as WorkOrder
    expect(plannedOrderFor('2026-10-29', [dic], 'u1')).toBeUndefined()
    const oct = { ...dic, id: 'cli4_CONTA_MES_2026-10', period: '2026-10', dueDate: '2026-10-30' }
    expect(plannedOrderFor('2026-10-29', [dic, oct], 'u1')?.id).toBe(oct.id)
    // Vencida en el mismo mes: ya no se propone.
    expect(plannedOrderFor('2026-10-31', [dic, oct], 'u1')).toBeUndefined()
  })

  it('reconoce textos demasiado generales para una regla de todo el despacho (RF-CLA-07)', () => {
    for (const t of ['Bandeja de entrada', 'WhatsApp', '(3) WhatsApp', 'YouTube', 'Nueva pestaña', 'New Tab', 'Google', 'Inicio', 'Escritorio', 'Explorador de archivos', 'Documento1', 'Libro1.xlsx', 'Presentación2'])
      expect(isGenericPattern(t), t).toBe(true)
    expect(isGenericPattern('Bandeja de entrada - Outlook', 'OUTLOOK.EXE')).toBe(true)
    expect(isGenericPattern('Bandeja de entrada - ana.cruz@despacho.mx')).toBe(true)
    expect(isGenericPattern('web.whatsapp.com')).toBe(true)
    expect(isGenericPattern('ab12')).toBe(true) // menos de 5 caracteres
    expect(isGenericPattern('contpaqi', 'CONTPAQI.EXE')).toBe(true) // el nombre de la app
    expect(isGenericPattern('contpaqi.exe', 'CONTPAQI.EXE')).toBe(true)
    for (const t of ['Balanza noviembre Esperanza', 'Propuesta de servicios 2027', 'CBE020202CD2', 'Constructora Beta', 'WhatsApp - Constructora Beta', 'C:/Clientes/Beta', 'portal.facturacion.demo'])
      expect(isGenericPattern(t, 'EXCEL.EXE'), t).toBe(false)
  })

  it('no sugiere una regla con un título genérico', () => {
    const tools = (app: string, title: string) => ({ tools: [{ app, title, minutes: 6 }] })
    expect(suggestPattern(tools('OUTLOOK.EXE', 'Bandeja de entrada - Outlook'))).toBe('')
    expect(suggestPattern(tools('WhatsApp.exe', 'WhatsApp'))).toBe('')
    expect(suggestPattern(tools('chrome.exe', 'YouTube - Google Chrome'))).toBe('')
    expect(suggestPattern(tools('EXCEL.EXE', 'Balanza noviembre Esperanza.xlsx - Excel'))).toBe('Balanza noviembre Esperanza')
    expect(suggestPattern({ tools: [] })).toBe('')
  })

  it('descarta apps y dominios excluidos (RN-08)', () => {
    expect(isExcluded({ app: 'chrome.exe', url: 'https://www.mibanco.com/inicio' }, [], ['mibanco.com'])).toBe(true)
    expect(isExcluded({ app: 'Spotify.exe', url: '' }, ['spotify.exe'], [])).toBe(true)
    expect(isExcluded({ app: 'EXCEL.EXE', url: '' }, ['spotify.exe'], ['mibanco.com'])).toBe(false)
  })
})

describe('englobe', () => {
  it('consolida por llave y suma solo tiempo activo (RF-CLA-05)', () => {
    const events = [
      ev({ start: T0, durationSec: 600, title: 'Esperanza balanza.xlsx' }),
      ev({ start: T0 + 3600000, durationSec: 900, title: 'Esperanza polizas.xlsx' }),
      ev({ start: T0 + 7200000, durationSec: 300, title: 'Documento sin cliente' }),
    ]
    const cls = classifyEvents(events, { userId: 'u1', clients, rules: [], orders: [], inheritWindowMin: 5 })
    const blocks = consolidate(cls, 'u1')
    const a = blocks.find((b) => b.clientId === 'A')!
    expect(a.minutes).toBe(25)
    expect(a.status).toBe('SUGGESTED')
    expect(blocks.find((b) => !b.clientId)?.status).toBe('UNCLASSIFIED')
  })

  it('suma a bloques automáticos abiertos con la misma llave', () => {
    const existing = { ...emptyBlock('u1', '2026-12-03'), id: 'b1', clientId: 'A', process: 'CONTABILIDAD', minutes: 10, minutesMeasured: 10, status: 'SUGGESTED', eventIds: ['x'] } as TrackerBlock
    const fresh = [{ ...emptyBlock('u1', '2026-12-03'), clientId: 'A', process: 'CONTABILIDAD' as const, minutes: 5, minutesMeasured: 5, eventIds: ['y'] }]
    const plan = mergeWithExisting(fresh, [existing])
    expect(plan.create).toHaveLength(0)
    expect(plan.update[0].data.minutes).toBe(15)
  })

  it('genera inactividad solo desde el umbral (RF-CAP-07)', () => {
    const idle = idlePeriodsFrom([ev({ kind: 'IDLE', durationSec: 360 }), ev({ kind: 'IDLE', durationSec: 120 })], 'u1', 5)
    expect(idle).toHaveLength(1)
    expect(idle[0].minutes).toBe(6)
  })

  it('une los trozos de inactividad del agente antes de aplicar el umbral', () => {
    const s = T0 + 3 * 3600000
    // Tres trozos contiguos de 5 min (el agente corta cada 300 s) = una sola ausencia de 15 min.
    const chunks = [0, 1, 2].map((i) => ev({ kind: 'IDLE', start: s + i * 300000, durationSec: 300 }))
    const ten = idlePeriodsFrom(chunks, 'u1', 10)
    expect(ten).toHaveLength(1)
    expect(ten[0]).toMatchObject({ start: s, end: s + 900000, minutes: 15 })
    expect(idlePeriodsFrom(chunks, 'u1', 3)).toHaveLength(1)
    // Otro equipo o un hueco de más de 1 s separan las ausencias.
    const otherPc = ev({ kind: 'IDLE', deviceId: 'pc2', start: s + 900000, durationSec: 300 })
    expect(idlePeriodsFrom([...chunks, otherPc], 'u1', 10)).toHaveLength(1)
    const gap = ev({ kind: 'IDLE', start: s + 905000, durationSec: 240 })
    expect(idlePeriodsFrom([...chunks, gap], 'u1', 10)[0].minutes).toBe(15)
  })

  it('alarga un periodo pendiente y no toca uno ya resuelto cuando llegan más trozos', () => {
    const s = T0 + 5 * 3600000
    const first = [0, 1].map((i) => ev({ kind: 'IDLE', start: s + i * 300000, durationSec: 300 }))
    const [p] = idlePeriodsFrom(first, 'u1', 5)
    const more = [...first, ...[2, 3].map((i) => ev({ kind: 'IDLE', start: s + i * 300000, durationSec: 300 }))]
    const pending = planIdlePeriods(more, [{ ...p, resolution: 'PENDING' }], 'u1', 5)
    expect(pending.create).toHaveLength(0)
    expect(pending.extend).toEqual([{ id: p.id, end: s + 1200000, minutes: 20 }])
    const resolved = planIdlePeriods(more, [{ ...p, resolution: 'DISCARD' }], 'u1', 5)
    expect(resolved.extend).toHaveLength(0)
    expect(resolved.create).toHaveLength(1)
    expect(resolved.create[0]).toMatchObject({ start: s + 600000, minutes: 10 })
    expect(planIdlePeriods(first, [{ ...p, resolution: 'PENDING' }], 'u1', 5)).toEqual({ create: [], extend: [] })
  })

  it('procesar cuenta solo los eventos que quedan en un bloque y avisa si no hay nada nuevo (#5, #13)', () => {
    // Lo que nunca forma un bloque: la inactividad, un dominio excluido y un evento suelto de segundos.
    const loose = [
      ev({ kind: 'IDLE', durationSec: 3720 }),
      ev({ app: 'chrome.exe', url: 'https://mibanco-personal.com/', durationSec: 300 }),
      ev({ title: 'Documento sin cliente', durationSec: 20 }),
    ]
    const work = ev({ title: 'Esperanza polizas.xlsx', durationSec: 600 })
    const ctx = { userId: 'u1', clients, rules: [], orders: [], inheritWindowMin: 5, excludedDomains: ['mibanco-personal.com'] }
    const placed = (events: TrackerEvent[]) => consolidate(classifyEvents(events, ctx), 'u1').flatMap((b) => b.eventIds)
    expect(placed(loose)).toEqual([])
    expect(placed([...loose, work])).toEqual([work.id])
    expect(processMessage({ events: 0, created: 0, updated: 0, idle: 0 })).toBe('No hay actividad nueva por procesar.')
    expect(processMessage({ events: 1, created: 0, updated: 1, idle: 0 })).toBe('Procesados 1 eventos: 0 bloque(s) nuevo(s), 1 actualizado(s), 0 inactividad(es).')
    expect(processMessage({ events: 0, created: 0, updated: 0, idle: 1 })).toBe('Actividad procesada: 0 bloque(s) nuevo(s), 0 actualizado(s), 1 inactividad(es).')
  })

  it('valida dividir y fusionar (RF-CON-10)', () => {
    expect(splitMinutes(60, 20)).toEqual({ keep: 40, moved: 20 })
    expect(() => splitMinutes(60, 60)).toThrow()
    const b = { ...emptyBlock('u1', '2026-12-03'), id: 'b' } as TrackerBlock
    expect(() => mergeBlocks([b])).toThrow()
    expect(mergeBlocks([{ ...b, minutes: 10 }, { ...b, minutes: 15 }]).minutes).toBe(25)
  })

  it('impide confirmar con bloques sin cliente o inactividad sin motivo (CU-03)', () => {
    const b = { ...emptyBlock('u1', '2026-12-03'), id: 'b' } as TrackerBlock
    expect(dayBlockers([b], [])).toHaveLength(1)
    expect(dayBlockers([{ ...b, clientId: 'A', status: 'PENDING' }], [])).toHaveLength(0)
  })
})

describe('inactividad en los bloques (RF-CON-04, RF-INA)', () => {
  const at = (h: number, m: number) => new Date(2026, 11, 3, h, m).getTime()
  const blk = (id: string, extra: Partial<TrackerBlock> = {}): TrackerBlock => ({
    ...emptyBlock('u1', '2026-12-03', 0),
    id,
    clientId: 'A',
    process: 'COMUNICACION',
    status: 'SUGGESTED',
    minutes: 10,
    minutesMeasured: 10,
    ...extra,
  })
  // A termina justo antes de la salida de 14:01 a 15:16; B empieza al volver; M es la salida registrada como actividad.
  const A = blk('A', { start: at(9, 7), end: at(14, 1) })
  const B = blk('B', { start: at(15, 16), end: at(15, 58), minutes: 42, minutesMeasured: 42 })
  const M = blk('M', { clientId: 'C', process: 'ATENCION_CLIENTE', start: at(14, 1), end: at(15, 16), minutes: 75, minutesMeasured: 0, origin: 'MANUAL', status: 'PENDING' })
  const idle = (extra: Partial<IdlePeriod> = {}): IdlePeriod => ({
    id: 'u1_salida',
    userId: 'u1',
    date: '2026-12-03',
    weekKey: '2026-11-30',
    start: at(14, 1),
    end: at(15, 16),
    minutes: 75,
    reason: '',
    reasonNote: '',
    evidence: null,
    resolution: 'PENDING',
    clientId: '',
    process: '',
    blockId: '',
    needsReview: false,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  })
  const choice = (resolution: IdleChoice['resolution'], extra: Partial<IdleChoice> = {}): IdleChoice => ({ reason: 'OTRO', reasonNote: '', resolution, clientId: '', process: '', ...extra })

  it('mantener en la actividad anterior suma al último bloque que termina antes', () => {
    const plan = planIdleResolution(idle(), choice('KEEP'), [A, B])
    expect(plan.update).toEqual([{ id: 'A', data: { minutes: 85, origin: 'ADJUSTED', adjustReason: 'Inactividad mantenida en la actividad' } }])
    expect(plan).toMatchObject({ blockId: 'A', remove: null, create: null })
    expect(() => planIdleResolution(idle(), choice('KEEP'), [B])).toThrow(/No hay una actividad anterior/)
  })

  it('registrar como actividad crea un bloque manual con la nota de la salida', () => {
    const plan = planIdleResolution(idle(), choice('ACTIVITY', { reason: 'TRAMITE', reasonNote: 'Trámite SAT', clientId: 'C' }), [A, B])
    expect(plan.update).toEqual([])
    expect(plan.create).toMatchObject({ clientId: 'C', process: 'ATENCION_CLIENTE', minutes: 75, minutesMeasured: 0, origin: 'MANUAL', status: 'PENDING', note: 'Fuera de pantalla: Trámite SAT' })
    expect(plan.blockId).toBe('')
  })

  it('al cambiar el efecto quita la inactividad de donde está; con el mismo efecto no toca bloques', () => {
    const activity = idle({ reason: 'TRAMITE', resolution: 'ACTIVITY', clientId: 'C', blockId: 'M' })
    const plan = planIdleResolution(activity, choice('KEEP'), [A, M, B])
    expect(plan.remove?.id).toBe('M')
    expect(plan.update).toEqual([{ id: 'A', data: { minutes: 85, origin: 'ADJUSTED', adjustReason: 'Inactividad mantenida en la actividad' } }])
    expect(planIdleResolution(idle({ resolution: 'KEEP', blockId: 'A' }), choice('KEEP'), [{ ...A, minutes: 85 }])).toEqual({ update: [], remove: null, create: null, blockId: 'A' })
    expect(planIdleResolution(activity, choice('ACTIVITY', { clientId: 'C' }), [A, M, B]).update).toEqual([])
  })

  it('al quitar lo mantenido avisa si el bloque ya no tiene esos minutos, en lugar de recortar (#9)', () => {
    const kept = idle({ resolution: 'KEEP', blockId: 'A' })
    expect(planIdleResolution(kept, choice('DISCARD', { reason: 'PERSONAL' }), [{ ...A, minutes: 85 }]).update).toEqual([{ id: 'A', data: { minutes: 10 } }])
    // Datos de antes del arreglo: el bloque se dividió y se quedó con 10 de los 85.
    expect(() => planIdleResolution(kept, choice('DISCARD', { reason: 'PERSONAL' }), [A])).toThrow(
      'El bloque 09:07–14:01 ya no tiene los 1:15 de esta inactividad (se ajustó o se dividió). Ajusta su duración para que los incluya y vuelve a intentarlo.'
    )
    // Lo registrado como actividad que ya no tiene sus minutos se borra, como antes.
    const activity = idle({ reason: 'TRAMITE', resolution: 'ACTIVITY', clientId: 'C', blockId: 'M' })
    expect(planIdleResolution(activity, choice('DISCARD', { reason: 'PERSONAL' }), [A, { ...M, minutes: 60 }]).remove?.id).toBe('M')
  })

  it('al quitar lo mantenido el motivo de ajuste deja de mencionarlo (#12)', () => {
    const kept = idle({ resolution: 'KEEP', blockId: 'A' })
    const discard = choice('DISCARD', { reason: 'PERSONAL' })
    const A85 = { ...A, minutes: 85, origin: 'ADJUSTED' as const, adjustReason: 'Inactividad mantenida en la actividad' }
    expect(planIdleResolution(kept, discard, [A85], [kept]).update).toEqual([{ id: 'A', data: { minutes: 10, adjustReason: 'Se quitó la inactividad mantenida' } }])
    // Si el bloque todavía tiene otra inactividad mantenida, o el motivo lo escribió el contador, no cambia.
    const lunch = idle({ id: 'u1_comida', start: at(12, 0), end: at(13, 2), minutes: 62, resolution: 'KEEP', blockId: 'A' })
    expect(planIdleResolution(kept, discard, [{ ...A85, minutes: 147 }], [kept, lunch]).update).toEqual([{ id: 'A', data: { minutes: 72 } }])
    expect(planIdleResolution(kept, discard, [{ ...A85, adjustReason: 'Revisé el impreso' }], [kept]).update).toEqual([{ id: 'A', data: { minutes: 10 } }])
    // Volver a mantenerla recupera el motivo.
    const back = planIdleResolution(idle({ reason: 'PERSONAL', resolution: 'DISCARD' }), choice('KEEP'), [{ ...A, origin: 'ADJUSTED', adjustReason: 'Se quitó la inactividad mantenida' }])
    expect(back.update).toEqual([{ id: 'A', data: { minutes: 85, origin: 'ADJUSTED', adjustReason: 'Inactividad mantenida en la actividad' } }])
  })

  it('un bloque confirmado que cambia regresa a revisión; los aprobados no se tocan (#10)', () => {
    // Registrada como actividad y confirmada; luego se cambia a mantener sobre otro bloque confirmado.
    const activity = idle({ reason: 'SALIDA_CLIENTE', resolution: 'ACTIVITY', clientId: 'C', blockId: 'M' })
    const plan = planIdleResolution(activity, choice('KEEP'), [{ ...A, status: 'CONFIRMED' }, { ...M, status: 'CONFIRMED' }, B])
    expect(plan.remove?.id).toBe('M')
    expect(plan.update).toEqual([{ id: 'A', data: { minutes: 85, origin: 'ADJUSTED', adjustReason: 'Inactividad mantenida en la actividad', status: 'PENDING' } }])
    // Quitar lo mantenido de un bloque confirmado también lo reabre.
    const kept = idle({ resolution: 'KEEP', blockId: 'A' })
    const discard = choice('DISCARD', { reason: 'PERSONAL' })
    expect(planIdleResolution(kept, discard, [{ ...A, minutes: 85, status: 'CONFIRMED' }]).update).toEqual([{ id: 'A', data: { minutes: 10, status: 'PENDING' } }])
    // Un bloque aprobado no se descuenta ni recibe la inactividad.
    expect(planIdleResolution(kept, discard, [{ ...A, minutes: 85, status: 'APPROVED' }]).update).toEqual([])
    expect(() => planIdleResolution(idle(), choice('KEEP'), [{ ...A, status: 'APPROVED' }, B])).toThrow(/No hay una actividad anterior/)
  })

  it('la bitácora registra los bloques que cambia resolver la inactividad (#11)', () => {
    const activity = idle({ reason: 'SALIDA_CLIENTE', resolution: 'ACTIVITY', clientId: 'C', blockId: 'M' })
    const confirmed = [{ ...A, status: 'CONFIRMED' as const }, { ...M, status: 'CONFIRMED' as const }, B]
    expect(idleBlocksLog(planIdleResolution(activity, choice('KEEP'), confirmed), confirmed)).toEqual({
      bloqueBorrado: { id: 'M', minutes: 75, status: 'CONFIRMED' },
      bloquesCambiados: [{ id: 'A', antes: { minutes: 10, status: 'CONFIRMED' }, despues: { minutes: 85, status: 'PENDING' } }],
    })
    const A85 = { ...A, minutes: 85 }
    const toActivity = planIdleResolution(idle({ resolution: 'KEEP', blockId: 'A' }), choice('ACTIVITY', { clientId: 'C' }), [A85])
    expect(idleBlocksLog(toActivity, [A85], 'nuevo')).toEqual({
      bloqueCreado: { id: 'nuevo', minutes: 75 },
      bloquesCambiados: [{ id: 'A', antes: { minutes: 85, status: 'SUGGESTED' }, despues: { minutes: 10, status: 'SUGGESTED' } }],
    })
    expect(idleBlocksLog(planIdleResolution(idle(), choice('DISCARD', { reason: 'COMIDA' }), [A]), [A])).toEqual({})
  })

  it('dividir deja en el bloque la inactividad que contiene y reparte lo medido por tiempo de pantalla (#9)', () => {
    const kept = idle({ resolution: 'KEEP', blockId: 'A' })
    const activity = idle({ id: 'u1_tramite', reason: 'TRAMITE', resolution: 'ACTIVITY', clientId: 'C', blockId: 'M' })
    expect(heldIdleMinutes('A', [kept, activity])).toBe(75)
    expect(keptIdleMinutes('A', [kept, activity])).toBe(75)
    expect(heldIdleMinutes('M', [kept, activity])).toBe(75)
    expect(keptIdleMinutes('M', [kept, activity])).toBe(0)
    expect(heldIdleMinutes('B', [kept, activity])).toBe(0)
    expect(heldIdleMinutes('', [idle()])).toBe(0)
    // A: 10 min de pantalla + 75 mantenidos. Separar 75 se llevaría la inactividad.
    const A85 = { ...A, minutes: 85, origin: 'ADJUSTED' as const }
    expect(() => planSplit(A85, 75, [kept])).toThrow(
      'Puedes separar como máximo 9 min: el bloque incluye 1:15 de la inactividad de 14:01–15:16. Para repartir ese tiempo, cambia la inactividad.'
    )
    expect(() => planSplit(A85, 10, [kept])).toThrow(/como máximo 9 min/)
    expect(planSplit(A85, 9, [kept])).toMatchObject({ keep: 76, moved: 9, keepMeasured: 1, movedMeasured: 9 })
    expect(planSplit(A85, 4, [kept])).toMatchObject({ keep: 81, moved: 4, keepMeasured: 6, movedMeasured: 4 })
    // La salida registrada como actividad no tiene otro tiempo que separar.
    expect(() => planSplit(M, 30, [activity])).toThrow(/^No hay tiempo que separar: el bloque incluye 1:15 de la inactividad de 14:01–15:16/)
    // Sin inactividad se reparte como siempre.
    expect(planSplit({ ...B, minutesMeasured: 40 }, 21, [kept])).toMatchObject({ keep: 21, moved: 21, keepMeasured: 20, movedMeasured: 20 })
  })

  it('dividir reparte las herramientas en proporción entre las dos partes (#7)', () => {
    const tool = (title: string, minutes: number) => ({ app: 'EXCEL.EXE', title, minutes })
    // 1:19 de 0:38 + 0:27 + 0:14; se separan 15 min.
    const b = { ...B, minutes: 79, minutesMeasured: 79, tools: [tool('Balanza', 38), tool('Conciliación', 27), tool('Auxiliares', 14)] }
    const plan = planSplit(b, 15)
    expect(plan.movedTools).toEqual([tool('Balanza', 7.2), tool('Conciliación', 5.1), tool('Auxiliares', 2.7)])
    expect(plan.keepTools).toEqual([tool('Balanza', 30.8), tool('Conciliación', 21.9), tool('Auxiliares', 11.3)])
    // Una herramienta que en la parte nueva queda en 0 no se copia.
    const tiny = planSplit({ ...b, tools: [...b.tools, tool('Portal', 0.2)] }, 15)
    expect(tiny.movedTools.map((t) => t.title)).toEqual(['Balanza', 'Conciliación', 'Auxiliares'])
    expect(tiny.keepTools.map((t) => t.title)).toContain('Portal')
    // Con inactividad mantenida, la proporción es sobre el tiempo de pantalla: 4 de 10 min.
    const kept = idle({ resolution: 'KEEP', blockId: 'A' })
    const A85 = { ...A, minutes: 85, tools: [tool('WhatsApp', 6), tool('Outlook', 4)] }
    expect(planSplit(A85, 4, [kept])).toMatchObject({ movedTools: [tool('WhatsApp', 2.4), tool('Outlook', 1.6)], keepTools: [tool('WhatsApp', 3.6), tool('Outlook', 2.4)] })
  })

  it('ajustar no deja el bloque por debajo de la inactividad mantenida en él (#9)', () => {
    const lunch = idle({ id: 'u1_comida', start: at(12, 0), end: at(13, 2), minutes: 62, resolution: 'KEEP', blockId: 'A' })
    const kept = idle({ resolution: 'KEEP', blockId: 'A' })
    expect(validateAdjust('A', 76, [kept])).toBeNull()
    expect(validateAdjust('A', 75, [kept])).toBe(
      'La duración debe ser mayor a 1:15: el bloque incluye la inactividad de 14:01–15:16, que mantuviste en la actividad. Para quitar ese tiempo, cambia la inactividad.'
    )
    expect(validateAdjust('A', 100, [kept, lunch])).toMatch(/^La duración debe ser mayor a 2:17: el bloque incluye las inactividades de 12:00–13:02 y 14:01–15:16/)
    // Lo registrado como actividad sí se puede ajustar; sin inactividad no hay límite.
    expect(validateAdjust('M', 30, [idle({ resolution: 'ACTIVITY', clientId: 'C', blockId: 'M' })])).toBeNull()
    expect(validateAdjust('B', 1, [kept])).toBeNull()
  })
})

describe('costeo', () => {
  const costs: LevelCost[] = [
    { id: '1', level: 2, hourlyCost: 200, validFrom: '2026-01-01', validTo: '2026-11-30', createdAt: 0, createdBy: '' },
    { id: '2', level: 2, hourlyCost: 250, validFrom: '2026-12-01', validTo: '', createdAt: 0, createdBy: '' },
  ]

  it('usa el costo vigente en la fecha del bloque (RF-COS-01)', () => {
    expect(levelCostAt(costs, 2, '2026-11-15')).toBe(200)
    expect(levelCostAt(costs, 2, '2026-12-03')).toBe(250)
    expect(freezeCost({ minutes: 90, date: '2026-12-03' }, 2, costs).frozenCost).toBe(375)
  })

  it('guarda qué vigencia se usó al congelar (TT-12)', () => {
    expect(freezeCost({ minutes: 60, date: '2026-11-15' }, 2, costs)).toEqual({ frozenLevel: 2, frozenHourlyCost: 200, frozenCost: 200, frozenCostId: '1' })
    expect(freezeCost({ minutes: 60, date: '2026-12-03' }, 2, costs).frozenCostId).toBe('2')
    expect(freezeCost({ minutes: 60, date: '2026-12-03' }, 3, costs)).toEqual({ frozenLevel: 3, frozenHourlyCost: null, frozenCost: null, frozenCostId: null })
    expect(freezeCost({ minutes: 60, date: '2026-12-03' }, undefined, costs).frozenLevel).toBeNull()
  })

  it('rechaza vigencias traslapadas (RF-ADM-03)', () => {
    expect(validateLevelCost(costs, { level: 2, hourlyCost: 300, validFrom: '2026-12-15', validTo: '' })).toMatch(/traslapa/)
    expect(validateLevelCost(costs, { level: 3, hourlyCost: 300, validFrom: '2026-12-15', validTo: '' })).toBeNull()
  })

  it('calcula margen solo con bloques aprobados y señala clientes sin iguala (HU-32)', () => {
    const base = { ...emptyBlock('u1', '2026-12-03'), process: 'CONTABILIDAD' as const }
    const blocks = [
      { ...base, id: '1', clientId: 'A', status: 'APPROVED', minutes: 120, frozenCost: 500 },
      { ...base, id: '2', clientId: 'A', status: 'CONFIRMED', minutes: 600, frozenCost: null },
      { ...base, id: '3', clientId: 'B', status: 'APPROVED', minutes: 60, frozenCost: 250 },
    ] as TrackerBlock[]
    const rows = clientMargins(blocks, [client('A', { monthlyFee: 3000 }), client('B')])
    const a = rows.find((r) => r.clientId === 'A')!
    expect(a.margin).toBe(2500)
    expect(a.minutes).toBe(120)
    expect(rows.find((r) => r.clientId === 'B')).toMatchObject({ fee: null, margin: -250 })
    expect(rows[0].clientId).toBe('B') // de menor a mayor margen
  })
})

describe('planeación', () => {
  it('genera órdenes sin duplicar y según el tipo de contribuyente (HU-30)', () => {
    const cs = [client('A', { taxpayerTypes: ['PM', 'PATRON'], responsibleUserId: 'u1' })]
    const dic = generateOrders(cs, '2026-12')
    const ids = dic.map((o) => o.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(dic.find((o) => o.templateKey === 'ISR_PROV')?.dueDate).toBe('2026-12-17')
    expect(dic.some((o) => o.templateKey === 'AGUINALDO')).toBe(true)
    expect(dic.filter((o) => o.templateKey === 'NOMINA')).toHaveLength(2)
    expect(dic[0].status).toBe('ASSIGNED')
  })

  it('respeta el nivel requerido (RN-11)', () => {
    expect(canAssign({ level: 1 }, { requiredLevel: 3 })).toBe(false)
    expect(canAssign({ level: 4 }, { requiredLevel: 3 })).toBe(true)
  })

  it('asigna al contador de cartera y no al coordinador responsable (RF-PLA-07, RN-11)', () => {
    const users = [
      { id: 'sup', role: 'SUPERVISOR', active: true, level: 5 },
      { id: 'op1', role: 'OPERATOR', active: true, level: 1 },
    ] as never[]
    const porCoordinador = generateOrders([client('A', { taxpayerTypes: ['PM'], responsibleUserId: 'sup' })], '2026-12', users)
    expect(porCoordinador.every((o) => o.assignedUserId === '' && o.status === 'GENERATED')).toBe(true)
    const porCartera = generateOrders([client('A', { taxpayerTypes: ['PM'], responsibleUserId: 'sup', accountantId: 'op1' })], '2026-12', users)
    expect(porCartera.find((o) => o.templateKey === 'CONTA_MES')?.assignedUserId).toBe('op1') // nivel 1
    expect(porCartera.find((o) => o.templateKey === 'ISR_PROV')?.assignedUserId).toBe('') // requiere nivel 2
  })

  it('marca sobrecarga (HU-31)', () => {
    const wk = weekKeyOf('2026-12-17')
    const orders = Array.from({ length: 5 }, (_, i) => ({ id: `o${i}`, assignedUserId: 'u1', dueDate: '2026-12-17', standardHours: 10, status: 'ASSIGNED' })) as WorkOrder[]
    const [row] = weeklyWorkload([{ id: 'u1' } as never], orders, [], wk)
    expect(row.plannedHours).toBe(50)
    expect(row.overloaded).toBe(true)
  })

  it('cuenta planeado y real igual que Aprobación y aparta lo no confirmado (#33)', () => {
    const wk = weekKeyOf('2026-12-03')
    const orders = [
      { id: 'o1', assignedUserId: 'u1', dueDate: '2026-12-03', standardHours: 1.5, status: 'ASSIGNED' },
      { id: 'o2', assignedUserId: 'u1', dueDate: '2026-12-04', standardHours: 2, status: 'DONE' }, // concluida: sigue planeada
      { id: 'o3', assignedUserId: 'u1', dueDate: '2026-12-08', standardHours: 5, status: 'ASSIGNED' }, // otra semana
      { id: 'o4', assignedUserId: 'u2', dueDate: '2026-12-03', standardHours: 3, status: 'ASSIGNED' },
    ] as WorkOrder[]
    const base = { ...emptyBlock('u1', '2026-12-03'), id: 'b' }
    const blocks = [
      { ...base, status: 'CONFIRMED', minutes: 60 },
      { ...base, status: 'APPROVED', minutes: 30 },
      { ...base, status: 'SUGGESTED', minutes: 45 },
      { ...base, status: 'UNCLASSIFIED', minutes: 30 },
      { ...base, status: 'PENDING', minutes: 15 },
      { ...base, status: 'DISCARDED', minutes: 120 },
      { ...emptyBlock('u2', '2026-12-03'), id: 'c', status: 'CONFIRMED', minutes: 600 },
    ] as TrackerBlock[]
    const [row] = weeklyWorkload([{ id: 'u1' } as never], orders, blocks, wk)
    expect(row).toMatchObject({ plannedHours: 3.5, orders: 2, realHours: 1.5, pendingHours: 1.5 })
  })

  it('semáforo y formato de horas', () => {
    expect(orderSemaphore('2026-12-05', '2026-12-03')).toBe('red')
    expect(orderSemaphore('2026-12-30', '2026-12-03')).toBe('green')
    expect(fmtHM(95)).toBe('1:35')
  })
})

describe('retención de eventos crudos (RNF-10)', () => {
  it('conserva 90 días y borra lo anterior', () => {
    expect(retentionCutoff('2026-12-03')).toBe('2026-09-04')
    expect(isExpiredEvent('2026-09-03', '2026-12-03')).toBe(true)
    expect(isExpiredEvent('2026-09-04', '2026-12-03')).toBe(false)
    expect(isExpiredEvent('2026-12-03', '2026-12-03')).toBe(false)
  })

  it('corre una vez al día', () => {
    expect(retentionDue(undefined, '2026-12-03')).toBe(true)
    expect(retentionDue('2026-12-02', '2026-12-03')).toBe(true)
    expect(retentionDue('2026-12-03', '2026-12-03')).toBe(false)
  })
})

describe('evidencia segura (RF-INA-02, XSS)', () => {
  it('acepta JPEG y PDF en base64', () => {
    expect(isSafeEvidence({ mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' })).toBe(true)
    expect(isSafeEvidence({ mime: 'application/pdf', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=' })).toBe(true)
  })

  it('rechaza javascript:, HTML y tipos que no coinciden', () => {
    expect(isSafeEvidence({ mime: 'application/pdf', dataUrl: 'javascript:alert(1)' })).toBe(false)
    expect(isSafeEvidence({ mime: 'image/jpeg', dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' })).toBe(false)
    expect(isSafeEvidence({ mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AAAA"><script>' })).toBe(false)
    expect(isSafeEvidence({ mime: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' })).toBe(false)
    expect(isSafeEvidence({ mime: 'image/jpeg', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=' })).toBe(false)
    expect(isSafeEvidence(null)).toBe(false)
  })
})
