// De punta a punta contra el servidor simulado real (provider-mock/server.mjs), por HTTP.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildExportPreview, sendApprovedHours } from './exportHours'
import { importClients, importUsers } from './importPlan'
import { createProviderApi } from './providerClient'
import { block, client, MemoryStore, recordingAudit, user } from './testUtils'

interface MockServer {
  listen(port: number, host: string, cb: () => void): void
  close(cb: () => void): void
  address(): { port: number }
}

let server: MockServer
let base = ''

beforeAll(async () => {
  const mod = await import(/* @vite-ignore */ new URL('../../../../provider-mock/server.mjs', import.meta.url).href)
  server = mod.createProviderServer({ log: false })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${server.address().port}/v1`
})

afterAll(() => new Promise<void>((ok) => server.close(() => ok())))

describe('con el proveedor simulado', () => {
  it('importa catálogos sin duplicar, exporta las horas aprobadas y el reenvío no se suma dos veces', async () => {
    const api = createProviderApi(base)
    const store = new MemoryStore([client('seed-cli-1', { name: 'Grupo Textil del Valle SA de CV' })], [user('seed-op-1', { name: 'Andrea Cruz', email: 'seed-op-1@demo.test' })])
    const audit = recordingAudit()
    const deps = { api, store, audit }
    const admin = user('adm', { role: 'ADMIN' })

    expect(await api.ping()).toBe('1.0.0')
    expect((await importClients(deps, admin)).counts).toMatchObject({ create: 12, update: 1, invalid: 1 })
    expect((await importClients(deps, admin)).counts).toMatchObject({ create: 0, update: 0, unchanged: 13 })
    expect(store.fees.get('seed-cli-1')).toMatchObject({ monthlyFee: 12500, updatedBy: 'adm' })
    expect(store.clients.get('seed-cli-1')).not.toHaveProperty('monthlyFee')
    expect((await importUsers(deps, admin)).counts).toMatchObject({ update: 1, missing: 9, skipped: 1 })

    store.blocks = [
      block('e2e-1', { userId: 'seed-op-1', clientId: 'seed-cli-1' }),
      block('e2e-2', { userId: 'seed-op-1', clientId: 'prov-TRN170606T52', date: '2026-11-20', minutes: 45, frozenCost: 240 }),
    ]
    const preview = buildExportPreview('2026-11', store.blocks, await store.listUsers(), await store.listClients())
    expect(preview.warnings).toEqual([])
    expect(await sendApprovedHours(deps, admin, preview)).toMatchObject({ recibidos: 2, nuevos: 2, duplicados: 0, rechazados: [], advertencias: [] })
    expect(await sendApprovedHours(deps, admin, preview)).toMatchObject({ nuevos: 0, duplicados: 2 })

    const received = (await (await fetch(`${base}/horas-aprobadas?periodo=2026-11`)).json()) as { datos: { clientRfc: string; userEmail: string }[] }
    expect(received.datos.map((r) => r.clientRfc).sort()).toEqual(['GTV150312KD4', 'TRN170606T52'])
    expect(received.datos.every((r) => r.userEmail === 'seed-op-1@demo.test')).toBe(true)
    expect(audit.calls.map((c) => c.action)).toEqual(['importar clientes', 'importar clientes', 'importar colaboradores', 'exportar horas aprobadas', 'exportar horas aprobadas'])
  })
})
