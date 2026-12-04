// Importación del catálogo maestro desde el proveedor (RF-ADM-07, CU-13).
// Clientes: upsert por RFC normalizado, sin duplicar; la iguala va a clientFees/{clientId}, no a clients.
// Colaboradores: se actualizan por correo y no se crean cuentas.
// plan*() es puro y sirve de vista previa; import*() vuelve a leer todo, escribe y deja la bitácora.
import type { AppUser, Client } from '../../../models'
import type { ClientFields, UserFields } from './mapping'
import { CLIENT_IMPORT_FIELDS, FEE_IMPORT_FIELDS, mapProviderClient, mapProviderCollaborator, normalizeEmail, normalizeName, normalizeRfc, USER_IMPORT_FIELDS } from './mapping'
import type { ClientFee, ClientFeeHistory } from '../types'
import { feeHistoryAfterSave } from '../engine/costing'
import { monthOf, toDateKey } from '../engine/dates'
import type { SyncDeps } from './store'

export interface FieldChange {
  field: string
  before: unknown
  after: unknown
}

/** Igualdad para decidir si hay cambio; los arreglos se comparan como conjuntos. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = (Array.isArray(a) ? a : []).map(String).sort()
    const y = (Array.isArray(b) ? b : []).map(String).sort()
    return x.length === y.length && x.every((v, i) => v === y[i])
  }
  return (a ?? null) === (b ?? null)
}

function groupBy<T>(list: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const x of list) {
    const k = key(x)
    if (!k) continue
    out.set(k, [...(out.get(k) ?? []), x])
  }
  return out
}

function diff<F extends string>(fields: readonly F[], next: Partial<Record<F, unknown>>, current: Partial<Record<F, unknown>> | null) {
  const changes: FieldChange[] = []
  const data: Partial<Record<F, unknown>> = {}
  for (const field of fields) {
    const after = next[field]
    if (after === undefined) continue // el proveedor no lo manda: no se toca
    const before = current ? current[field] : undefined
    if (current && sameValue(before, after)) continue
    changes.push({ field, before, after })
    data[field] = after
  }
  return { changes, data }
}

// ===== Clientes =====
export type ClientAction = 'create' | 'update' | 'unchanged' | 'conflict' | 'invalid'
export type MatchKind = 'RFC' | 'NAME' | 'LINK' | ''

export interface ClientCandidate {
  id: string
  name: string
  rfc: string
}

/** Decisión de la administradora sobre un conflicto, por RFC del proveedor. */
export type ClientResolution = { kind: 'link'; clientId: string } | { kind: 'create' }

export interface ClientPlanItem {
  action: ClientAction
  label: string
  rfc: string
  clientId: string // existente, nuevo o ''
  matchedBy: MatchKind
  changes: FieldChange[]
  data: Partial<Omit<Client, 'id'>> // lo que se escribirá en clients (sin fechas)
  fee: Partial<Omit<ClientFee, 'id'>> | null // lo que se escribirá en clientFees/{clientId} (sin quién ni cuándo)
  feeBefore: { monthlyFee: number; extraHourlyRate: number; history?: ClientFeeHistory[] } | null // iguala vigente antes, para el historial
  reason: string
  warnings: string[]
  candidates: ClientCandidate[] // posibles coincidencias de un conflicto
}

export interface ClientImportPlan {
  items: ClientPlanItem[]
  counts: Record<ClientAction, number>
  feeError: string // si no se pudo leer clientFees: la iguala no se importa esta vez
}

/** Igualas actuales (clientFees). Si no se pudieron leer, error dice por qué y la iguala no se toca. */
export interface FeeSnapshot {
  fees: ClientFee[]
  error: string
}

const CLIENT_ACTIONS: ClientAction[] = ['create', 'update', 'unchanged', 'conflict', 'invalid']

/** Id de un cliente nuevo: prov-RFC (determinista, así un doble clic no crea dos). */
export function newClientId(rfc: string, used: Set<string>): string {
  const base = `prov-${rfc}`
  let id = base
  for (let k = 2; used.has(id); k++) id = `${base}-${k}`
  used.add(id)
  return id
}

const candidate = (c: Client): ClientCandidate => ({ id: c.id, name: c.name, rfc: normalizeRfc(c.rfc) })

/** Honorarios que un cliente aún trae en clients, de antes de separarlos (migrateClientFees de data.ts los mueve). */
function legacyFee(c: Client): Partial<Omit<ClientFee, 'id'>> | null {
  const { monthlyFee, feePackage, extraHourlyRate, annualAdjustment } = c
  const legacy = { monthlyFee, feePackage, extraHourlyRate, annualAdjustment }
  return Object.values(legacy).some((v) => v !== undefined) ? legacy : null
}

