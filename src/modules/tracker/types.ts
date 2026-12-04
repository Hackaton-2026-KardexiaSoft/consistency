// Modelo de dominio del Time Tracker (ERS v0.3, sección 6).
// Las colecciones viven en Firestore; los nombres en inglés siguen la
// convención del resto del proyecto y la etiqueta en español va en la UI.

// ===== Procesos contables (RF-CLA-02, HU-13) =====
export type ProcessKey =
  | 'NOMINAS'
  | 'CONTABILIDAD'
  | 'IMPUESTOS'
  | 'FACTURACION'
  | 'COMUNICACION'
  | 'DEFENSA_FISCAL'
  | 'CONSTANCIAS'
  | 'ATENCION_CLIENTE'
  | 'JUNTAS_INTERNAS'
  | 'TRABAJO_SERVIDOR'
  | 'OTROS'

export const PROCESS_LABEL: Record<ProcessKey, string> = {
  NOMINAS: 'Nóminas',
  CONTABILIDAD: 'Contabilidad',
  IMPUESTOS: 'Impuestos',
  FACTURACION: 'Facturación',
  COMUNICACION: 'Comunicación',
  DEFENSA_FISCAL: 'Defensa fiscal',
  CONSTANCIAS: 'Constancias',
  ATENCION_CLIENTE: 'Atención a cliente',
  JUNTAS_INTERNAS: 'Juntas internas',
  TRABAJO_SERVIDOR: 'Trabajo en servidor',
  OTROS: 'Otros',
}

export const PROCESS_KEYS = Object.keys(PROCESS_LABEL) as ProcessKey[]

// ===== Evento crudo (RF-CAP-01, 02, 03) =====
// Lo escribe el agente de captura (agent/agente_firestore.py) o el simulador.
export type EventKind = 'WINDOW' | 'IDLE' | 'SERVER'

export interface TrackerEvent {
  id: string
  userId: string
  deviceId: string
  deviceName: string
  app: string // ejecutable, p. ej. EXCEL.EXE
  title: string
  url: string // origen + ruta, sin parámetros
  path?: string // ruta completa del archivo, si el SO la expone (RF-CAP-09)
  start: number // ms
  end: number // ms
  durationSec: number
  kind: EventKind
  date: string // YYYY-MM-DD local
  source: 'AGENT' | 'SIMULATOR'
  createdAt: number
}

// ===== Nivel de detección (RF-CLA-08, RN-14) =====
export type DetectionLevel = 'PATH' | 'HEADER' | 'LEARNED' | 'ALIAS' | 'INHERIT' | 'ORDER' | 'MANUAL' | 'NONE'

export const DETECTION_LABEL: Record<DetectionLevel, string> = {
  PATH: '1 · Ruta de archivo',
  HEADER: '2 · RFC o razón social',
  LEARNED: 'Regla aprendida',
  ALIAS: '3 · Alias',
  INHERIT: '4 · Herencia temporal',
  ORDER: 'Orden planeada',
  MANUAL: 'Manual',
  NONE: 'Sin clasificar',
}

// ===== Bloque (RF-CLA-05, sección 7.4) =====
export type BlockStatus = 'SUGGESTED' | 'UNCLASSIFIED' | 'PENDING' | 'CONFIRMED' | 'APPROVED' | 'DISCARDED'
export type BlockOrigin = 'AUTO' | 'ADJUSTED' | 'MANUAL'

export const BLOCK_STATUS_LABEL: Record<BlockStatus, string> = {
  SUGGESTED: 'Sugerido',
  UNCLASSIFIED: 'Sin clasificar',
  PENDING: 'Pendiente',
  CONFIRMED: 'Confirmado',
  APPROVED: 'Aprobado',
  DISCARDED: 'Descartado',
}

export const ORIGIN_LABEL: Record<BlockOrigin, string> = {
  AUTO: 'Automático',
  ADJUSTED: 'Ajustado',
  MANUAL: 'Manual',
}

export interface BlockTool {
  app: string
  title: string
  minutes: number
}

