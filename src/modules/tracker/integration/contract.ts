// Tipos del contrato v1 con el proveedor externo (ERS v0.3, IE-03; RF-ADM-07).
// La fuente de verdad es provider-mock/contrato/v1.json; estos tipos la reflejan para el código.
// Lo que llega del proveedor se trata como dato externo: mapping.ts lo valida antes de usarlo.

export const CONTRACT_VERSION = '1.0'
export const CONTRACT_MAJOR = CONTRACT_VERSION.split('.')[0]

export type ProviderPersonType = 'MORAL' | 'FISICA'
export type ProviderClientStatus = 'ACTIVO' | 'SUSPENDIDO' | 'BAJA'
export type ProviderPersonStatus = 'ACTIVO' | 'BAJA'

// GET /clientes → datos[]
export interface ProviderClient {
  rfc: string
  razonSocial: string
  tipoPersona: ProviderPersonType
  regimenes?: string[] // claves c_RegimenFiscal del SAT
  tieneNomina?: boolean
  correo?: string
  telefono?: string
  estatus: ProviderClientStatus
  igualaMensual?: number // MXN sin IVA
}

// GET /colaboradores → datos[]
export interface ProviderCollaborator {
  correo: string
  nombre: string
  telefono?: string
  puesto?: string
  nivel?: number // 1 a 6
  horasSemana?: number
  estatus: ProviderPersonStatus
}

export interface CatalogResponse<T> {
  version: string
  generadoEn: string
  datos: T[]
}

// Un bloque aprobado (trackerBlocks) con los nombres de campo del STC.
export interface ApprovedHoursItem {
  blockId: string
  userId: string
  userEmail: string
  clientId: string
  clientRfc: string
  date: string
  minutes: number
  process: string
  frozenLevel: number | null
  frozenHourlyCost: number | null
  frozenCost: number | null
  approvedBy: string
  approvedAt: number | null
}

// POST /horas-aprobadas
export interface ApprovedHoursPayload {
  version: string
  periodo: string // YYYY-MM
  enviadoEn: string // ISO
  enviadoPor: string // uid
  registros: ApprovedHoursItem[]
  totales: { registros: number; minutos: number; costo: number }
}

export interface ApprovedHoursRejection {
  indice: number
  blockId: string
  error: string
}

export interface ApprovedHoursReceipt {
  version: string
  acuse: string
  periodo: string
  recibidos: number
  nuevos: number
  actualizados: number
  duplicados: number
  rechazados: ApprovedHoursRejection[]
  advertencias?: string[]
}
