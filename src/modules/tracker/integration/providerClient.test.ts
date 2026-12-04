import { describe, expect, it } from 'vitest'
import type { ApprovedHoursItem, ApprovedHoursPayload } from './contract'
import { CONTRACT_VERSION } from './contract'
import {
  createDemoProviderApi,
  createProviderApi,
  DEFAULT_PROVIDER_URL,
  DEMO_PROVIDER_URL,
  ProviderError,
  providerLabel,
  providerModeFromEnv,
  providerUrlFromEnv,
} from './providerClient'

type Call = { url: string; init?: RequestInit }

function fakeFetch(respond: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = []
  const impl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return respond(url, init)
  }
  return { calls, impl }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('URL del proveedor', () => {
  it('usa VITE_PROVIDER_URL sin diagonal final y, si falta, el simulador local', () => {
    expect(providerUrlFromEnv({ VITE_PROVIDER_URL: ' http://proveedor.test/api/v1/ ' })).toBe('http://proveedor.test/api/v1')
    expect(providerUrlFromEnv({})).toBe(DEFAULT_PROVIDER_URL)
    expect(providerUrlFromEnv({ VITE_PROVIDER_URL: '' })).toBe(DEFAULT_PROVIDER_URL)
  })

  it('en producción sin URL, o con VITE_PROVIDER_URL=demo, simula el proveedor dentro de la app', () => {
    expect(providerModeFromEnv({ PROD: true })).toEqual({ kind: 'demo' })
    expect(providerModeFromEnv({ VITE_PROVIDER_URL: ' Demo ', PROD: false })).toEqual({ kind: 'demo' })
    expect(providerModeFromEnv({ PROD: false })).toEqual({ kind: 'http', baseUrl: DEFAULT_PROVIDER_URL })
    expect(providerModeFromEnv({ VITE_PROVIDER_URL: 'http://p.test/v1/', PROD: true })).toEqual({ kind: 'http', baseUrl: 'http://p.test/v1' })
    expect(providerLabel({ baseUrl: DEMO_PROVIDER_URL })).toMatch(/simulado dentro de la app/i)
    expect(providerLabel({ baseUrl: 'http://p.test/v1' })).toBe('http://p.test/v1')
  })
})

describe('createDemoProviderApi', () => {
  const item = (blockId: string, date = '2026-11-03', minutes = 60): ApprovedHoursItem => ({
    blockId,
    userId: 'u1',
    userEmail: 'u1@demo.test',
    clientId: 'c1',
    clientRfc: 'GTV150312KD4',
    date,
    minutes,
    process: 'Nómina',
    frozenLevel: 2,
    frozenHourlyCost: 150,
    frozenCost: 150,
    approvedBy: 'adm',
    approvedAt: 1764720000000,
  })
  const envio = (registros: ApprovedHoursItem[]): ApprovedHoursPayload => ({
    version: '1.0',
    periodo: '2026-11',
    enviadoEn: '2026-12-04T00:00:00.000Z',
    enviadoPor: 'adm',
    registros,
    totales: { registros: registros.length, minutos: 0, costo: 0 },
  })

  it('sirve los catálogos de prueba del simulador sin red', async () => {
    const api = createDemoProviderApi()
    expect(api.baseUrl).toBe(DEMO_PROVIDER_URL)
    expect(await api.ping()).toBe(CONTRACT_VERSION)
    const clientes = (await api.getClients()) as { rfc: string }[]
    const colaboradores = (await api.getCollaborators()) as { correo?: string; email?: string }[]
    expect(clientes.length).toBeGreaterThan(5)
    expect(clientes.map((c) => c.rfc)).toContain('GTV150312KD4')
    expect(colaboradores.length).toBeGreaterThan(3)
    ;(clientes[0] as { rfc: string }).rfc = 'MUTADO'
    expect(((await api.getClients()) as { rfc: string }[])[0].rfc).toBe('GTV150312KD4')
  })

  it('acusa recibo como el simulador: nuevos, duplicados, actualizados y rechazados por fecha', async () => {
    const api = createDemoProviderApi({ clientes: [], colaboradores: [] })
    const r1 = await api.postApprovedHours(envio([item('b1'), item('b2'), item('b3', '2026-10-30')]))
    expect(r1).toMatchObject({ version: '1.0', acuse: 'ACU-2026-11-0001', periodo: '2026-11', recibidos: 3, nuevos: 2, actualizados: 0, duplicados: 0 })
    expect(r1.rechazados).toEqual([{ indice: 2, blockId: 'b3', error: expect.stringContaining('no cae en el periodo 2026-11') }])

    const r2 = await api.postApprovedHours(envio([item('b1'), item('b2', '2026-11-04', 90)]))
    expect(r2).toMatchObject({ acuse: 'ACU-2026-11-0002', recibidos: 2, nuevos: 0, actualizados: 1, duplicados: 1, rechazados: [] })

    await expect(api.postApprovedHours(envio([]))).rejects.toThrow(ProviderError)
    await expect(api.postApprovedHours({ ...envio([item('b9')]), version: '2.0' })).rejects.toThrow(/versión 2.0/)
  })
})

