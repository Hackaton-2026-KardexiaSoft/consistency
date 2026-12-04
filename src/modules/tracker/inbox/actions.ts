// Acciones de conciliación sobre bloques e inactividad (RF-CON-02 a 10, RF-INA).
// Cada cambio queda en bitácora (RF-ADM-06).
import { collection, deleteDoc, doc, updateDoc, writeBatch } from 'firebase/firestore'
import { db } from '../../../firebase/config'
import type { AppUser } from '../../../models'
import type { ClassificationRule, Evidence, IdlePeriod, ProcessKey, RuleKind, TrackerBlock } from '../types'
import { OUTSIDE_REASONS } from '../types'
import { audit, COL, rulesService } from '../data'
import { isGenericPattern } from '../engine/classify'
import type { IdleChoice } from '../engine/consolidate'
import { emptyBlock, idleBlocksLog, mergeBlocks, planIdleResolution, planSplit, validateAdjust } from '../engine/consolidate'

const now = () => Date.now()

function pick(b: Partial<TrackerBlock>) {
  const { tools: _t, eventIds: _e, ...rest } = b
  return rest
}

export async function updateBlock(actor: AppUser, block: TrackerBlock, data: Partial<TrackerBlock>, action = 'editar'): Promise<void> {
  const next = { ...data, updatedAt: now() }
  await updateDoc(doc(db, COL.blocks, block.id), next)
  const before: Record<string, unknown> = {}
  for (const k of Object.keys(data)) before[k] = (block as unknown as Record<string, unknown>)[k]
  await audit(actor, 'bloque', block.id, action, pick(before as Partial<TrackerBlock>), pick(data))
}

// Reasignar cliente / proceso / orden. Un bloque revisado pasa a Pendiente.
export async function reassign(actor: AppUser, block: TrackerBlock, data: { clientId?: string; process?: ProcessKey; orderId?: string }): Promise<void> {
  const clientId = data.clientId ?? block.clientId
  const status = block.status === 'CONFIRMED' || block.status === 'APPROVED' ? block.status : clientId ? 'PENDING' : 'UNCLASSIFIED'
  await updateBlock(actor, block, { ...data, status, detection: 'MANUAL' }, 'reasignar')
}

export async function confirmBlocks(actor: AppUser, blocks: TrackerBlock[]): Promise<number> {
  const target = blocks.filter((b) => b.clientId && ['SUGGESTED', 'PENDING'].includes(b.status))
  const batch = writeBatch(db)
  for (const b of target) batch.update(doc(db, COL.blocks, b.id), { status: 'CONFIRMED', returnComment: '', updatedAt: now() })
  await batch.commit()
  if (target.length) await audit(actor, 'bloque', target.map((b) => b.id).join(','), 'confirmar', { status: 'PENDING' }, { status: 'CONFIRMED', count: target.length })
  return target.length
}

export async function unconfirm(actor: AppUser, block: TrackerBlock): Promise<void> {
  await updateBlock(actor, block, { status: 'PENDING' }, 'reabrir')
}

// RN-18: descartar no se puede deshacer por el colaborador.
export async function discard(actor: AppUser, block: TrackerBlock): Promise<void> {
  await updateBlock(actor, block, { status: 'DISCARDED' }, 'descartar')
}

// RF-CON-08, RN-17: ajustar duración exige motivo y conserva lo medido. No baja de la inactividad
// mantenida en el bloque (validateAdjust con las inactividades del día).
export async function adjustMinutes(actor: AppUser, block: TrackerBlock, minutes: number, reason: string, dayIdle: IdlePeriod[]): Promise<void> {
  if (!(minutes > 0) || minutes > 24 * 60) throw new Error('La duración debe estar entre 1 minuto y 24 horas.')
  if (reason.trim().length < 3) throw new Error('Escribe el motivo del ajuste.')
  const idleError = validateAdjust(block.id, Math.round(minutes), dayIdle)
  if (idleError) throw new Error(idleError)
  await updateBlock(actor, block, { minutes: Math.round(minutes), origin: 'ADJUSTED', adjustReason: reason.trim(), status: block.clientId ? 'PENDING' : 'UNCLASSIFIED' }, 'ajustar')
}

// RF-CON-10: la inactividad del día dice cuántos minutos del bloque no se pueden separar (planSplit).
export async function split(actor: AppUser, block: TrackerBlock, part: number, clientId: string, process: ProcessKey, dayIdle: IdlePeriod[]): Promise<void> {
  const { keep, moved, keepMeasured, movedMeasured, keepTools, movedTools } = planSplit(block, Math.round(part), dayIdle)
  const batch = writeBatch(db)
  const ref = doc(collection(db, COL.blocks))
  batch.update(doc(db, COL.blocks, block.id), {
    minutes: keep,
    minutesMeasured: keepMeasured,
    tools: keepTools,
    origin: 'ADJUSTED',
    adjustReason: block.adjustReason || 'División de bloque',
    updatedAt: now(),
  })
  batch.set(ref, {
    ...emptyBlock(block.userId, block.date),
    clientId,
    process,
    start: block.start,
    end: block.end,
    minutes: moved,
    minutesMeasured: movedMeasured,
    origin: 'ADJUSTED',
    adjustReason: 'División de bloque',
    status: clientId ? 'PENDING' : 'UNCLASSIFIED',
    detection: 'MANUAL',
    tools: movedTools,
  })
  await batch.commit()
  await audit(actor, 'bloque', block.id, 'dividir', { minutes: block.minutes }, { keep, moved, nuevo: ref.id, clientId })
}

