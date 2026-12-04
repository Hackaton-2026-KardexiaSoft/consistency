// Exportación de horas aprobadas al proveedor (RF-ADM-07, IE-03): vista previa y envío.
// Solo bloques APPROVED del mes, con nivel y costo congelados al aprobar la semana (RF-APR).
import type { AppUser, Client } from '../../../models'
import type { TrackerBlock } from '../types'
import type { ApprovedHoursItem, ApprovedHoursPayload, ApprovedHoursReceipt } from './contract'
import { CONTRACT_VERSION } from './contract'
import { normalizeEmail, normalizeRfc } from './mapping'
import type { SyncDeps } from './store'

export interface ExportGroup {
  key: string
  name: string
  detail: string // RFC o correo
  items: number
  minutes: number
  cost: number
}

export interface ExportPreview {
  month: string
  items: ApprovedHoursItem[]
  totals: { items: number; minutes: number; cost: number }
  byClient: ExportGroup[]
  byUser: ExportGroup[]
  warnings: string[]
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function toExportItem(b: TrackerBlock, user: AppUser | undefined, client: Client | undefined): ApprovedHoursItem {
  return {
    blockId: b.id,
    userId: b.userId,
    userEmail: normalizeEmail(user?.email),
    clientId: b.clientId || '',
    clientRfc: b.clientId ? normalizeRfc(client?.rfc) : '',
    date: b.date,
    minutes: b.minutes,
    process: b.process,
    frozenLevel: b.frozenLevel ?? null,
    frozenHourlyCost: b.frozenHourlyCost ?? null,
    frozenCost: b.frozenCost ?? null,
    approvedBy: b.approvedBy || '',
    approvedAt: b.approvedAt ?? null,
  }
}

function group(items: ApprovedHoursItem[], key: (i: ApprovedHoursItem) => string, label: (k: string) => { name: string; detail: string }): ExportGroup[] {
  const out = new Map<string, ExportGroup>()
  for (const i of items) {
    const k = key(i)
    const g = out.get(k) ?? { key: k, ...label(k), items: 0, minutes: 0, cost: 0 }
    g.items += 1
    g.minutes += i.minutes
    g.cost = round2(g.cost + (i.frozenCost ?? 0))
    out.set(k, g)
  }
  return [...out.values()].sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name))
}

export function buildExportPreview(month: string, blocks: TrackerBlock[], users: AppUser[], clients: Client[]): ExportPreview {
  const usersById = new Map(users.map((u) => [u.id, u]))
  const clientsById = new Map(clients.map((c) => [c.id, c]))
  const approved = blocks
    .filter((b) => b.status === 'APPROVED' && b.month === month)
    .sort((a, b) => a.date.localeCompare(b.date) || a.userId.localeCompare(b.userId) || (a.start ?? 0) - (b.start ?? 0) || a.id.localeCompare(b.id))
  const items = approved.map((b) => toExportItem(b, usersById.get(b.userId), clientsById.get(b.clientId)))

  const totals = {
    items: items.length,
    minutes: items.reduce((s, i) => s + i.minutes, 0),
    cost: round2(items.reduce((s, i) => s + (i.frozenCost ?? 0), 0)),
  }
  const byClient = group(
    items,
    (i) => i.clientId,
    (k) => {
      const c = clientsById.get(k)
      return { name: k ? (c?.name ?? `Cliente ${k} (no encontrado)`) : 'Sin cliente (trabajo interno)', detail: k ? normalizeRfc(c?.rfc) : '' }
    }
  )
  const byUser = group(
    items,
    (i) => i.userId,
    (k) => {
      const u = usersById.get(k)
      return { name: u?.name ?? `Usuario ${k} (no encontrado)`, detail: normalizeEmail(u?.email) }
    }
  )

  const warnings: string[] = []
  const internal = items.filter((i) => !i.clientId).length
  if (internal) warnings.push(`${internal} bloque(s) sin cliente (trabajo interno): se envían con clientId vacío.`)
  const noCost = items.filter((i) => i.frozenCost === null).length
  if (noCost) warnings.push(`${noCost} bloque(s) aprobados sin costo congelado: se envían con costo nulo. Revisa los costos por nivel.`)
  const noRfc = byClient.filter((g) => g.key && !g.detail).map((g) => g.name)
  if (noRfc.length) warnings.push(`Clientes sin RFC (el proveedor no podrá cruzarlos): ${noRfc.join(', ')}.`)
  const noEmail = byUser.filter((g) => !g.detail).map((g) => g.name)
  if (noEmail.length) warnings.push(`Colaboradores sin correo: ${noEmail.join(', ')}.`)

  return { month, items, totals, byClient, byUser, warnings }
}

export function buildPayload(preview: ExportPreview, actor: AppUser, sentAt: Date): ApprovedHoursPayload {
  return {
    version: CONTRACT_VERSION,
    periodo: preview.month,
    enviadoEn: sentAt.toISOString(),
    enviadoPor: actor.id,
    registros: preview.items,
    totales: { registros: preview.totals.items, minutos: preview.totals.minutes, costo: preview.totals.cost },
  }
}

export async function loadExportPreview(deps: SyncDeps, month: string): Promise<ExportPreview> {
  const [blocks, users, clients] = await Promise.all([deps.store.listApprovedBlocks(month), deps.store.listUsers(), deps.store.listClients()])
  return buildExportPreview(month, blocks, users, clients)
}

/** Envía exactamente lo que se vio en la vista previa y deja una entrada en la bitácora (también si falla). */
export async function sendApprovedHours(deps: SyncDeps, actor: AppUser, preview: ExportPreview): Promise<ApprovedHoursReceipt> {
  if (!preview.items.length) throw new Error(`No hay horas aprobadas en ${preview.month} para enviar.`)
  const payload = buildPayload(preview, actor, new Date((deps.now ?? Date.now)()))
  const summary = { registros: payload.totales.registros, minutos: payload.totales.minutos, costo: payload.totales.costo }
  let receipt: ApprovedHoursReceipt
  try {
    receipt = await deps.api.postApprovedHours(payload)
  } catch (e) {
    await deps.audit(actor, 'proveedor', preview.month, 'exportar horas aprobadas (falló)', null, { ...summary, error: (e as Error).message })
    throw e
  }
  await deps.audit(actor, 'proveedor', preview.month, 'exportar horas aprobadas', null, {
    ...summary,
    acuse: receipt.acuse,
    nuevos: receipt.nuevos,
    actualizados: receipt.actualizados,
    duplicados: receipt.duplicados,
    rechazados: receipt.rechazados.length,
  })
  return receipt
}