export interface TrackerBlock {
  id: string
  userId: string
  date: string // YYYY-MM-DD
  weekKey: string // lunes de la semana, YYYY-MM-DD
  month: string // YYYY-MM
  clientId: string // '' = sin cliente
  process: ProcessKey
  orderId: string // '' = sin orden
  start: number
  end: number
  minutesMeasured: number // tiempo medido original (RF-CON-08)
  minutes: number // tiempo vigente
  origin: BlockOrigin
  adjustReason: string
  status: BlockStatus
  detection: DetectionLevel
  tools: BlockTool[]
  eventIds: string[]
  note: string
  isRework: boolean
  reworkCause: string
  isExtra: boolean // servicio extraordinario cobrable (RF-COB-02)
  returnComment: string // comentario del coordinador al devolver
  frozenLevel: number | null
  frozenHourlyCost: number | null
  frozenCost: number | null
  frozenCostId?: string | null // levelCosts usado al congelar (TT-12); las reglas lo comprueban
  approvedBy: string
  approvedAt: number | null
  createdAt: number
  updatedAt: number
}

// ===== Periodo inactivo (RF-CAP-07, RF-CON-04, RF-INA-01 a 05) =====
export type IdleReason =
  | 'COMIDA'
  | 'SALIDA_CLIENTE'
  | 'TRAMITE'
  | 'LLAMADA'
  | 'JUNTA'
  | 'PERSONAL'
  | 'OTRO'

export const IDLE_REASON_LABEL: Record<IdleReason, string> = {
  COMIDA: 'Comida o descanso',
  SALIDA_CLIENTE: 'Salida con cliente',
  TRAMITE: 'Trámite en SAT, IMSS o Finanzas',
  LLAMADA: 'Llamada',
  JUNTA: 'Junta',
  PERSONAL: 'Personal',
  OTRO: 'Otro',
}

// RN-20: estas salidas del despacho requieren evidencia.
export const OUTSIDE_REASONS: IdleReason[] = ['SALIDA_CLIENTE', 'TRAMITE']

export type IdleResolution = 'PENDING' | 'DISCARD' | 'KEEP' | 'ACTIVITY'

export const IDLE_RESOLUTION_LABEL: Record<IdleResolution, string> = {
  PENDING: 'Pendiente',
  DISCARD: 'No es trabajo (descartar)',
  KEEP: 'Mantener en la actividad anterior',
  ACTIVITY: 'Registrar como actividad',
}

export interface Evidence {
  name: string
  mime: string
  dataUrl: string // imagen comprimida o PDF pequeño (máx. ~700 KB)
  uploadedAt: number
}

export interface IdlePeriod {
  id: string
  userId: string
  date: string
  weekKey: string
  start: number
  end: number
  minutes: number
  reason: IdleReason | ''
  reasonNote: string
  evidence: Evidence | null
  resolution: IdleResolution
  clientId: string
  process: ProcessKey | ''
  blockId: string // bloque al que se sumó o que creó
  needsReview: boolean // RN-20: salida sin evidencia
  createdAt: number
  updatedAt: number
}

// ===== Aprobación semanal (RF-APR, CU-07) =====
export interface WeekApproval {
  id: string // `${userId}_${weekKey}`
  userId: string
  weekKey: string
  status: 'APPROVED'
  approvedBy: string
  approvedByName: string
  approvedAt: number
  totalMinutes: number
  totalCost: number
}

// ===== Costo por nivel (RF-ADM-03) =====
export interface LevelCost {
  id: string
  level: number // 1 a 6
  hourlyCost: number
  validFrom: string // YYYY-MM-DD
  validTo: string // '' = vigente
  createdAt: number
  createdBy: string
}

// ===== Regla de clasificación (RF-ADM-04, RF-CLA-07, RF-ADM-11) =====
export type RuleKind = 'APP' | 'URL' | 'KEYWORD' | 'PATH'

export interface ClassificationRule {
  id: string
  kind: RuleKind
  pattern: string // texto en minúsculas que se busca
  clientId: string // '' = solo asigna proceso
  process: ProcessKey | ''
  learned: boolean
  active: boolean
  createdBy: string
  createdByName: string
  createdAt: number
}

// ===== Parámetros (RF-ADM-05, RF-ADM-10) =====
export interface TrackerParams {
  idleThresholdMin: number // 3 a 10
  inheritWindowMin: number // 1 a 5
  excludedApps: string[]
  excludedDomains: string[]
  updatedAt: number
  updatedBy: string
}