export function planClientImport(
  raw: unknown[],
  existing: Client[],
  resolutions: Record<string, ClientResolution> = {},
  fees: FeeSnapshot = { fees: [], error: '' }
): ClientImportPlan {
  const feesById = new Map(fees.fees.map((f) => [f.id, f]))
  // La iguala vigente es la de clientFees y, sin documento, la que el cliente aún traiga en clients (como withFees de data.ts).
  // Con documento solo cambia la iguala (merge). Sin documento se crea completo, como feeDoc() de data.ts.
  const feeDiff = (f: ClientFields, clientId: string, client: Client | null) => {
    if (fees.error) return { changes: [] as FieldChange[], fee: null, feeBefore: null }
    const saved = feesById.get(clientId)
    const legacy = client ? legacyFee(client) : null
    const { changes, data } = diff(FEE_IMPORT_FIELDS, f, saved ?? legacy)
    if (!changes.length) return { changes, fee: null, feeBefore: null }
    const next = data as Partial<Omit<ClientFee, 'id'>>
    const fee: Partial<Omit<ClientFee, 'id'>> = saved
      ? next
      : { feePackage: legacy?.feePackage ?? '', extraHourlyRate: legacy?.extraHourlyRate ?? 0, annualAdjustment: legacy?.annualAdjustment ?? '', ...next }
    const base = saved ?? legacy
    const feeBefore = { monthlyFee: base?.monthlyFee ?? 0, extraHourlyRate: base?.extraHourlyRate ?? 0, history: saved?.history }
    return { changes, fee, feeBefore }
  }
  const byRfc = groupBy(existing, (c) => normalizeRfc(c.rfc))
  const byName = groupBy(existing, (c) => normalizeName(c.name))
  const usedIds = new Set(existing.map((c) => c.id))
  const seen = new Set<string>()
  const claimed = new Set<string>() // clientes ya tomados por otro registro del proveedor
  const items: ClientPlanItem[] = []

  for (const r of raw) {
    const m = mapProviderClient(r)
    const blank = { clientId: '', matchedBy: '' as MatchKind, changes: [], data: {}, fee: null, feeBefore: null, reason: '', warnings: [] as string[], candidates: [] as ClientCandidate[] }
    if (!m.ok) {
      items.push({ ...blank, action: 'invalid', label: m.label, rfc: normalizeRfc((r as { rfc?: unknown } | null)?.rfc), reason: m.error })
      continue
    }
    const f: ClientFields = m.value
    const base = { ...blank, label: f.name, rfc: f.rfc, warnings: m.warnings }
    if (seen.has(f.rfc)) {
      items.push({ ...base, action: 'invalid', reason: 'RFC repetido en el catálogo del proveedor; se importa solo el primero' })
      continue
    }
    seen.add(f.rfc)

    let target: Client | undefined
    let matchedBy: MatchKind = ''
    const sameRfc = byRfc.get(f.rfc) ?? []
    if (sameRfc.length > 1) {
      items.push({ ...base, action: 'conflict', reason: `${sameRfc.length} clientes de la plataforma tienen este RFC; corrígelo en Configuración del tracker → Clientes` })
      continue
    }
    if (sameRfc.length === 1) {
      target = sameRfc[0]
      matchedBy = 'RFC'
    } else {
      // Sin RFC en la plataforma: se busca por razón social para no duplicar (p. ej., clientes capturados antes del RFC).
      const candidates = (byName.get(normalizeName(f.name)) ?? []).filter((c) => !claimed.has(c.id))
      const res = resolutions[f.rfc]
      if (res?.kind === 'link') {
        target = candidates.find((c) => c.id === res.clientId)
        matchedBy = 'LINK'
        if (!target) {
          items.push({ ...base, action: 'conflict', reason: 'La vinculación elegida ya no es válida; revisa la lista otra vez', candidates: candidates.map(candidate) })
          continue
        }
      } else if (res?.kind !== 'create' && candidates.length) {
        if (candidates.length === 1 && !normalizeRfc(candidates[0].rfc)) {
          target = candidates[0]
          matchedBy = 'NAME'
        } else {
          const reason =
            candidates.length === 1
              ? `Ya existe «${candidates[0].name}» con RFC ${normalizeRfc(candidates[0].rfc)}; elige si es el mismo cliente o uno nuevo`
              : `Hay ${candidates.length} clientes con esta razón social; elige cuál es o crea uno nuevo`
          items.push({ ...base, action: 'conflict', reason, candidates: candidates.map(candidate) })
          continue
        }
      }
    }

    if (target) {
      if (claimed.has(target.id)) {
        items.push({ ...base, action: 'conflict', reason: `«${target.name}» ya quedó vinculado con otro registro del proveedor` })
        continue
      }
      claimed.add(target.id)
      const { changes, data } = diff(CLIENT_IMPORT_FIELDS, f, target)
      const fee = feeDiff(f, target.id, target)
      const all = [...changes, ...fee.changes]
      items.push({
        ...base,
        action: all.length ? 'update' : 'unchanged',
        clientId: target.id,
        matchedBy,
        changes: all,
        data: data as Partial<Omit<Client, 'id'>>,
        fee: fee.fee,
        feeBefore: fee.feeBefore,
      })
      continue
    }

    const { changes, data } = diff(CLIENT_IMPORT_FIELDS, f, null)
    const full: Partial<Omit<Client, 'id'>> = { status: 'ACTIVE', email: '', phone: '', ...(data as Partial<Omit<Client, 'id'>>) }
    const clientId = newClientId(f.rfc, usedIds)
    const fee = feeDiff(f, clientId, null)
    items.push({ ...base, action: 'create', clientId, changes: [...changes, ...fee.changes], data: full, fee: fee.fee, feeBefore: fee.feeBefore })
  }

  const counts = Object.fromEntries(CLIENT_ACTIONS.map((a) => [a, items.filter((i) => i.action === a).length])) as Record<ClientAction, number>
  return { items, counts, feeError: fees.error }
}

