// Mapeo del formato del proveedor (contrato v1) a los campos de la plataforma.
// Funciones puras: validan el dato externo y devuelven solo los campos que se pueden escribir.
import type { ClientStatus, ClientType } from '../../../models'
import type { TaxpayerType } from '../types'

// ===== RFC =====
export const RFC_PATTERN = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/
const GENERIC_RFC = new Set(['XAXX010101000', 'XEXX010101000'])

/** Mayúsculas, sin espacios ni guiones: «ptr-210405 jk2» → «PTR210405JK2». */
export function normalizeRfc(value: unknown): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
}

/** Motivo por el que un RFC (ya normalizado) no sirve como llave, o null si es válido. */
export function rfcProblem(rfc: string): string | null {
  if (!rfc) return 'Sin RFC'
  if (!RFC_PATTERN.test(rfc)) return `RFC con formato inválido (${rfc}): deben ser 12 caracteres (moral) o 13 (física)`
  if (GENERIC_RFC.has(rfc)) return `RFC genérico del SAT (${rfc}): no identifica a un cliente`
  const date = rfc.slice(-9, -3)
  const month = Number(date.slice(2, 4))
  const day = Number(date.slice(4, 6))
  if (month < 1 || month > 12 || day < 1 || day > 31) return `RFC con fecha inválida (${rfc})`
  return null
}

// ===== Correo =====
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normalizeEmail(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
}

// ===== Razón social =====
// Formas jurídicas al final del nombre; «S.A. de C.V.» y «SA de CV» quedan iguales.
const LEGAL_SUFFIXES = [
  's a de c v',
  'sa de cv',
  's a p i de c v',
  'sapi de cv',
  's a b de c v',
  'sab de cv',
  's de r l de c v',
  's de rl de cv',
  's p r de r l',
  'spr de rl',
  's de r l',
  's de rl',
  's a p i',
  'sapi',
  's a b',
  'sab',
  's a s',
  'sas',
  's a',
  'sa',
  's c',
  'sc',
  'a c',
  'ac',
  'spr',
]
  .map((s) => s.split(' '))
  .sort((a, b) => b.length - a.length)

/** Llave de comparación de nombres: sin acentos, signos ni forma jurídica final. */
export function normalizeName(value: unknown): string {
  const tokens = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9&]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const suffix = LEGAL_SUFFIXES.find((s) => tokens.length > s.length && s.every((t, i) => tokens[tokens.length - s.length + i] === t))
  return (suffix ? tokens.slice(0, tokens.length - suffix.length) : tokens).join(' ')
}

// ===== Clientes =====
// Claves c_RegimenFiscal del SAT con equivalente en el tracker (TaxpayerType).
export const REGIME_TO_TAXPAYER: Record<string, TaxpayerType> = {
  '601': 'PM', // General de Ley Personas Morales
  '603': 'PM', // Personas Morales con Fines no Lucrativos
  '620': 'PM', // Sociedades Cooperativas de Producción
  '622': 'PM', // Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras
  '623': 'PM', // Opcional para Grupos de Sociedades
  '624': 'PM', // Coordinados
  '612': 'PF_AE', // Personas Físicas con Actividades Empresariales y Profesionales
  '625': 'PF_AE', // Actividades Empresariales con ingresos por Plataformas Tecnológicas
  '626': 'RESICO', // Régimen Simplificado de Confianza
}

const PERSON_TYPE: Record<string, ClientType> = { MORAL: 'LEGAL_ENTITY', FISICA: 'PHYSICAL_PERSON' }
const CLIENT_STATUS: Record<string, ClientStatus> = { ACTIVO: 'ACTIVE', SUSPENDIDO: 'PAUSED', BAJA: 'INACTIVE' }

/** Los únicos campos de clients que escribe la importación (nunca aliases, paths, accountantId ni responsibleUserId). */
export const CLIENT_IMPORT_FIELDS = ['name', 'rfc', 'type', 'email', 'phone', 'status', 'taxpayerTypes'] as const
export type ClientImportField = (typeof CLIENT_IMPORT_FIELDS)[number]
/** La iguala no va en clients: se guarda en clientFees/{clientId}, que solo ve la administración. */
export const FEE_IMPORT_FIELDS = ['monthlyFee'] as const

export interface ClientFields {
  name: string
  rfc: string
  type: ClientType
  status?: ClientStatus // ausente si el estatus del proveedor no se reconoce
  email?: string // ausente si viene vacío: no borra el que ya está
  phone?: string
  monthlyFee?: number // va a clientFees, no a clients
  taxpayerTypes?: TaxpayerType[] // ausente si el proveedor no manda regímenes
}

export type MapResult<T> = { ok: true; value: T; warnings: string[] } | { ok: false; error: string; label: string }

