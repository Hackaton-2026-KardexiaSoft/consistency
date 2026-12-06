// Capa de datos del Time Tracker en Firestore.
// Toda la lógica corre en el navegador (React + Firestore, sin backend propio):
// el motor puro (engine/) decide y aquí solo se lee y escribe.
import { useEffect, useMemo, useState } from 'react'
import {
  collection,
  deleteField,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  QueryConstraint,
  runTransaction,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db } from '../../firebase/config'
import { createFirestoreService } from '../../services/firestoreService'
import type { AppUser, Client } from '../../models'
import type {
  AuditEntry,
  ClassificationRule,
  ClientFee,
  Device,
  IdlePeriod,
  LevelCost,
  TrackerBlock,
  TrackerEvent,
  TrackerParams,
  WeekApproval,
  WorkOrder,
} from './types'
import { DEFAULT_PARAMS } from './types'
import { classifyEvents } from './engine/classify'
import { autoBlockId, consolidate, mergeWithExisting, planIdlePeriods } from './engine/consolidate'
import { feeForMonth, feeHistoryAfterSave } from './engine/costing'
import { monthOf, todayKey } from './engine/dates'
import { retentionCutoff, retentionDue } from './engine/retention'

export const COL = {
  events: 'trackerEvents',
  blocks: 'trackerBlocks',
  idle: 'idlePeriods',
  weeks: 'weekApprovals',
  levelCosts: 'levelCosts',
  rules: 'classificationRules',
  orders: 'workOrders',
  audit: 'auditLog',
  devices: 'devices',
  settings: 'trackerSettings',
  fees: 'clientFees',
} as const

export const eventsService = createFirestoreService<TrackerEvent>(COL.events)
export const blocksService = createFirestoreService<TrackerBlock>(COL.blocks)
export const idleService = createFirestoreService<IdlePeriod>(COL.idle)
export const weeksService = createFirestoreService<WeekApproval>(COL.weeks)
export const levelCostsService = createFirestoreService<LevelCost>(COL.levelCosts)
export const rulesService = createFirestoreService<ClassificationRule>(COL.rules)
export const ordersService = createFirestoreService<WorkOrder>(COL.orders)
export const auditService = createFirestoreService<AuditEntry>(COL.audit)
export const devicesService = createFirestoreService<Device>(COL.devices)

// ===== Suscripción genérica en tiempo real =====
export function useLive<T extends { id: string }>(
  collectionName: string,
  constraints: QueryConstraint[] | null,
  deps: unknown[]
): { items: T[]; loading: boolean; error: string } {
  const [items, setItems] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!constraints) {
      setItems([])
      setLoading(false)
      return
    }
    setLoading(true)
    const q = query(collection(db, collectionName), ...constraints)
    return onSnapshot(
      q,
      (snap) => {
        setItems(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T))
        setLoading(false)
        setError('')
      },
      (err) => {
        console.error(`Error al leer ${collectionName}:`, err)
        setError(err.code === 'permission-denied' ? 'Sin permiso para leer estos datos (revisa las reglas de Firestore).' : 'No se pudieron cargar los datos.')
        setLoading(false)
      }
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { items, loading, error }
}

// ===== Lecturas por equipo (TT-14, RN-13) =====
// Quién puede leer los datos de cada persona: la administradora lee todo con una sola consulta ('ALL');
// los demás, a sí mismos y a su equipo (teamOf), igual que canSee en las reglas.
export function readScope(me: AppUser | null | undefined, team: AppUser[]): string[] | 'ALL' | null {
  if (!me) return null
  if (me.role === 'ADMIN' || me.role === 'SUPERUSER') return 'ALL'
  return [...new Set([me.id, ...team.map((u) => u.id)])]
}

