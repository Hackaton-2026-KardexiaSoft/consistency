// Cliente de la API del proveedor (IE-03). La URL base sale de VITE_PROVIDER_URL;
// sin ella, en desarrollo se usa el servidor simulado local (node provider-mock/server.mjs) y en una
// build de producción (Render) el proveedor simulado dentro de la app, que no necesita servidor.
import demoClientes from '../../../../provider-mock/datos/clientes.json'
import demoColaboradores from '../../../../provider-mock/datos/colaboradores.json'
import type { ApprovedHoursPayload, ApprovedHoursReceipt, ApprovedHoursRejection, CatalogResponse } from './contract'
import { CONTRACT_MAJOR, CONTRACT_VERSION } from './contract'

export const DEFAULT_PROVIDER_URL = 'http://127.0.0.1:4010/v1'
/** Valor de VITE_PROVIDER_URL (y baseUrl) que indica el proveedor simulado dentro de la app. */
export const DEMO_PROVIDER_URL = 'demo'
const TIMEOUT_MS = 15_000

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status = 0
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

export interface ProviderApi {
  baseUrl: string
  /** Versión del contrato que publica el proveedor (GET /contrato). */
  ping(): Promise<string>
  /** datos[] de GET /clientes, sin validar campo por campo (eso lo hace mapping.ts). */
  getClients(): Promise<unknown[]>
  getCollaborators(): Promise<unknown[]>
  postApprovedHours(payload: ApprovedHoursPayload): Promise<ApprovedHoursReceipt>
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

export function providerUrlFromEnv(env: Record<string, unknown> = import.meta.env): string {
  const raw = typeof env.VITE_PROVIDER_URL === 'string' ? env.VITE_PROVIDER_URL : ''
  return normalizeBaseUrl(raw || DEFAULT_PROVIDER_URL)
}

export type ProviderMode = { kind: 'demo' } | { kind: 'http'; baseUrl: string }

/**
 * Cómo se llega al proveedor: VITE_PROVIDER_URL=demo (o ninguna URL en una build de producción, env.PROD)
 * usa el proveedor simulado dentro de la app; cualquier otra URL, o ninguna en desarrollo, va por HTTP.
 */
export function providerModeFromEnv(env: Record<string, unknown> = import.meta.env): ProviderMode {
  const raw = typeof env.VITE_PROVIDER_URL === 'string' ? env.VITE_PROVIDER_URL.trim() : ''
  if (raw.toLowerCase() === DEMO_PROVIDER_URL || (!raw && env.PROD === true)) return { kind: 'demo' }
  return { kind: 'http', baseUrl: normalizeBaseUrl(raw || DEFAULT_PROVIDER_URL) }
}

export function checkContractVersion(version: unknown): void {
  const major = String(version ?? '').split('.')[0]
  if (major !== CONTRACT_MAJOR) {
    throw new ProviderError(`El proveedor usa la versión ${String(version ?? '(sin versión)')} del contrato; esta app entiende la ${CONTRACT_MAJOR}.x.`)
  }
}

export function createProviderApi(baseUrl: string, fetchImpl: FetchLike = (input, init) => fetch(input, init), timeoutMs = TIMEOUT_MS): ProviderApi {
  const base = normalizeBaseUrl(baseUrl)

  async function request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      let res: Response
      try {
        res = await fetchImpl(`${base}${path}`, {
          ...init,
          signal: ctrl.signal,
          headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        })
      } catch {
        if (ctrl.signal.aborted) {
          const limit = timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} s` : `${timeoutMs} ms`
          throw new ProviderError(`El proveedor no respondió en ${limit} (${base}).`)
        }
        throw new ProviderError(
          `No se pudo conectar con el proveedor en ${base}. Revisa que el servidor simulado esté corriendo (node provider-mock/server.mjs) o la URL en VITE_PROVIDER_URL.`
        )
      }
      const text = await res.text()
      let body: unknown = null
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        body = null
      }
      if (!res.ok) {
        const detail = isObject(body) && typeof body.error === 'string' ? body.error : res.statusText || 'sin detalle'
        throw new ProviderError(`El proveedor respondió ${res.status}: ${detail}`, res.status)
      }
      if (!isObject(body)) throw new ProviderError(`El proveedor respondió algo que no es JSON en ${path}.`, res.status)
      checkContractVersion(body.version)
      return body
    } finally {
      clearTimeout(timer)
    }
  }

  async function catalog(path: string): Promise<unknown[]> {
    const body = (await request(path)) as Partial<CatalogResponse<unknown>>
    if (!Array.isArray(body.datos)) throw new ProviderError(`La respuesta de ${path} no trae la lista datos.`)
    return body.datos
  }

  return {
    baseUrl: base,
    async ping() {
      const body = await request('/contrato')
      return String(body.version)
    },
    getClients: () => catalog('/clientes'),
    getCollaborators: () => catalog('/colaboradores'),
    async postApprovedHours(payload) {
      const body = await request('/horas-aprobadas', { method: 'POST', body: JSON.stringify(payload) })
      if (typeof body.acuse !== 'string' || !Array.isArray(body.rechazados)) throw new ProviderError('El acuse del proveedor no tiene el formato del contrato.')
      return body as unknown as ApprovedHoursReceipt
    },
  }
}

export interface DemoProviderData {
  clientes: unknown[]
  colaboradores: unknown[]
}

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
// Misma firma que provider-mock/server.mjs: un reenvío idéntico cuenta como duplicado, uno distinto como actualizado.
const firmaDe = (r: Record<string, unknown>) => JSON.stringify(Object.keys(r).sort().map((k) => [k, r[k]]))

/**
 * Proveedor simulado dentro de la app (RF-ADM-07 sin servidor): mismo contrato v1 y mismos datos de prueba
 * que provider-mock/datos/*.json. Las horas recibidas viven en memoria mientras la pestaña esté abierta.
 */
export function createDemoProviderApi(datos: DemoProviderData = { clientes: demoClientes, colaboradores: demoColaboradores }): ProviderApi {
  const recibidas = new Map<string, string>() // blockId → firma
  let folio = 0
  return {
    baseUrl: DEMO_PROVIDER_URL,
    ping: async () => CONTRACT_VERSION,
    getClients: async () => clone(datos.clientes),
    getCollaborators: async () => clone(datos.colaboradores),
    async postApprovedHours(payload) {
      checkContractVersion(payload.version)
      if (!PERIODO.test(payload.periodo)) throw new ProviderError('periodo debe tener el formato AAAA-MM', 400)
      if (!payload.registros.length) throw new ProviderError('El envío no trae registros', 400)
      folio += 1
      const resultado = { nuevos: 0, actualizados: 0, duplicados: 0 }
      const rechazados: ApprovedHoursRejection[] = []
      payload.registros.forEach((r, indice) => {
        if (!r.blockId) return void rechazados.push({ indice, blockId: '', error: 'Falta blockId' })
        if (!String(r.date).startsWith(`${payload.periodo}-`)) {
          return void rechazados.push({ indice, blockId: r.blockId, error: `La fecha ${r.date} no cae en el periodo ${payload.periodo}` })
        }
        const firma = firmaDe(r as unknown as Record<string, unknown>)
        const previa = recibidas.get(r.blockId)
        if (previa === firma) return void (resultado.duplicados += 1)
        resultado[previa ? 'actualizados' : 'nuevos'] += 1
        recibidas.set(r.blockId, firma)
      })
      return {
        version: CONTRACT_VERSION,
        acuse: `ACU-${payload.periodo}-${String(folio).padStart(4, '0')}`,
        periodo: payload.periodo,
        recibidos: payload.registros.length,
        ...resultado,
        rechazados,
        advertencias: [],
      }
    },
  }
}

export function createProviderApiFor(mode: ProviderMode): ProviderApi {
  return mode.kind === 'demo' ? createDemoProviderApi() : createProviderApi(mode.baseUrl)
}

/** Texto para la interfaz: la URL, o una descripción cuando el proveedor es el simulado de la app. */
export function providerLabel(api: Pick<ProviderApi, 'baseUrl'>): string {
  return api.baseUrl === DEMO_PROVIDER_URL ? 'Simulado dentro de la app (datos de prueba, sin servidor)' : api.baseUrl
}

export const providerApi = createProviderApiFor(providerModeFromEnv())
