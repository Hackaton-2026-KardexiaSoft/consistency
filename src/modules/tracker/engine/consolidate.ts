// Englobe de eventos en bloques (RF-CLA-05, RF-CLA-06, RN-02, RN-03)
// y detección de periodos inactivos (RF-CAP-07).
import type { BlockTool, DetectionLevel, IdlePeriod, IdleReason, IdleResolution, ProcessKey, TrackerBlock, TrackerEvent } from '../types'
import type { ClassifiedEvent } from './classify'
import { fmtClock, fmtHM, monthOf, weekKeyOf } from './dates'

export type NewBlock = Omit<TrackerBlock, 'id'>

export function blockKey(b: { date: string; clientId: string; process: ProcessKey; orderId: string }): string {
  return `${b.date}|${b.clientId}|${b.process}|${b.orderId}`
}

function topTools(events: TrackerEvent[], limit = 8): BlockTool[] {
  const acc = new Map<string, BlockTool>()
  for (const e of events) {
    const k = `${e.app}|${e.title}`
    const t = acc.get(k) ?? { app: e.app, title: e.title, minutes: 0 }
    t.minutes += e.durationSec / 60
    acc.set(k, t)
  }
  return [...acc.values()]
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, limit)
    .map((t) => ({ ...t, minutes: Math.round(t.minutes * 10) / 10 }))
}