function clientSummary(plan: ClientImportPlan) {
  const rfcs = (a: ClientAction) => plan.items.filter((i) => i.action === a).map((i) => i.rfc)
  return {
    creados: plan.counts.create,
    actualizados: plan.counts.update,
    sinCambios: plan.counts.unchanged,
    conflictos: plan.counts.conflict,
    invalidos: plan.counts.invalid,
    rfcCreados: rfcs('create'),
    rfcActualizados: rfcs('update'),
    igualas: plan.items.filter((i) => i.fee).length,
    ...(plan.feeError ? { igualaOmitida: plan.feeError } : {}),
  }
}

/** Lee clientFees. Si las reglas no lo dejan leer, los clientes se importan igual y la iguala se omite con aviso. */
export async function readClientFees(deps: SyncDeps): Promise<FeeSnapshot> {
  try {
    return { fees: await deps.store.listClientFees(), error: '' }
  } catch (e) {
    return { fees: [], error: `No se pudo leer clientFees (${(e as Error).message}); la iguala no se importa esta vez.` }
  }
}

export async function previewClientImport(deps: SyncDeps, resolutions: Record<string, ClientResolution> = {}): Promise<ClientImportPlan> {
  const [raw, existing, fees] = await Promise.all([deps.api.getClients(), deps.store.listClients(), readClientFees(deps)])
  return planClientImport(raw, existing, resolutions, fees)
}

/** Vuelve a leer proveedor y plataforma, aplica el plan y deja una entrada en la bitácora (también si falla). */
export async function importClients(deps: SyncDeps, actor: AppUser, resolutions: Record<string, ClientResolution> = {}): Promise<ClientImportPlan> {
  let plan: ClientImportPlan | null = null
  try {
    plan = await previewClientImport(deps, resolutions)
    const now = (deps.now ?? Date.now)()
    const creates = plan.items.filter((i) => i.action === 'create').map((i) => ({ id: i.clientId, data: { ...i.data, createdAt: now, updatedAt: now } as Omit<Client, 'id'> }))
    const updates = plan.items.filter((i) => i.action === 'update' && Object.keys(i.data).length).map((i) => ({ id: i.clientId, data: { ...i.data, updatedAt: now } }))
    // Si cambia la iguala, la anterior pasa al historial (como saveClientFee) para que los meses cerrados no cambien.
    const month = monthOf(toDateKey(now))
    const fees = plan.items.flatMap((i) => {
      if (!i.fee) return []
      const prev = i.feeBefore
      const next = { monthlyFee: i.fee.monthlyFee ?? prev?.monthlyFee ?? 0, extraHourlyRate: i.fee.extraHourlyRate ?? prev?.extraHourlyRate ?? 0 }
      const history = prev ? feeHistoryAfterSave(prev, next, month, actor.id, now) : []
      const withHistory = history.length && history !== prev?.history ? { history } : {}
      return [{ id: i.clientId, data: { ...i.fee, ...withHistory, updatedAt: now, updatedBy: actor.id } }]
    })
    if (creates.length || updates.length) await deps.store.writeClients(creates, updates)
    // La iguala va después de los clientes: así una regla de clientFees que pida que el cliente exista acepta también a los nuevos.
    if (fees.length) {
      try {
        await deps.store.writeClientFees(fees)
      } catch (e) {
        throw new Error(`Los clientes se guardaron, pero Firestore no dejó escribir la iguala en clientFees: ${(e as Error).message}`)
      }
    }
  } catch (e) {
    await deps.audit(actor, 'proveedor', 'clientes', 'importar clientes (falló)', null, { error: (e as Error).message, ...(plan ? clientSummary(plan) : {}) })
    throw e
  }
  await deps.audit(actor, 'proveedor', 'clientes', 'importar clientes', null, clientSummary(plan))
  return plan
}