// Las reglas solo dejan al coordinador leer a su equipo y lo comprueban persona por persona, así que la
// consulta tiene que filtrar por userId: se abre una suscripción por integrante y se juntan los resultados.
export function useLiveFor<T extends { id: string }>(
  collectionName: string,
  scope: string[] | 'ALL' | null,
  constraints: QueryConstraint[],
  deps: unknown[]
): { items: T[]; loading: boolean; error: string } {
  const [parts, setParts] = useState<Record<string, T[]>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const scopeKey = scope === null ? null : scope === 'ALL' ? 'ALL' : [...scope].sort().join(',')
  useEffect(() => {
    setParts({})
    setError('')
    if (scope === null || (scope !== 'ALL' && !scope.length)) {
      setLoading(false)
      return
    }
    setLoading(true)
    const keys = scope === 'ALL' ? ['ALL'] : [...new Set(scope)]
    const pending = new Set(keys)
    const done = (key: string) => {
      pending.delete(key)
      if (!pending.size) setLoading(false)
    }
    const unsubs = keys.map((key) =>
      onSnapshot(
        query(collection(db, collectionName), ...(key === 'ALL' ? [] : [where('userId', '==', key)]), ...constraints),
        (snap) => {
          setParts((prev) => ({ ...prev, [key]: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T) }))
          done(key)
        },
        (err) => {
          console.error(`Error al leer ${collectionName}:`, err)
          setError(err.code === 'permission-denied' ? 'Sin permiso para leer estos datos (revisa las reglas de Firestore).' : 'No se pudieron cargar los datos.')
          done(key)
        }
      )
    )
    return () => unsubs.forEach((u) => u())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionName, scopeKey, ...deps])
  const items = useMemo(() => Object.values(parts).flat(), [parts])
  return { items, loading, error }
}

// ===== Parámetros (RF-ADM-05, RF-ADM-10) =====
const paramsRef = () => doc(db, COL.settings, 'params')

export function useParams(): TrackerParams {
  const [params, setParams] = useState<TrackerParams>(DEFAULT_PARAMS)
  useEffect(
    () =>
      onSnapshot(
        paramsRef(),
        (snap) => setParams({ ...DEFAULT_PARAMS, ...(snap.data() as Partial<TrackerParams>) }),
        () => setParams(DEFAULT_PARAMS)
      ),
    []
  )
  return params
}

export async function getParams(): Promise<TrackerParams> {
  try {
    const snap = await getDoc(paramsRef())
    return { ...DEFAULT_PARAMS, ...(snap.data() as Partial<TrackerParams>) }
  } catch {
    return DEFAULT_PARAMS
  }
}

export function validateParams(p: Pick<TrackerParams, 'idleThresholdMin' | 'inheritWindowMin'>): string | null {
  if (!Number.isInteger(p.idleThresholdMin) || p.idleThresholdMin < 3 || p.idleThresholdMin > 10)
    return 'El umbral de inactividad debe estar entre 3 y 10 minutos.'
  if (!Number.isInteger(p.inheritWindowMin) || p.inheritWindowMin < 1 || p.inheritWindowMin > 5)
    return 'La ventana de herencia debe estar entre 1 y 5 minutos.'
  return null
}

export async function saveParams(p: TrackerParams, actor: AppUser): Promise<void> {
  const err = validateParams(p)
  if (err) throw new Error(err)
  const before = await getParams()
  const data = { ...p, updatedAt: Date.now(), updatedBy: actor.id }
  await setDoc(paramsRef(), data)
  await audit(actor, 'parametros', 'params', 'editar', before, data)
}

// ===== Bitácora (RF-ADM-06): solo inserción =====
const short = (v: unknown) => {
  if (v === undefined || v === null || v === '') return ''
  const s = JSON.stringify(v)
  return s.length > 900 ? `${s.slice(0, 900)}…` : s
}

export async function audit(actor: AppUser, entity: string, entityId: string, action: string, before: unknown, after: unknown): Promise<void> {
  try {
    await auditService.create({
      entity,
      entityId,
      action,
      before: short(before),
      after: short(after),
      userId: actor.id,
      userName: actor.name,
      at: Date.now(),
    })
  } catch (err) {
    console.warn('No se pudo registrar en bitácora:', err)
  }
}

// ===== Retención de eventos crudos (RNF-10) =====
// Sin servidor no hay tarea programada: la primera sesión de administración del día
// borra los eventos con más de 90 días. Bloques, inactividad y aprobaciones se conservan.
export interface RetentionRun {
  lastRunDay: string
  lastRunAt: number
  lastCutoff: string
  lastDeleted: number
  runBy: string
}