describe('createProviderApi', () => {
  it('lee los catálogos y comprueba la versión del contrato', async () => {
    const f = fakeFetch((url) => json({ version: '1.3', generadoEn: '2026-12-04T00:00:00Z', datos: [{ rfc: url.endsWith('/clientes') ? 'A' : 'B' }] }))
    const api = createProviderApi('http://p.test/v1/', f.impl)
    expect(api.baseUrl).toBe('http://p.test/v1')
    expect(await api.getClients()).toEqual([{ rfc: 'A' }])
    expect(await api.getCollaborators()).toEqual([{ rfc: 'B' }])
    expect(f.calls.map((c) => c.url)).toEqual(['http://p.test/v1/clientes', 'http://p.test/v1/colaboradores'])
    expect((f.calls[0].init?.headers as Record<string, string>).Accept).toBe('application/json')
  })

  it('rechaza otra versión mayor del contrato', async () => {
    const api = createProviderApi('http://p.test/v1', fakeFetch(() => json({ version: '2.0', datos: [] })).impl)
    await expect(api.getClients()).rejects.toThrow(/versión 2\.0 del contrato/)
  })

  it('explica errores HTTP, respuestas que no son JSON o sin datos', async () => {
    const err = createProviderApi('http://p.test/v1', fakeFetch(() => json({ version: '1.0', error: 'Base caída' }, 503)).impl)
    const e = await err.getClients().catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ProviderError)
    expect((e as ProviderError).message).toBe('El proveedor respondió 503: Base caída')
    expect((e as ProviderError).status).toBe(503)

    const html = createProviderApi('http://p.test/v1', fakeFetch(() => new Response('<html>', { status: 200 })).impl)
    await expect(html.getClients()).rejects.toThrow(/no es JSON/)

    const noData = createProviderApi('http://p.test/v1', fakeFetch(() => json({ version: '1.0' })).impl)
    await expect(noData.getCollaborators()).rejects.toThrow(/datos/)
  })

  it('da un mensaje útil si no hay conexión o si el proveedor no responde a tiempo', async () => {
    const down = createProviderApi(
      'http://127.0.0.1:4010/v1',
      fakeFetch(() => {
        throw new TypeError('Failed to fetch')
      }).impl
    )
    await expect(down.ping()).rejects.toThrow(/No se pudo conectar con el proveedor en http:\/\/127\.0\.0\.1:4010\/v1/)

    const slow = createProviderApi(
      'http://p.test/v1',
      (_url, init) =>
        new Promise<Response>((_ok, fail) => {
          init?.signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')))
        }),
      20
    )
    await expect(slow.getClients()).rejects.toThrow('El proveedor no respondió en 20 ms (http://p.test/v1).')
  })

  it('envía las horas aprobadas como JSON y valida el acuse', async () => {
    const payload: ApprovedHoursPayload = { version: '1.0', periodo: '2026-11', enviadoEn: '2026-12-04T00:00:00.000Z', enviadoPor: 'adm', registros: [], totales: { registros: 0, minutos: 0, costo: 0 } }
    const ok = fakeFetch(() => json({ version: '1.0', acuse: 'ACU-2026-11-0001', periodo: '2026-11', recibidos: 0, nuevos: 0, actualizados: 0, duplicados: 0, rechazados: [] }))
    const receipt = await createProviderApi('http://p.test/v1', ok.impl).postApprovedHours(payload)
    expect(receipt.acuse).toBe('ACU-2026-11-0001')
    expect(ok.calls[0].url).toBe('http://p.test/v1/horas-aprobadas')
    expect(ok.calls[0].init?.method).toBe('POST')
    expect((ok.calls[0].init?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(ok.calls[0].init?.body))).toEqual(payload)

    const bad = createProviderApi('http://p.test/v1', fakeFetch(() => json({ version: '1.0', ok: true })).impl)
    await expect(bad.postApprovedHours(payload)).rejects.toThrow(/acuse/)
  })
})
