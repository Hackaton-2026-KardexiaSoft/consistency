// Acciones de conciliación sobre bloques e inactividad (RF-CON-02 a 10, RF-INA).
// Cada cambio queda en bitácora (RF-ADM-06).
import { collection, deleteDoc, doc, updateDoc, writeBatch } from 'firebase/firestore'
import { db } from '../../../firebase/config'
import type { AppUser } from '../../../models'
import type { ClassificationRule, Evidence, IdlePeriod, IdleReason, IdleResolution, ProcessKey, RuleKind, TrackerBlock } from '../types'
import { OUTSIDE_REASONS } from '../types'
import { audit, COL, rulesService } from '../data'
import { emptyBlock, mergeBlocks, splitMinutes } from '../engine/consolidate'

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

// RF-CON-08, RN-17: ajustar duración exige motivo y conserva lo medido.
export async function adjustMinutes(actor: AppUser, block: TrackerBlock, minutes: number, reason: string): Promise<void> {
  if (!(minutes > 0) || minutes > 24 * 60) throw new Error('La duración debe estar entre 1 minuto y 24 horas.')
  if (reason.trim().length < 3) throw new Error('Escribe el motivo del ajuste.')
  await updateBlock(actor, block, { minutes: Math.round(minutes), origin: 'ADJUSTED', adjustReason: reason.trim(), status: block.clientId ? 'PENDING' : 'UNCLASSIFIED' }, 'ajustar')
}

export async function split(actor: AppUser, block: TrackerBlock, part: number, clientId: string, process: ProcessKey): Promise<void> {
  const { keep, moved } = splitMinutes(block.minutes, Math.round(part))
  const ratio = keep / block.minutes
  const batch = writeBatch(db)
  const ref = doc(collection(db, COL.blocks))
  batch.update(doc(db, COL.blocks, block.id), {
    minutes: keep,
    minutesMeasured: Math.round(block.minutesMeasured * ratio),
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
    minutesMeasured: block.minutesMeasured - Math.round(block.minutesMeasured * ratio),
    origin: 'ADJUSTED',
    adjustReason: 'División de bloque',
    status: clientId ? 'PENDING' : 'UNCLASSIFIED',
    detection: 'MANUAL',
    tools: block.tools,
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

// RF-CLA-07: guardar una regla aprendida al reasignar.
export async function learnRule(actor: AppUser, kind: RuleKind, pattern: string, clientId: string, process: ProcessKey | ''): Promise<void> {
  const p = pattern.trim().toLowerCase()
  if (p.length < 3) throw new Error('El patrón debe tener al menos 3 caracteres.')
  if (p.length > 200) throw new Error('El patrón puede tener hasta 200 caracteres.')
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

// Patrón sugerido a partir de la herramienta principal del bloque: el nombre del archivo sin extensión ni app.
export function suggestPattern(block: TrackerBlock): string {
  const main = block.tools[0]?.title ?? ''
  return main
    .replace(/ - (Excel|Word|Brave|Google Chrome|Microsoft Edge|PowerPoint|Outlook).*$/i, '')
    .replace(/\.(xlsx?|docx?|pdf|xml|csv)$/i, '')
    .trim()
    .slice(0, 60)
}

// ===== Inactividad (RF-CON-04, RF-INA-01 a 05, RN-19, RN-20) =====
// Volver a guardar con el mismo efecto (por ejemplo, para adjuntar la evidencia después) no toca bloques.
// Si el efecto cambia, primero se descuenta la inactividad del bloque que hoy la contiene (aunque se haya
// fusionado) y luego se aplica el nuevo; cada bloque se escribe una sola vez por guardado.
export async function resolveIdle(
  actor: AppUser,
  period: IdlePeriod,
  data: { reason: IdleReason; reasonNote: string; evidence: Evidence | null; resolution: Exclude<IdleResolution, 'PENDING'>; clientId: string; process: ProcessKey | '' },
  dayBlocks: TrackerBlock[]
): Promise<void> {
  if (!data.reason) throw new Error('Elige el motivo de la inactividad.')
  if (data.resolution === 'ACTIVITY' && !data.clientId) throw new Error('Elige el cliente de la actividad.')
  const outside = OUTSIDE_REASONS.includes(data.reason)
  const batch = writeBatch(db)
  const live = new Map(dayBlocks.map((b) => [b.id, b]))
  const writes = new Map<string, Partial<TrackerBlock>>()
  let blockId = period.blockId

  const sameEffect =
    period.resolution === data.resolution &&
    (data.resolution !== 'ACTIVITY' || (period.clientId === data.clientId && (period.process || '') === (data.process || '')))

  if (!sameEffect) {
    const holder = period.blockId ? live.get(period.blockId) : undefined
    if (holder && holder.status !== 'APPROVED' && (period.resolution === 'KEEP' || period.resolution === 'ACTIVITY')) {
      const rest = holder.minutes - period.minutes
      if (period.resolution === 'ACTIVITY' && rest < 1) {
        batch.delete(doc(db, COL.blocks, holder.id))
        live.delete(holder.id)
      } else {
        writes.set(holder.id, { minutes: Math.max(1, rest) })
      }
    }
    blockId = ''

    if (data.resolution === 'KEEP') {
      const prev = [...live.values()]
        .filter((b) => b.end <= period.start + 60000 && b.status !== 'DISCARDED' && b.status !== 'APPROVED' && b.origin !== 'MANUAL')
        .sort((a, b) => b.end - a.end)[0]
      if (!prev) throw new Error('No hay una actividad anterior a la que sumar este tiempo. Regístralo como actividad.')
      const base = writes.get(prev.id)?.minutes ?? prev.minutes
      writes.set(prev.id, {
        minutes: base + period.minutes,
        origin: 'ADJUSTED',
        adjustReason: prev.adjustReason || 'Inactividad mantenida en la actividad',
      })
      blockId = prev.id
    } else if (data.resolution === 'ACTIVITY') {
      const ref = doc(collection(db, COL.blocks))
      batch.set(ref, {
        ...emptyBlock(period.userId, period.date),
        clientId: data.clientId,
        process: (data.process || 'ATENCION_CLIENTE') as ProcessKey,
        start: period.start,
        end: period.end,
        minutes: period.minutes,
        minutesMeasured: 0,
        origin: 'MANUAL',
        status: 'PENDING',
        detection: 'MANUAL',
        note: `Fuera de pantalla: ${data.reasonNote || data.reason}`,
      })
      blockId = ref.id
    }
  }
  for (const [id, fields] of writes) batch.update(doc(db, COL.blocks, id), { ...fields, updatedAt: now() })

  batch.update(doc(db, COL.idle, period.id), {
    reason: data.reason,
    reasonNote: data.reasonNote,
    evidence: data.evidence,
    resolution: data.resolution,
    clientId: data.resolution === 'ACTIVITY' ? data.clientId : '',
    process: data.resolution === 'ACTIVITY' ? data.process : '',
    blockId,
    needsReview: outside && !data.evidence,
    updatedAt: now(),
  })
  await batch.commit()
  await audit(actor, 'inactividad', period.id, 'resolver', { reason: period.reason, resolution: period.resolution }, { reason: data.reason, resolution: data.resolution, evidencia: !!data.evidence })
}

export async function deleteBlock(actor: AppUser, block: TrackerBlock): Promise<void> {
  await deleteDoc(doc(db, COL.blocks, block.id))
  await audit(actor, 'bloque', block.id, 'eliminar', { minutes: block.minutes, clientId: block.clientId }, null)
}