const retentionRef = () => doc(db, COL.settings, 'retention')
const PURGE_PAGE = 400

export function useRetentionRun(): RetentionRun | null {
  const [run, setRun] = useState<RetentionRun | null>(null)
  useEffect(
    () =>
      onSnapshot(
        retentionRef(),
        (snap) => setRun(snap.exists() ? (snap.data() as RetentionRun) : null),
        () => setRun(null)
      ),
    []
  )
  return run
}

export async function countExpiredEvents(today = todayKey()): Promise<number> {
  const snap = await getCountFromServer(query(collection(db, COL.events), where('date', '<', retentionCutoff(today))))
  return snap.data().count
}

export async function purgeRawEvents(actor: AppUser, today = todayKey()): Promise<number> {
  const cutoff = retentionCutoff(today)
  let deleted = 0
  for (;;) {
    const snap = await getDocs(query(collection(db, COL.events), where('date', '<', cutoff), limit(PURGE_PAGE)))
    if (snap.empty) break
    const batch = writeBatch(db)
    snap.docs.forEach((d) => batch.delete(d.ref))
    await batch.commit()
    deleted += snap.size
    if (snap.size < PURGE_PAGE) break
  }
  const run: RetentionRun = { lastRunDay: today, lastRunAt: Date.now(), lastCutoff: cutoff, lastDeleted: deleted, runBy: actor.id }
  await setDoc(retentionRef(), run)
  if (deleted > 0) await audit(actor, 'eventos', 'retencion', 'purgar', { anterioresA: cutoff }, { borrados: deleted })
  return deleted
}

let dailyRetention: Promise<void> | null = null

export function runDailyRetention(actor: AppUser): Promise<void> {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPERUSER') return Promise.resolve()
  if (!dailyRetention) {
    dailyRetention = (async () => {
      const today = todayKey()
      const snap = await getDoc(retentionRef())
      if (!retentionDue(snap.exists() ? (snap.data() as RetentionRun).lastRunDay : null, today)) return
      await purgeRawEvents(actor, today)
    })().finally(() => {
      dailyRetention = null
    })
  }
  return dailyRetention
}

// ===== Igualas (RF-COB-01): solo administración (PRIV-05) =====
// clients lo leen todos los contadores; la iguala, el paquete, la tarifa de extras y el ajuste anual
// viven aparte en clientFees/{clientId}, que solo lee y escribe la administradora.
export const FEE_FIELDS = ['monthlyFee', 'feePackage', 'extraHourlyRate', 'annualAdjustment'] as const
export type FeeData = Pick<ClientFee, 'monthlyFee' | 'feePackage' | 'extraHourlyRate' | 'annualAdjustment'>

export function useClientFees(enabled: boolean): { fees: Map<string, ClientFee>; error: string } {
  const q = useLive<ClientFee>(COL.fees, enabled ? [] : null, [enabled])
  const fees = useMemo(() => new Map(q.items.map((f) => [f.id, f])), [q.items])
  return { fees, error: q.error }
}

// El cliente con su iguala, para el margen y la configuración. Con mes (YYYY-MM), la iguala y la tarifa de extras
// que rigieron ese mes según el historial (feeForMonth); sin mes, las vigentes. Sin documento en clientFees se usa
// lo que tenga el cliente (datos anteriores a esta separación, que migrateClientFees mueve).
export function withFees(clients: Client[], fees: Map<string, ClientFee>, month?: string): Client[] {
  return clients.map((c) => {
    const f = fees.get(c.id)
    if (!f) return c
    const { monthlyFee, extraHourlyRate } = month ? feeForMonth(f, month) : f
    return { ...c, monthlyFee, feePackage: f.feePackage, extraHourlyRate, annualAdjustment: f.annualAdjustment }
  })
}