// ===== Colaboradores =====
export type UserAction = 'update' | 'unchanged' | 'missing' | 'forbidden' | 'conflict' | 'invalid' | 'skipped'

export interface UserPlanItem {
  action: UserAction
  label: string
  email: string
  userId: string
  changes: FieldChange[]
  data: Partial<Omit<AppUser, 'id'>>
  reason: string
  warnings: string[]
  provider: UserFields | null // datos del proveedor, para la lista de «por dar de alta»
}

export interface UserImportPlan {
  items: UserPlanItem[]
  counts: Record<UserAction, number>
}

const USER_ACTIONS: UserAction[] = ['update', 'unchanged', 'missing', 'forbidden', 'conflict', 'invalid', 'skipped']

export function planUserImport(raw: unknown[], users: AppUser[], actor: AppUser): UserImportPlan {
  const byEmail = groupBy(users, (u) => normalizeEmail(u.email))
  const seen = new Set<string>()
  const items: UserPlanItem[] = []

  for (const r of raw) {
    const m = mapProviderCollaborator(r)
    const blank = { userId: '', changes: [], data: {}, reason: '', warnings: [] as string[], provider: null }
    if (!m.ok) {
      items.push({ ...blank, action: 'invalid', label: m.label, email: normalizeEmail((r as { correo?: unknown } | null)?.correo), reason: m.error })
      continue
    }
    const { email, fields, activeInProvider } = m.value
    const base = { ...blank, label: fields.name, email, warnings: [...m.warnings], provider: fields }
    if (seen.has(email)) {
      items.push({ ...base, action: 'invalid', reason: 'Correo repetido en el catálogo del proveedor; se toma solo el primero' })
      continue
    }
    seen.add(email)

    const matches = byEmail.get(email) ?? []
    if (matches.length > 1) {
      items.push({ ...base, action: 'conflict', reason: `${matches.length} usuarios de la plataforma tienen este correo` })
      continue
    }
    if (!matches.length) {
      items.push(
        activeInProvider
          ? { ...base, action: 'missing', reason: 'Por dar de alta: la cuenta se crea en Usuarios; después vuelve a importar para completar sus datos' }
          : { ...base, action: 'skipped', reason: 'Baja en el proveedor y sin cuenta en la plataforma' }
      )
      continue
    }
    const user = matches[0]
    if (actor.role === 'ADMIN' && user.role === 'SUPERUSER') {
      items.push({ ...base, action: 'forbidden', userId: user.id, reason: 'Solo un superusuario puede editar a otro superusuario' })
      continue
    }
    if (!activeInProvider && user.active) base.warnings.push('Baja en el proveedor: si ya no colabora, desactívalo en Usuarios')
    const { changes, data } = diff(USER_IMPORT_FIELDS, fields, user)
    items.push({ ...base, action: changes.length ? 'update' : 'unchanged', userId: user.id, changes, data: data as Partial<Omit<AppUser, 'id'>> })
  }

  const counts = Object.fromEntries(USER_ACTIONS.map((a) => [a, items.filter((i) => i.action === a).length])) as Record<UserAction, number>
  return { items, counts }
}

function userSummary(plan: UserImportPlan) {
  return {
    actualizados: plan.counts.update,
    sinCambios: plan.counts.unchanged,
    porDarDeAlta: plan.items.filter((i) => i.action === 'missing').map((i) => i.email),
    sinPermiso: plan.counts.forbidden,
    conflictos: plan.counts.conflict,
    invalidos: plan.counts.invalid,
  }
}

export async function previewUserImport(deps: SyncDeps, actor: AppUser): Promise<UserImportPlan> {
  const [raw, users] = await Promise.all([deps.api.getCollaborators(), deps.store.listUsers()])
  return planUserImport(raw, users, actor)
}

export async function importUsers(deps: SyncDeps, actor: AppUser): Promise<UserImportPlan> {
  let plan: UserImportPlan | null = null
  try {
    plan = await previewUserImport(deps, actor)
    const updates = plan.items.filter((i) => i.action === 'update').map((i) => ({ id: i.userId, data: i.data }))
    if (updates.length) await deps.store.writeUsers(updates)
  } catch (e) {
    await deps.audit(actor, 'proveedor', 'colaboradores', 'importar colaboradores (falló)', null, { error: (e as Error).message, ...(plan ? userSummary(plan) : {}) })
    throw e
  }
  await deps.audit(actor, 'proveedor', 'colaboradores', 'importar colaboradores', null, userSummary(plan))
  return plan
}
