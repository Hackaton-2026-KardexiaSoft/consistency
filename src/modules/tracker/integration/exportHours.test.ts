import { describe, expect, it } from 'vitest'
import contrato from '../../../../provider-mock/contrato/v1.json'
import { buildExportPreview, buildPayload, loadExportPreview, sendApprovedHours } from './exportHours'
import { block, client, fakeApi, MemoryStore, recordingAudit, user } from './testUtils'

const admin = user('adm', { role: 'ADMIN' })
const users = [user('u1', { name: 'Ana', email: 'Ana@Demo.test' }), user('u2', { name: 'Beto', email: '' })]
const clients = [client('c1', { name: 'Textil', rfc: 'gtv-150312-kd4' }), client('c2', { name: 'Sin RFC' })]
const blocks = [
  block('b3', { userId: 'u2', date: '2026-11-05', clientId: 'c2', minutes: 30, frozenCost: 120, frozenHourlyCost: 240, frozenLevel: 2 }),
  block('b1', { userId: 'u1', date: '2026-11-03', clientId: 'c1', minutes: 90, frozenCost: 480 }),
  block('b2', { userId: 'u1', date: '2026-11-03', clientId: '', process: 'JUNTAS_INTERNAS', minutes: 60, start: 5, frozenCost: null, frozenHourlyCost: null, frozenLevel: null }),
  block('x1', { status: 'CONFIRMED' }),
  block('x2', { month: '2026-10', date: '2026-10-31' }),
]

describe('vista previa de la exportación', () => {
  it('toma solo los bloques APPROVED del mes, con correo y RFC para que el proveedor los cruce', () => {
    const p = buildExportPreview('2026-11', blocks, users, clients)
    expect(p.items.map((i) => i.blockId)).toEqual(['b1', 'b2', 'b3'])
    expect(p.items[0]).toEqual({
      blockId: 'b1',
      userId: 'u1',
      userEmail: 'ana@demo.test',
      clientId: 'c1',
      clientRfc: 'GTV150312KD4',
      date: '2026-11-03',
      minutes: 90,
      process: 'CONTABILIDAD',
      frozenLevel: 3,
      frozenHourlyCost: 320,
      frozenCost: 480,
      approvedBy: 'sup1',
      approvedAt: 1796400000000,
    })
    expect(p.totals).toEqual({ items: 3, minutes: 180, cost: 600 })
    expect(p.byClient.map((g) => [g.name, g.detail, g.minutes, g.cost])).toEqual([
      ['Textil', 'GTV150312KD4', 90, 480],
      ['Sin RFC', '', 30, 120],
      ['Sin cliente (trabajo interno)', '', 60, 0],
    ])
    expect(p.byUser.map((g) => [g.name, g.items])).toEqual([
      ['Ana', 2],
      ['Beto', 1],
    ])
  })

  it('avisa de trabajo interno, costos sin congelar, clientes sin RFC y colaboradores sin correo', () => {
    const w = buildExportPreview('2026-11', blocks, users, clients).warnings.join('\n')
    expect(w).toMatch(/1 bloque\(s\) sin cliente/)
    expect(w).toMatch(/1 bloque\(s\) aprobados sin costo congelado/)
    expect(w).toMatch(/Clientes sin RFC.*Sin RFC/)
    expect(w).toMatch(/Colaboradores sin correo: Beto/)
  })

  it('cumple el contrato v1: mismos campos en cada registro y en el sobre', () => {
    const p = buildExportPreview('2026-11', blocks, users, clients)
    const payload = buildPayload(p, admin, new Date('2026-12-04T15:30:00Z'))
    expect(Object.keys(payload).sort()).toEqual([...contrato.$defs.EnvioHorasAprobadas.required].sort())
    for (const r of payload.registros) expect(Object.keys(r).sort()).toEqual([...contrato.$defs.RegistroHoras.required].sort())
    expect(payload).toMatchObject({ version: '1.0', periodo: '2026-11', enviadoEn: '2026-12-04T15:30:00.000Z', enviadoPor: 'adm', totales: { registros: 3, minutos: 180, costo: 600 } })
  })
})

describe('envío', () => {
  it('manda lo de la vista previa y deja la bitácora con el acuse y el uid de quien envía', async () => {
    const api = fakeApi()
    const audit = recordingAudit()
    const deps = { api, store: new MemoryStore(clients, users, blocks), audit, now: () => Date.parse('2026-12-04T15:30:00Z') }
    const preview = await loadExportPreview(deps, '2026-11')
    const receipt = await sendApprovedHours(deps, admin, preview)
    expect(receipt.acuse).toBe('ACU-2026-11-0001')
    expect(api.sent).toHaveLength(1)
    expect(api.sent[0].registros).toEqual(preview.items)
    expect(audit.calls).toEqual([
      {
        actorId: 'adm',
        entity: 'proveedor',
        entityId: '2026-11',
        action: 'exportar horas aprobadas',
        after: { registros: 3, minutos: 180, costo: 600, acuse: 'ACU-2026-11-0001', nuevos: 3, actualizados: 0, duplicados: 0, rechazados: 0 },
      },
    ])
  })

  it('no envía un mes sin horas aprobadas y registra en bitácora los envíos que fallan', async () => {
    const api = fakeApi()
    const audit = recordingAudit()
    const deps = { api, store: new MemoryStore(), audit }
    const empty = buildExportPreview('2026-09', [], [], [])
    await expect(sendApprovedHours(deps, admin, empty)).rejects.toThrow(/No hay horas aprobadas/)
    expect(api.sent).toHaveLength(0)

    api.postApprovedHours = async () => {
      throw new Error('El proveedor respondió 503: mantenimiento')
    }
    await expect(sendApprovedHours(deps, admin, buildExportPreview('2026-11', blocks, users, clients))).rejects.toThrow(/503/)
    expect(audit.calls).toEqual([expect.objectContaining({ actorId: 'adm', action: 'exportar horas aprobadas (falló)', after: expect.objectContaining({ error: 'El proveedor respondió 503: mantenimiento' }) })])
  })
})