export function feeDoc(data: Partial<FeeData>, actor: AppUser): Omit<ClientFee, 'id'> {
  return {
    monthlyFee: data.monthlyFee ?? 0,
    feePackage: data.feePackage ?? '',
    extraHourlyRate: data.extraHourlyRate ?? 0,
    annualAdjustment: data.annualAdjustment ?? '',
    updatedAt: Date.now(),
    updatedBy: actor.id,
  }
}

// Quita del cliente los campos de iguala (los lee cualquier contador).
export const clearClientFeeFields = () => Object.fromEntries(FEE_FIELDS.map((k) => [k, deleteField()]))

// Guarda la iguala aparte y la borra del cliente en la misma transacción. Si cambian la iguala o la tarifa de
// extras, los valores anteriores pasan al historial (feeHistoryAfterSave) para que los meses cerrados no cambien.
// Sin documento en clientFees, los anteriores son los que tenga el cliente (datos viejos) o 0: sin iguala.
export async function saveClientFee(actor: AppUser, clientId: string, data: FeeData): Promise<void> {
  const feeRef = doc(db, COL.fees, clientId)
  const clientRef = doc(db, 'clients', clientId)
  await runTransaction(db, async (tx) => {
    const feeSnap = await tx.get(feeRef)
    const clientSnap = await tx.get(clientRef)
    const legacy = (clientSnap.data() ?? {}) as Partial<FeeData>
    const prev = feeSnap.exists()
      ? (feeSnap.data() as Omit<ClientFee, 'id'>)
      : { monthlyFee: legacy.monthlyFee ?? 0, extraHourlyRate: legacy.extraHourlyRate ?? 0 }
    const history = feeHistoryAfterSave(prev, data, monthOf(todayKey()), actor.id, Date.now())
    tx.set(feeRef, history.length ? { ...feeDoc(data, actor), history } : feeDoc(data, actor))
    tx.update(clientRef, clearClientFeeFields())
  })
}

// Mueve a clientFees las igualas que quedaron guardadas en clients (datos de prueba anteriores).
export async function migrateClientFees(actor: AppUser): Promise<number> {
  const [clientsSnap, feesSnap] = await Promise.all([getDocs(collection(db, 'clients')), getDocs(collection(db, COL.fees))])
  const have = new Set(feesSnap.docs.map((d) => d.id))
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = []
  let moved = 0
  for (const d of clientsSnap.docs) {
    const c = d.data() as Partial<FeeData>
    if (!FEE_FIELDS.some((k) => c[k] !== undefined)) continue
    moved += 1
    if (!have.has(d.id)) ops.push((b) => b.set(doc(db, COL.fees, d.id), feeDoc(c, actor)))
    ops.push((b) => b.update(d.ref, clearClientFeeFields()))
  }
  if (!ops.length) return 0
  await commitInChunks(ops)
  await audit(actor, 'igualas', 'clientFees', 'separar de clientes', null, { clientes: moved })
  return moved
}

let adminMaintenance: Promise<void> | null = null

// Tareas de la primera sesión de administración: retención diaria (RNF-10) e igualas fuera de clients.
export function runAdminMaintenance(actor: AppUser): Promise<void> {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPERUSER') return Promise.resolve()
  if (!adminMaintenance) {
    adminMaintenance = Promise.allSettled([runDailyRetention(actor), migrateClientFees(actor)]).then((results) => {
      results.forEach((r) => r.status === 'rejected' && console.warn('Mantenimiento del tracker:', r.reason))
    })
  }
  return adminMaintenance
}

// ===== Procesar el día: clasificar, englobar y detectar inactividad (CU-02) =====
export interface ProcessResult {
  events: number
  created: number
  updated: number
  idle: number
}

type ProcessCtx = { clients: Client[]; rules: ClassificationRule[]; orders: WorkOrder[]; params: TrackerParams }

// Una pestaña a la vez por persona y día: con la bandeja abierta en dos pestañas, las dos procesaban
// los mismos eventos nuevos y duplicaban los bloques. La que espera vuelve a leer y ya no encuentra nada.
export async function processDay(userId: string, date: string, ctx: ProcessCtx): Promise<ProcessResult> {
  const run = () => processDayNow(userId, date, ctx)
  return typeof navigator !== 'undefined' && navigator.locks ? await navigator.locks.request(`processDay:${userId}:${date}`, run) : run()
}

