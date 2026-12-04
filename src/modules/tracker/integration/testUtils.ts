// Dobles de prueba de la sincronización con el proveedor. Solo los usan las pruebas (*.test.ts).
import type { AppUser, Client } from '../../../models'
import type { TrackerBlock } from '../types'
import type { ApprovedHoursPayload, ApprovedHoursReceipt } from './contract'
import type { ProviderApi } from './providerClient'
import type { AuditFn, CatalogStore, ClientCreate, DocUpdate } from './store'

export const client = (id: string, extra: Partial<Client> = {}): Client => ({
  id,
  name: `Cliente ${id}`,
  type: 'LEGAL_ENTITY',
  status: 'ACTIVE',
  email: '',
  phone: '',
  createdAt: 1,
  ...extra,
})

export const user = (id: string, extra: Partial<AppUser> = {}): AppUser => ({
  id,
  name: `Usuario ${id}`,
  email: `${id}@demo.test`,
  role: 'OPERATOR',
  active: true,
  createdAt: 1,
  ...extra,
})

export const block = (id: string, extra: Partial<TrackerBlock> = {}): TrackerBlock => ({
  id,
  userId: 'u1',
  date: '2026-11-03',
  weekKey: '2026-11-02',
  month: '2026-11',
  clientId: 'c1',
  process: 'CONTABILIDAD',
  orderId: '',
  start: 1,
  end: 2,
  minutesMeasured: 60,
  minutes: 60,
  origin: 'AUTO',
  adjustReason: '',
  status: 'APPROVED',
  detection: 'PATH',
  tools: [],
  eventIds: [],
  note: '',
  isRework: false,
  reworkCause: '',
  isExtra: false,
  returnComment: '',
  frozenLevel: 3,
  frozenHourlyCost: 320,
  frozenCost: 320,
  approvedBy: 'sup1',
  approvedAt: 1796400000000,
  createdAt: 1,
  updatedAt: 1,
  ...extra,
})

/** Almacén en memoria con la misma semántica que Firestore: set() en altas y update() en cambios. */
export class MemoryStore implements CatalogStore {
  clients = new Map<string, Client>()
  users = new Map<string, AppUser>()
  writes = 0

  constructor(
    clients: Client[] = [],
    users: AppUser[] = [],
    public blocks: TrackerBlock[] = []
  ) {
    clients.forEach((c) => this.clients.set(c.id, { ...c }))
    users.forEach((u) => this.users.set(u.id, { ...u }))
  }

  async listClients() {
    return [...this.clients.values()].map((c) => ({ ...c }))
  }

  async listUsers() {
    return [...this.users.values()].map((u) => ({ ...u }))
  }

  async listApprovedBlocks(month: string) {
    return this.blocks.filter((b) => b.month === month && b.status === 'APPROVED')
  }

  async writeClients(creates: ClientCreate[], updates: DocUpdate<Client>[]) {
    this.writes += 1
    for (const c of creates) this.clients.set(c.id, { id: c.id, ...c.data })
    for (const u of updates) {
      const current = this.clients.get(u.id)
      if (!current) throw new Error(`No existe el cliente ${u.id}`)
      this.clients.set(u.id, { ...current, ...u.data })
    }
  }

  async writeUsers(updates: DocUpdate<AppUser>[]) {
    this.writes += 1
    for (const u of updates) {
      const current = this.users.get(u.id)
      if (!current) throw new Error(`No existe el usuario ${u.id}`)
      this.users.set(u.id, { ...current, ...u.data })
    }
  }
}

export interface FakeApi extends ProviderApi {
  sent: ApprovedHoursPayload[]
  catalog: { clients: unknown[]; collaborators: unknown[] }
}

export function fakeApi(clients: unknown[] = [], collaborators: unknown[] = []): FakeApi {
  const sent: ApprovedHoursPayload[] = []
  const catalog = { clients, collaborators }
  return {
    baseUrl: 'http://proveedor.test/v1',
    sent,
    catalog,
    async ping() {
      return '1.0.0'
    },
    async getClients() {
      return structuredClone(catalog.clients)
    },
    async getCollaborators() {
      return structuredClone(catalog.collaborators)
    },
    async postApprovedHours(payload): Promise<ApprovedHoursReceipt> {
      sent.push(payload)
      const n = payload.registros.length
      return { version: '1.0', acuse: `ACU-${payload.periodo}-0001`, periodo: payload.periodo, recibidos: n, nuevos: n, actualizados: 0, duplicados: 0, rechazados: [] }
    },
  }
}

export interface AuditCall {
  actorId: string
  entity: string
  entityId: string
  action: string
  after: unknown
}

export function recordingAudit(): AuditFn & { calls: AuditCall[] } {
  const calls: AuditCall[] = []
  const fn = (async (actor, entity, entityId, action, _before, after) => {
    calls.push({ actorId: actor.id, entity, entityId, action, after })
  }) as AuditFn & { calls: AuditCall[] }
  fn.calls = calls
  return fn
}