function dominantDetection(events: ClassifiedEvent[]): DetectionLevel {
  const acc = new Map<DetectionLevel, number>()
  for (const e of events) acc.set(e.detection, (acc.get(e.detection) ?? 0) + e.durationSec)
  return [...acc.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'NONE'
}

export function emptyBlock(userId: string, date: string, now = Date.now()): NewBlock {
  return {
    userId,
    date,
    weekKey: weekKeyOf(date),
    month: monthOf(date),
    clientId: '',
    process: 'OTROS',
    orderId: '',
    start: now,
    end: now,
    minutesMeasured: 0,
    minutes: 0,
    origin: 'AUTO',
    adjustReason: '',
    status: 'UNCLASSIFIED',
    detection: 'NONE',
    tools: [],
    eventIds: [],
    note: '',
    isRework: false,
    reworkCause: '',
    isExtra: false,
    returnComment: '',
    frozenLevel: null,
    frozenHourlyCost: null,
    frozenCost: null,
    frozenCostId: null,
    approvedBy: '',
    approvedAt: null,
    createdAt: now,
    updatedAt: now,
  }
}

// Agrupa por llave usuario + fecha + cliente + proceso + orden. Solo suma tiempo activo (RN-03).
export function consolidate(events: ClassifiedEvent[], userId: string, now = Date.now()): NewBlock[] {
  const groups = new Map<string, ClassifiedEvent[]>()
  for (const e of events) {
    if (e.kind === 'IDLE') continue
    const k = blockKey(e)
    const list = groups.get(k) ?? []
    list.push(e)
    groups.set(k, list)
  }
  const blocks: NewBlock[] = []
  for (const list of groups.values()) {
    const first = list[0]
    const seconds = list.reduce((s, e) => s + e.durationSec, 0)
    const minutes = Math.round(seconds / 60)
    if (minutes < 1) continue
    blocks.push({
      ...emptyBlock(userId, first.date, now),
      clientId: first.clientId,
      process: first.process,
      orderId: first.orderId,
      start: Math.min(...list.map((e) => e.start)),
      end: Math.max(...list.map((e) => e.end)),
      minutesMeasured: minutes,
      minutes,
      status: first.clientId ? 'SUGGESTED' : 'UNCLASSIFIED',
      detection: dominantDetection(list),
      tools: topTools(list),
      eventIds: list.map((e) => e.id),
    })
  }
  return blocks.sort((a, b) => a.start - b.start)
}

// Id de un bloque automático nuevo: su primer evento solo puede estar en un bloque. Dos pestañas o dos
// equipos que procesan el mismo día a la vez escriben el mismo documento y no duplican las horas (RN-18).
export const autoBlockId = (b: Pick<NewBlock, 'userId' | 'eventIds'>): string => `${b.userId}_${b.eventIds[0]}`

export interface MergePlan {
  create: NewBlock[]
  update: { id: string; data: Partial<TrackerBlock> }[]
}

// Integra bloques nuevos con los que ya existen en el día sin pisar lo que el contador ya revisó.
// dayEvents (los eventos del día) permite redondear el total del bloque y no cada corrida: sumar minutos ya
// redondeados inflaba o encogía el bloque según cuántas veces se procesara el día (RN-03).
export function mergeWithExisting(
  fresh: NewBlock[],
  existing: TrackerBlock[],
  now = Date.now(),
  dayEvents: Pick<TrackerEvent, 'id' | 'durationSec'>[] = []
): MergePlan {
  const plan: MergePlan = { create: [], update: [] }
  const seconds = new Map(dayEvents.map((e) => [e.id, e.durationSec]))
  const open = new Map<string, TrackerBlock>()
  for (const b of existing) {
    if (b.origin === 'AUTO' && (b.status === 'SUGGESTED' || b.status === 'UNCLASSIFIED')) open.set(blockKey(b), b)
  }
  for (const nb of fresh) {
    const target = open.get(blockKey(nb))
    if (!target) {
      plan.create.push(nb)
      continue
    }
    const tools = topTools(
      [...target.tools, ...nb.tools].map((t, i) => ({
        id: String(i),
        app: t.app,
        title: t.title,
        durationSec: t.minutes * 60,
      })) as unknown as TrackerEvent[]
    )
    const eventIds = [...target.eventIds, ...nb.eventIds]
    const measured = eventIds.every((id) => seconds.has(id))
      ? Math.round(eventIds.reduce((s, id) => s + (seconds.get(id) ?? 0), 0) / 60)
      : target.minutesMeasured + nb.minutesMeasured
    plan.update.push({
      id: target.id,
      data: {
        // Conserva lo que ya se le sumó al bloque aparte de lo medido (p. ej. inactividad mantenida).
        minutes: target.minutes + measured - target.minutesMeasured,
        minutesMeasured: measured,
        start: Math.min(target.start, nb.start),
        end: Math.max(target.end, nb.end),
        eventIds,
        tools,
        updatedAt: now,
      },
    })
  }
  return plan
}

// ===== Inactividad (RF-CAP-07, RN-19) =====
// El agente corta la inactividad en trozos de máximo 5 min. Antes de aplicar el umbral se unen
// los trozos IDLE contiguos del mismo usuario y equipo: el umbral se mide sobre la ausencia completa.
export const IDLE_JOIN_GAP_MS = 1000

export interface IdleSpan {
  userId: string
  deviceId: string
  date: string
  start: number
  end: number
}

export function joinIdleSpans(events: TrackerEvent[]): IdleSpan[] {
  const chunks = events
    .filter((e) => e.kind === 'IDLE' && e.end > e.start)
    .sort((a, b) => a.userId.localeCompare(b.userId) || (a.deviceId ?? '').localeCompare(b.deviceId ?? '') || a.start - b.start)
  const out: IdleSpan[] = []
  for (const e of chunks) {
    const last = out[out.length - 1]
    if (last && last.userId === e.userId && last.deviceId === (e.deviceId ?? '') && e.start - last.end <= IDLE_JOIN_GAP_MS) {
      last.end = Math.max(last.end, e.end)
    } else {
      out.push({ userId: e.userId, deviceId: e.deviceId ?? '', date: e.date, start: e.start, end: e.end })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

export type NewIdlePeriod = Omit<IdlePeriod, 'id'> & { id: string }

export interface IdlePlan {
  create: NewIdlePeriod[]
  // Periodo pendiente que siguió creciendo (llegaron más trozos de la misma ausencia).
  extend: { id: string; end: number; minutes: number }[]
}

const minutesBetween = (start: number, end: number) => Math.round((end - start) / 60000)

function newIdlePeriod(userId: string, date: string, start: number, end: number, now: number): NewIdlePeriod {
  return {
    id: `${userId}_${start}`,
    userId,
    date,
    weekKey: weekKeyOf(date),
    start,
    end,
    minutes: minutesBetween(start, end),
    reason: '',
    reasonNote: '',
    evidence: null,
    resolution: 'PENDING',
    clientId: '',
    process: '',
    blockId: '',
    needsReview: false,
    createdAt: now,
    updatedAt: now,
  }
}

// Qué periodos hay que crear o alargar a partir de los eventos del día y de los periodos ya guardados.
// La bandeja usa este mismo resultado para saber si falta procesar algo.
export function planIdlePeriods(
  events: TrackerEvent[],
  existing: Pick<IdlePeriod, 'id' | 'start' | 'end' | 'resolution'>[],
  userId: string,
  thresholdMin: number,
  now = Date.now()
): IdlePlan {
  const plan: IdlePlan = { create: [], extend: [] }
  const threshold = thresholdMin * 60000
  const saved = existing.map((p) => ({ ...p }))
  for (const span of joinIdleSpans(events.filter((e) => e.userId === userId))) {
    // Partes de la ausencia que ningún periodo guardado cubre todavía.
    let cursor = span.start
    const gaps: [number, number][] = []
    for (const p of [...saved].sort((a, b) => a.start - b.start)) {
      if (p.end <= cursor || p.start >= span.end) continue
      if (p.start > cursor) gaps.push([cursor, p.start])
      cursor = Math.max(cursor, p.end)
    }
    if (cursor < span.end) gaps.push([cursor, span.end])
    for (const [start, end] of gaps) {
      const before = saved.find((p) => p.resolution === 'PENDING' && Math.abs(start - p.end) <= IDLE_JOIN_GAP_MS)
      if (before) {
        before.end = end
        const prev = plan.extend.find((x) => x.id === before.id)
        if (prev) Object.assign(prev, { end, minutes: minutesBetween(before.start, end) })
        else plan.extend.push({ id: before.id, end, minutes: minutesBetween(before.start, end) })
      } else if (end - start >= threshold) {
        const p = newIdlePeriod(userId, span.date, start, end, now)
        plan.create.push(p)
        saved.push({ id: p.id, start, end, resolution: 'PENDING' })
      }
    }
  }
  return plan
}

// Periodos de inactividad iguales o mayores al umbral (RF-CAP-07), sin periodos previos.
export function idlePeriodsFrom(events: TrackerEvent[], userId: string, thresholdMin: number, now = Date.now()): NewIdlePeriod[] {
  return planIdlePeriods(events, [], userId, thresholdMin, now).create
}

// Aviso de «Procesar actividad» (CU-02). events: eventos que quedaron en un bloque; idle: periodos creados
// o alargados. Si nada cambió no hay actividad nueva, aunque queden eventos que nunca forman un bloque.
export function processMessage(r: { events: number; created: number; updated: number; idle: number }): string {
  if (!r.created && !r.updated && !r.idle) return 'No hay actividad nueva por procesar.'
  const changes = `${r.created} bloque(s) nuevo(s), ${r.updated} actualizado(s), ${r.idle} inactividad(es)`
  return r.events ? `Procesados ${r.events} eventos: ${changes}.` : `Actividad procesada: ${changes}.`
}

// ===== Acciones de conciliación (RF-CON-03, RF-CON-10) =====

// Divide un bloque: devuelve los minutos que quedan y los del bloque nuevo.
export function splitMinutes(total: number, part: number): { keep: number; moved: number } {
  if (!(part > 0) || part >= total) throw new Error('La parte a separar debe ser mayor a 0 y menor al total del bloque.')
  return { keep: total - part, moved: part }
}

// Una inactividad mantenida en la actividad anterior (KEEP) o registrada como actividad (ACTIVITY)
// vive en el bloque al que apunta su blockId, aunque ese bloque se haya fusionado después.
type HeldIdle = Pick<IdlePeriod, 'blockId' | 'resolution' | 'minutes' | 'start' | 'end'>

function idleIn<T extends HeldIdle>(blockId: string, dayIdle: T[], kinds: IdleResolution[]): T[] {
  return blockId ? dayIdle.filter((p) => p.blockId === blockId && kinds.includes(p.resolution)) : []
}

const sumMinutes = (items: { minutes: number }[]) => items.reduce((s, p) => s + p.minutes, 0)

// «la inactividad de 14:01–15:16» o «las inactividades de 12:00–13:02 y 14:01–15:16».
function idleRanges(periods: HeldIdle[]): string {
  const r = [...periods].sort((a, b) => a.start - b.start).map((p) => `${fmtClock(p.start)}–${fmtClock(p.end)}`)
  return r.length === 1 ? `la inactividad de ${r[0]}` : `las inactividades de ${r.slice(0, -1).join(', ')} y ${r[r.length - 1]}`
}

// Minutos de inactividad que contiene el bloque: mantenidos en la actividad o registrados como actividad.
export function heldIdleMinutes(blockId: string, dayIdle: HeldIdle[]): number {
  return sumMinutes(idleIn(blockId, dayIdle, ['KEEP', 'ACTIVITY']))
}

// Solo los mantenidos en la actividad anterior (KEEP).
export function keptIdleMinutes(blockId: string, dayIdle: HeldIdle[]): number {
  return sumMinutes(idleIn(blockId, dayIdle, ['KEEP']))
}

export interface SplitPlan {
  keep: number
  moved: number
  keepMeasured: number
  movedMeasured: number
  keepTools: BlockTool[]
  movedTools: BlockTool[]
}

// RF-CON-10: dividir un bloque. La inactividad que contiene se queda en el original, que debe conservar
// más minutos que ella (para repartirla se cambia la inactividad); lo medido y las herramientas se
// reparten según el tiempo de pantalla (minutos menos la inactividad), no según el total.
export function planSplit(block: Pick<TrackerBlock, 'id' | 'minutes' | 'minutesMeasured' | 'tools'>, part: number, dayIdle: HeldIdle[] = []): SplitPlan {
  const { keep, moved } = splitMinutes(block.minutes, part)
  const idle = idleIn(block.id, dayIdle, ['KEEP', 'ACTIVITY'])
  const held = sumMinutes(idle)
  if (keep <= held) {
    const max = block.minutes - held - 1
    throw new Error(
      `${max > 0 ? `Puedes separar como máximo ${max} min` : 'No hay tiempo que separar'}: el bloque incluye ${fmtHM(held)} de ${idleRanges(idle)}. Para repartir ese tiempo, cambia la inactividad.`
    )
  }
  const screen = block.minutes - held
  const keepMeasured = Math.round((block.minutesMeasured * (keep - held)) / screen)
  // Cada herramienta se reparte en la misma proporción (al décimo de minuto); las que quedan en 0 se quitan.
  const keepTools: BlockTool[] = []
  const movedTools: BlockTool[] = []
  for (const t of block.tools) {
    const m = Math.round((t.minutes * moved * 10) / screen) / 10
    const k = Math.round((t.minutes - m) * 10) / 10
    if (k > 0) keepTools.push({ ...t, minutes: k })
    if (m > 0) movedTools.push({ ...t, minutes: m })
  }
  return { keep, moved, keepMeasured, movedMeasured: block.minutesMeasured - keepMeasured, keepTools, movedTools }
}

// RF-CON-08: el ajuste no puede dejar el bloque con menos minutos que la inactividad mantenida en él
// (al volver a resolverla no habría de dónde descontarla); ese tiempo se quita cambiando la inactividad.
export function validateAdjust(blockId: string, minutes: number, dayIdle: HeldIdle[] = []): string | null {
  const idle = idleIn(blockId, dayIdle, ['KEEP'])
  const kept = sumMinutes(idle)
  if (!kept || minutes > kept) return null
  return `La duración debe ser mayor a ${fmtHM(kept)}: el bloque incluye ${idleRanges(idle)}, que mantuviste en la actividad. Para quitar ese tiempo, cambia la inactividad.`
}

// Fusiona dos o más bloques en el primero; conserva la suma.
export function mergeBlocks(blocks: TrackerBlock[]): Partial<TrackerBlock> {
  if (blocks.length < 2) throw new Error('Para fusionar se necesitan dos o más bloques.')
  const days = new Set(blocks.map((b) => b.date))
  if (days.size > 1) throw new Error('Solo se pueden fusionar bloques del mismo día.')
  // Un bloque descartado o aprobado que quedó seleccionado devolvía sus minutos al bloque que queda (RN-18).
  if (blocks.some((b) => b.status === 'DISCARDED' || b.status === 'APPROVED'))
    throw new Error('No se pueden fusionar bloques descartados ni aprobados.')
  // RN-02: un bloque es de un solo cliente y proceso; fusionar dos clientes pasaba las horas de uno al otro.
  // Los bloques sin cliente sí se pueden unir a uno con cliente.
  const assigned = blocks.filter((b) => b.clientId)
  if (new Set(assigned.map((b) => `${b.clientId}|${b.process}`)).size > 1) {
    throw new Error('Solo se pueden fusionar bloques del mismo cliente y proceso. Reasigna primero el que no corresponda.')
  }
  const [first] = blocks
  return {
    minutes: blocks.reduce((s, b) => s + b.minutes, 0),
    minutesMeasured: blocks.reduce((s, b) => s + b.minutesMeasured, 0),
    start: Math.min(...blocks.map((b) => b.start)),
    end: Math.max(...blocks.map((b) => b.end)),
    eventIds: blocks.flatMap((b) => b.eventIds),
    tools: topTools(
      blocks.flatMap((b) => b.tools).map((t) => ({ app: t.app, title: t.title, durationSec: t.minutes * 60 })) as unknown as TrackerEvent[]
    ),
    origin: blocks.some((b) => b.origin !== 'AUTO') ? 'ADJUSTED' : first.origin,
  }
}

// ===== Resolver inactividad (RF-CON-04, RF-INA-01 a 05, RN-19, RN-20) =====
// Motivo de ajuste del bloque que recibe la inactividad, y el que queda si se le quita (las reglas no
// dejan regresar el origen a Automático: RF-CON-08).
export const KEPT_IDLE_REASON = 'Inactividad mantenida en la actividad'
export const REMOVED_IDLE_REASON = 'Se quitó la inactividad mantenida'

export interface IdleChoice {
  reason: IdleReason
  reasonNote: string
  resolution: Exclude<IdleResolution, 'PENDING'>
  clientId: string
  process: ProcessKey | ''
}

export interface IdleResolutionPlan {
  update: { id: string; data: Partial<TrackerBlock> }[] // bloques existentes que cambian
  remove: TrackerBlock | null // bloque que se borra
  create: NewBlock | null // bloque nuevo (registrar como actividad)
  blockId: string // bloque al que apunta la inactividad; si se crea uno, la acción pone su id
}

// Qué pasa con los bloques al resolver (o volver a resolver) una inactividad.
// Volver a guardar con el mismo efecto (por ejemplo, para adjuntar la evidencia después) no toca bloques.
// Si el efecto cambia, primero se descuenta la inactividad del bloque que hoy la contiene (aunque se haya
// fusionado) y luego se aplica el nuevo; cada bloque se escribe una sola vez. Un bloque confirmado que
// cambia regresa a revisión en esa misma escritura; los aprobados no se tocan.
export function planIdleResolution(
  period: IdlePeriod,
  choice: IdleChoice,
  dayBlocks: TrackerBlock[],
  dayIdle: IdlePeriod[] = [],
  now = Date.now()
): IdleResolutionPlan {
  const plan: IdleResolutionPlan = { update: [], remove: null, create: null, blockId: period.blockId }
  const sameEffect =
    period.resolution === choice.resolution &&
    (choice.resolution !== 'ACTIVITY' || (period.clientId === choice.clientId && (period.process || '') === (choice.process || '')))
  if (sameEffect) return plan

  const live = new Map(dayBlocks.map((b) => [b.id, b]))
  const writes = new Map<string, Partial<TrackerBlock>>()
  const write = (b: TrackerBlock, data: Partial<TrackerBlock>) => {
    const next = { ...writes.get(b.id), ...data }
    if (b.status === 'CONFIRMED') next.status = b.clientId ? 'PENDING' : 'UNCLASSIFIED'
    writes.set(b.id, next)
  }

  const holder = period.blockId ? live.get(period.blockId) : undefined
  if (holder && holder.status !== 'APPROVED' && (period.resolution === 'KEEP' || period.resolution === 'ACTIVITY')) {
    const rest = holder.minutes - period.minutes
    if (period.resolution === 'ACTIVITY' && rest < 1) {
      plan.remove = holder
      live.delete(holder.id)
    } else if (rest < 1) {
      // Recortar en silencio dejaría contados minutos de la inactividad en otro bloque (#9).
      throw new Error(
        `El bloque ${fmtClock(holder.start)}–${fmtClock(holder.end)} ya no tiene los ${fmtHM(period.minutes)} de esta inactividad (se ajustó o se dividió). Ajusta su duración para que los incluya y vuelve a intentarlo.`
      )
    } else {
      // Sin otra inactividad mantenida en el bloque, el motivo ya no la menciona (#12).
      const stillKept = keptIdleMinutes(holder.id, dayIdle.filter((p) => p.id !== period.id)) > 0
      const cleared = period.resolution === 'KEEP' && holder.adjustReason === KEPT_IDLE_REASON && !stillKept
      write(holder, cleared ? { minutes: rest, adjustReason: REMOVED_IDLE_REASON } : { minutes: rest })
    }
  }
  plan.blockId = ''

  if (choice.resolution === 'KEEP') {
    // La actividad anterior es el bloque que trabajaba justo antes de salir, aunque siga más tarde en el día
    // (el englobe junta el día por cliente y proceso); en empate, el que terminó justo antes de salir.
    const lastBefore = (b: TrackerBlock) => Math.min(b.end, period.start)
    const endedBefore = (b: TrackerBlock) => Number(b.end <= period.start + 60000)
    const prev = [...live.values()]
      .filter((b) => b.start < period.start && b.status !== 'DISCARDED' && b.status !== 'APPROVED' && b.origin !== 'MANUAL')
      .sort((a, b) => lastBefore(b) - lastBefore(a) || endedBefore(b) - endedBefore(a) || b.start - a.start)[0]
    if (!prev) throw new Error('No hay una actividad anterior a la que sumar este tiempo. Regístralo como actividad.')
    const current = { ...prev, ...writes.get(prev.id) }
    write(prev, {
      minutes: current.minutes + period.minutes,
      origin: 'ADJUSTED',
      adjustReason: !current.adjustReason || current.adjustReason === REMOVED_IDLE_REASON ? KEPT_IDLE_REASON : current.adjustReason,
    })
    plan.blockId = prev.id
  } else if (choice.resolution === 'ACTIVITY') {
    plan.create = {
      ...emptyBlock(period.userId, period.date, now),
      clientId: choice.clientId,
      process: (choice.process || 'ATENCION_CLIENTE') as ProcessKey,
      start: period.start,
      end: period.end,
      minutes: period.minutes,
      minutesMeasured: 0,
      origin: 'MANUAL',
      status: 'PENDING',
      detection: 'MANUAL',
      note: `Fuera de pantalla: ${choice.reasonNote || choice.reason}`,
    }
  }
  plan.update = [...writes].map(([id, data]) => ({ id, data }))
  return plan
}

type BlockState = Pick<TrackerBlock, 'minutes' | 'status'>

export interface IdleBlocksLog {
  bloqueCreado?: { id: string; minutes: number }
  bloqueBorrado?: { id: string } & BlockState
  bloquesCambiados?: { id: string; antes: BlockState; despues: BlockState }[]
}

// RF-ADM-06: los bloques que cambió resolver la inactividad, para su entrada en la bitácora
// (createdId: el id que la acción le dio al bloque nuevo).
export function idleBlocksLog(plan: IdleResolutionPlan, dayBlocks: TrackerBlock[], createdId = ''): IdleBlocksLog {
  const log: IdleBlocksLog = {}
  if (plan.create) log.bloqueCreado = { id: createdId, minutes: plan.create.minutes }
  if (plan.remove) log.bloqueBorrado = { id: plan.remove.id, minutes: plan.remove.minutes, status: plan.remove.status }
  const byId = new Map(dayBlocks.map((b) => [b.id, b]))
  const changed = plan.update.flatMap(({ id, data }) => {
    const b = byId.get(id)
    return b ? [{ id, antes: { minutes: b.minutes, status: b.status }, despues: { minutes: data.minutes ?? b.minutes, status: data.status ?? b.status } }] : []
  })
  if (changed.length) log.bloquesCambiados = changed
  return log
}

// RN-04: un día no suma más de 24 h ni se registra en fechas futuras.
export function validateDay(minutesTotal: number, dateKey: string, today: string): string | null {
  if (dateKey > today) return 'No se puede registrar tiempo en fechas futuras.'
  if (minutesTotal > 24 * 60) return 'El día no puede sumar más de 24 horas.'
  return null
}

// CU-03 paso 5: qué impide confirmar el día.
export function dayBlockers(blocks: TrackerBlock[], idle: IdlePeriod[]): string[] {
  const out: string[] = []
  const unclassified = blocks.filter((b) => b.status === 'UNCLASSIFIED' || (!b.clientId && b.status !== 'DISCARDED'))
  if (unclassified.length) out.push(`${unclassified.length} bloque(s) sin cliente`)
  const pendingIdle = idle.filter((p) => p.resolution === 'PENDING' || !p.reason)
  if (pendingIdle.length) out.push(`${pendingIdle.length} inactividad(es) sin motivo`)
  return out
}
