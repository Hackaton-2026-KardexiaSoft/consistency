// Lo que la sincronización necesita leer y escribir, separado de Firestore para poder probarlo.
// La implementación real está en firestoreStore.ts; las pruebas usan una en memoria.
import type { AppUser, Client } from '../../../models'
import type { ClientFee, TrackerBlock } from '../types'
import type { ProviderApi } from './providerClient'

export interface ClientCreate {
  id: string
  data: Omit<Client, 'id'>
}

export interface DocUpdate<T> {
  id: string
  data: Partial<T>
}

export interface CatalogStore {
  listClients(): Promise<Client[]>
  listClientFees(): Promise<ClientFee[]>
  listUsers(): Promise<AppUser[]>
  /** Bloques con status APPROVED del mes (YYYY-MM). */
  listApprovedBlocks(month: string): Promise<TrackerBlock[]>
  writeClients(creates: ClientCreate[], updates: DocUpdate<Client>[]): Promise<void>
  /** Escribe con merge en clientFees/{id} (ClientFee de types.ts: solo ADMIN y SUPERUSER). */
  writeClientFees(fees: DocUpdate<ClientFee>[]): Promise<void>
  /** Solo actualiza perfiles existentes: la importación nunca crea cuentas. */
  writeUsers(updates: DocUpdate<AppUser>[]): Promise<void>
}

/** Misma firma que audit() de data.ts (RF-ADM-06). */
export type AuditFn = (actor: AppUser, entity: string, entityId: string, action: string, before: unknown, after: unknown) => Promise<void>

export interface SyncDeps {
  api: ProviderApi
  store: CatalogStore
  audit: AuditFn
  now?: () => number
}