export const DEFAULT_PARAMS: TrackerParams = {
  idleThresholdMin: 5,
  inheritWindowMin: 5,
  excludedApps: [],
  excludedDomains: [],
  updatedAt: 0,
  updatedBy: '',
}

// ===== Equipo / dispositivo (RF-CAP-08) =====
export interface Device {
  id: string
  userId: string
  userName: string
  name: string
  os: string
  agentVersion: string
  lastSync: number // hora de la PC
  serverSync?: { toMillis(): number } | null // hora del servidor al recibir el latido (Timestamp)
  status: 'CAPTURING' | 'PAUSED' | 'OFFLINE'
  currentApp: string
  currentTitle: string
  currentUrl: string
  idle: boolean
  consentAt: number | null
  queued?: number // eventos en la cola local del agente que aún no suben
}

// ===== Orden (RF-PLA-01 a 08) =====
export type OrderStatus = 'GENERATED' | 'ASSIGNED' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE' | 'OVERDUE'

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  GENERATED: 'Generada',
  ASSIGNED: 'Asignada',
  IN_PROGRESS: 'En proceso',
  IN_REVIEW: 'En revisión',
  DONE: 'Concluida',
  OVERDUE: 'Vencida',
}

export interface WorkOrder {
  id: string // `${clientId}_${templateKey}_${period}` (RN-09)
  clientId: string
  templateKey: string
  name: string
  process: ProcessKey
  period: string // YYYY-MM o YYYY-MM-Qn
  dueDate: string // YYYY-MM-DD
  assignedUserId: string
  requiredLevel: number
  standardHours: number
  status: OrderStatus
  isExtra: boolean
  createdAt: number
  updatedAt: number
}

// ===== Bitácora (RF-ADM-06) =====
export interface AuditEntry {
  id: string
  entity: string
  entityId: string
  action: string
  before: string // JSON corto
  after: string
  userId: string
  userName: string
  at: number
}

// ===== Campos del cliente que usa el tracker (RF-ADM-02, RF-COB-01) =====
export type TaxpayerType = 'PM' | 'PF_AE' | 'RESICO' | 'PATRON'

export const TAXPAYER_LABEL: Record<TaxpayerType, string> = {
  PM: 'Persona moral',
  PF_AE: 'Persona física con actividad empresarial',
  RESICO: 'RESICO',
  PATRON: 'Patrón con nómina',
}

export interface ClientTracking {
  rfc?: string
  aliases?: string[]
  paths?: string[]
  // Iguala, paquete, ajuste anual y tarifa de extras: se guardan en clientFees (solo administración, PRIV-05)
  // y withFees los pone en el cliente para el margen y la configuración.
  monthlyFee?: number // iguala mensual
  feePackage?: string
  taxpayerTypes?: TaxpayerType[]
  employees?: number
  cfdiPerMonth?: number
  annualAdjustment?: string // YYYY-MM-DD
  extraHourlyRate?: number // tarifa por hora de extras
  responsibleUserId?: string // responsable general de la plataforma (puede ser un coordinador)
  accountantId?: string // contador de cartera fija: dueño por defecto de sus órdenes (RF-PLA-07)
}

// ===== Iguala del cliente (RF-COB-01): dato confidencial, solo administración (PRIV-05) =====
export interface ClientFee {
  id: string // = id del cliente
  monthlyFee: number // 0 = sin iguala
  feePackage: string
  extraHourlyRate: number // 0 = sin tarifa de extras
  annualAdjustment: string // YYYY-MM-DD o ''
  updatedAt: number
  updatedBy: string
  history?: ClientFeeHistory[] // valores anteriores, para no recalcular meses cerrados (RN-12)
}

// Iguala y tarifa de extras que rigieron hasta el mes until (inclusive).
export interface ClientFeeHistory {
  until: string // YYYY-MM
  monthlyFee: number
  extraHourlyRate: number
  changedAt: number
  changedBy: string
}

// ===== Campos del usuario que usa el tracker =====
export interface UserTracking {
  level?: number // 1 a 6
  coordinatorId?: string
  weeklyHours?: number // horas disponibles por semana
  consentAt?: number | null
}