// La inactividad que se sumó a un bloque fusionado pasa a apuntar al bloque que queda,
// para que al volver a resolverla se descuente de donde realmente está.
export async function merge(actor: AppUser, blocks: TrackerBlock[], dayIdle: IdlePeriod[] = []): Promise<void> {
  const data = mergeBlocks(blocks)
  const [first, ...rest] = [...blocks].sort((a, b) => a.start - b.start)
  const gone = new Set(rest.map((b) => b.id))
  const batch = writeBatch(db)
  batch.update(doc(db, COL.blocks, first.id), { ...data, status: first.clientId ? 'PENDING' : 'UNCLASSIFIED', updatedAt: now() })
  for (const b of rest) batch.delete(doc(db, COL.blocks, b.id))
  for (const p of dayIdle) if (p.blockId && gone.has(p.blockId)) batch.update(doc(db, COL.idle, p.id), { blockId: first.id, updatedAt: now() })
  await batch.commit()
  await audit(actor, 'bloque', first.id, 'fusionar', { ids: blocks.map((b) => b.id) }, { minutes: data.minutes })
}

export async function createManual(
  actor: AppUser,
  data: { userId: string; date: string; start: number; minutes: number; clientId: string; process: ProcessKey; orderId: string; note: string; isRework: boolean; reworkCause: string; isExtra: boolean }
): Promise<string> {
  if (!(data.minutes > 0) || data.minutes > 24 * 60) throw new Error('La duración debe estar entre 1 minuto y 24 horas.')
  if (!data.clientId) throw new Error('Elige el cliente.')
  const ref = doc(collection(db, COL.blocks))
  const batch = writeBatch(db)
  batch.set(ref, {
    ...emptyBlock(data.userId, data.date),
    clientId: data.clientId,
    process: data.process,
    orderId: data.orderId,
    start: data.start,
    end: data.start + data.minutes * 60000,
    minutes: Math.round(data.minutes),
    minutesMeasured: 0,
    origin: 'MANUAL',
    status: 'PENDING',
    detection: 'MANUAL',
    note: data.note,
    isRework: data.isRework,
    reworkCause: data.reworkCause,
    isExtra: data.isExtra,
  })
  await batch.commit()
  await audit(actor, 'bloque', ref.id, 'crear manual', null, data)
  return ref.id
}

// RF-CLA-07: guardar una regla aprendida al reasignar. La regla vale para todo el despacho:
// un texto genérico se rechaza (app: la herramienta principal del bloque).
export async function learnRule(actor: AppUser, kind: RuleKind, pattern: string, clientId: string, process: ProcessKey | '', app = ''): Promise<void> {
  const p = pattern.trim().toLowerCase()
  if (p.length < 3) throw new Error('El patrón debe tener al menos 3 caracteres.')
  if (p.length > 200) throw new Error('El patrón puede tener hasta 200 caracteres.')
  if (isGenericPattern(p, app)) throw new Error('Ese texto es muy general: la regla se aplicaría a todo el despacho. Usa el nombre del archivo, el RFC o la razón social.')
  if (!clientId) throw new Error('Asigna un cliente al bloque antes de guardar la regla.')
  const rule: Omit<ClassificationRule, 'id'> = {
    kind,
    pattern: p,
    clientId,
    process,
    learned: true,
    active: true,
    createdBy: actor.id,
    createdByName: actor.name,
    createdAt: now(),
  }
  const id = await rulesService.create(rule)
  await audit(actor, 'regla', id, 'aprender', null, rule)
}

// ===== Inactividad (RF-CON-04, RF-INA-01 a 05, RN-19, RN-20) =====
// planIdleResolution (motor) decide qué bloques se crean, cambian o borran; aquí se escribe en un solo lote.
export async function resolveIdle(
  actor: AppUser,
  period: IdlePeriod,
  data: IdleChoice & { evidence: Evidence | null },
  dayBlocks: TrackerBlock[],
  dayIdle: IdlePeriod[]
): Promise<void> {
  if (!data.reason) throw new Error('Elige el motivo de la inactividad.')
  if (data.resolution === 'ACTIVITY' && !data.clientId) throw new Error('Elige el cliente de la actividad.')
  const plan = planIdleResolution(period, data, dayBlocks, dayIdle)
  const batch = writeBatch(db)
  let blockId = plan.blockId
  if (plan.remove) batch.delete(doc(db, COL.blocks, plan.remove.id))
  for (const u of plan.update) batch.update(doc(db, COL.blocks, u.id), { ...u.data, updatedAt: now() })
  if (plan.create) {
    const ref = doc(collection(db, COL.blocks))
    batch.set(ref, plan.create)
    blockId = ref.id
  }
  batch.update(doc(db, COL.idle, period.id), {
    reason: data.reason,
    reasonNote: data.reasonNote,
    evidence: data.evidence,
    resolution: data.resolution,
    clientId: data.resolution === 'ACTIVITY' ? data.clientId : '',
    process: data.resolution === 'ACTIVITY' ? data.process : '',
    blockId,
    needsReview: OUTSIDE_REASONS.includes(data.reason) && !data.evidence,
    updatedAt: now(),
  })
  await batch.commit()
  // RF-ADM-06: también el bloque creado, el borrado y los minutos y estado de los que cambiaron.
  await audit(
    actor,
    'inactividad',
    period.id,
    'resolver',
    { reason: period.reason, resolution: period.resolution },
    { reason: data.reason, resolution: data.resolution, evidencia: !!data.evidence, ...idleBlocksLog(plan, dayBlocks, plan.create ? blockId : '') }
  )
}

export async function deleteBlock(actor: AppUser, block: TrackerBlock): Promise<void> {
  await deleteDoc(doc(db, COL.blocks, block.id))
  await audit(actor, 'bloque', block.id, 'eliminar', { minutes: block.minutes, clientId: block.clientId }, null)
}
