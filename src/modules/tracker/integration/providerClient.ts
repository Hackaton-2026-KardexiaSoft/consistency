// Cliente HTTP de la API del proveedor (IE-03). La URL base sale de VITE_PROVIDER_URL;
// sin ella se usa el servidor simulado local (node provider-mock/server.mjs).
import type { ApprovedHoursPayload, ApprovedHoursReceipt, CatalogResponse } from './contract'
import { CONTRACT_MAJOR } from './contract'

export const DEFAULT_PROVIDER_URL = 'http://127.0.0.1:4010/v1'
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

export const providerApi = createProviderApi(providerUrlFromEnv())