const text = (v: unknown) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')

export function mapProviderClient(raw: unknown): MapResult<ClientFields> {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const name = text(p.razonSocial)
  const rfc = normalizeRfc(p.rfc)
  const label = name || rfc || '(sin nombre)'
  if (!name) return { ok: false, error: 'Falta la razón social', label }
  const bad = rfcProblem(rfc)
  if (bad) return { ok: false, error: bad, label }

  const type: ClientType = rfc.length === 12 ? 'LEGAL_ENTITY' : 'PHYSICAL_PERSON'
  const declared = PERSON_TYPE[String(p.tipoPersona ?? '').toUpperCase()]
  if (declared && declared !== type) return { ok: false, error: `Tipo de persona ${String(p.tipoPersona)} con un RFC de ${rfc.length} caracteres`, label }

  const warnings: string[] = []
  if (!declared) warnings.push(`Tipo de persona «${String(p.tipoPersona ?? '')}» desconocido; se toma del RFC`)
  const value: ClientFields = { name, rfc, type }

  const status = CLIENT_STATUS[String(p.estatus ?? '').toUpperCase()]
  if (status) value.status = status
  else warnings.push(`Estatus «${String(p.estatus ?? '')}» desconocido; no se cambia el estado`)

  const email = text(p.correo)
  if (email) value.email = email
  const phone = text(p.telefono)
  if (phone) value.phone = phone

  if (p.igualaMensual !== undefined && p.igualaMensual !== null && p.igualaMensual !== '') {
    const fee = Number(p.igualaMensual)
    if (Number.isFinite(fee) && fee >= 0) value.monthlyFee = Math.round(fee * 100) / 100
    else warnings.push(`Iguala «${String(p.igualaMensual)}» inválida; no se cambia`)
  }

  if (Array.isArray(p.regimenes)) {
    const types: TaxpayerType[] = []
    for (const r of p.regimenes) {
      const code = text(r)
      const t = REGIME_TO_TAXPAYER[code]
      if (!t) warnings.push(`Régimen ${code || '(vacío)'} sin equivalente en el tracker; se omite`)
      else if (t === 'PM' && type !== 'LEGAL_ENTITY') warnings.push(`Régimen ${code} es de persona moral; se omite`)
      else if (t === 'PF_AE' && type !== 'PHYSICAL_PERSON') warnings.push(`Régimen ${code} es de persona física; se omite`)
      else if (!types.includes(t)) types.push(t)
    }
    if (p.tieneNomina === true) types.push('PATRON')
    value.taxpayerTypes = types
  }
  return { ok: true, value, warnings }
}

// ===== Colaboradores =====
/** Los únicos campos de users que escribe la importación (nunca role, active ni coordinatorId). */
export const USER_IMPORT_FIELDS = ['name', 'phone', 'position', 'level', 'weeklyHours'] as const
export type UserImportField = (typeof USER_IMPORT_FIELDS)[number]

export interface UserFields {
  name: string
  phone?: string
  position?: string
  level?: number
  weeklyHours?: number
}

export interface MappedCollaborator {
  email: string
  fields: UserFields
  activeInProvider: boolean
}

export function mapProviderCollaborator(raw: unknown): MapResult<MappedCollaborator> {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const email = normalizeEmail(p.correo)
  const name = text(p.nombre)
  const label = name || email || '(sin nombre)'
  if (!EMAIL_PATTERN.test(email)) return { ok: false, error: email ? `Correo inválido (${email})` : 'Sin correo', label }
  if (!name) return { ok: false, error: 'Falta el nombre', label }

  const warnings: string[] = []
  const fields: UserFields = { name }
  const phone = text(p.telefono)
  if (phone) fields.phone = phone
  const position = text(p.puesto)
  if (position) fields.position = position
  if (p.nivel !== undefined && p.nivel !== null && p.nivel !== '') {
    const level = Number(p.nivel)
    if (Number.isInteger(level) && level >= 1 && level <= 6) fields.level = level
    else warnings.push(`Nivel «${String(p.nivel)}» fuera del escalafón 1 a 6; no se cambia`)
  }
  if (p.horasSemana !== undefined && p.horasSemana !== null && p.horasSemana !== '') {
    const hours = Number(p.horasSemana)
    if (Number.isFinite(hours) && hours > 0 && hours <= 60) fields.weeklyHours = hours
    else warnings.push(`Horas por semana «${String(p.horasSemana)}» inválidas; no se cambian`)
  }
  const status = String(p.estatus ?? '').toUpperCase()
  if (status !== 'ACTIVO' && status !== 'BAJA') warnings.push(`Estatus «${String(p.estatus ?? '')}» desconocido; se toma como activo`)
  return { ok: true, value: { email, fields, activeInProvider: status !== 'BAJA' }, warnings }
}