async function processDayNow(userId: string, date: string, ctx: ProcessCtx): Promise<ProcessResult> {
  const [evSnap, blSnap, idSnap] = await Promise.all([
    getDocs(query(collection(db, COL.events), where('userId', '==', userId), where('date', '==', date))),
    getDocs(query(collection(db, COL.blocks), where('userId', '==', userId), where('date', '==', date))),
    getDocs(query(collection(db, COL.idle), where('userId', '==', userId), where('date', '==', date))),
  ])
  const events = evSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as TrackerEvent)
  const blocks = blSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as TrackerBlock)
  const savedIdle = idSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as IdlePeriod)

  const used = new Set(blocks.flatMap((b) => b.eventIds))
  const fresh = events.filter((e) => !used.has(e.id))

  const classified = classifyEvents(fresh, {
    userId,
    clients: ctx.clients,
    rules: ctx.rules.filter((r) => r.active),
    orders: ctx.orders.filter((o) => !o.assignedUserId || o.assignedUserId === userId),
    inheritWindowMin: ctx.params.inheritWindowMin,
    excludedApps: ctx.params.excludedApps,
    excludedDomains: ctx.params.excludedDomains,
  })
  const newBlocks = consolidate(classified, userId)
  const plan = mergeWithExisting(newBlocks, blocks, Date.now(), events)
  // Une los trozos IDLE del agente antes del umbral; alarga los periodos pendientes que siguieron creciendo.
  const idle = planIdlePeriods(fresh, savedIdle, userId, ctx.params.idleThresholdMin)

  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = []
  for (const nb of plan.create) ops.push((b) => b.set(doc(db, COL.blocks, autoBlockId(nb)), nb))
  for (const up of plan.update) ops.push((b) => b.update(doc(db, COL.blocks, up.id), up.data))
  for (const p of idle.create) {
    const { id, ...data } = p
    ops.push((b) => b.set(doc(db, COL.idle, id), data))
  }
  const now = Date.now()
  for (const x of idle.extend) ops.push((b) => b.update(doc(db, COL.idle, x.id), { end: x.end, minutes: x.minutes, updatedAt: now }))
  await commitInChunks(ops)
  // Solo cuentan los eventos que quedaron en un bloque: los IDLE, los excluidos y los sueltos de menos
  // de un minuto nunca forman uno y se volvían a contar como nuevos en cada proceso.
  const placed = newBlocks.reduce((s, b) => s + b.eventIds.length, 0)
  return { events: placed, created: plan.create.length, updated: plan.update.length, idle: idle.create.length + idle.extend.length }
}

export async function commitInChunks(ops: ((b: ReturnType<typeof writeBatch>) => void)[], size = 400): Promise<void> {
  for (let i = 0; i < ops.length; i += size) {
    const batch = writeBatch(db)
    ops.slice(i, i + size).forEach((op) => op(batch))
    await batch.commit()
  }
}

// Usuarios visibles para el coordinador: su equipo, o todos los contadores si no hay equipo definido.
// RN-13: el coordinador revisa a quienes tiene asignados y a los contadores que aún no tienen coordinador
// (igual que canReview en firestore.rules); la administradora revisa a todos. Nadie se revisa a sí mismo.
export function teamOf(users: AppUser[], me: AppUser): AppUser[] {
  const active = users.filter((u) => u.active && u.id !== me.id)
  if (me.role === 'ADMIN' || me.role === 'SUPERUSER') return active.filter((u) => u.role === 'OPERATOR' || u.role === 'SUPERVISOR')
  return active.filter((u) => u.coordinatorId === me.id || (u.role === 'OPERATOR' && !u.coordinatorId))
}

export function useDoc<T>(collectionName: string, id: string | null): T | null {
  const [item, setItem] = useState<T | null>(null)
  useEffect(() => {
    if (!id) return
    return onSnapshot(doc(db, collectionName, id), (s) => setItem(s.exists() ? ({ id: s.id, ...s.data() } as T) : null), () => setItem(null))
  }, [collectionName, id])
  return item
}
