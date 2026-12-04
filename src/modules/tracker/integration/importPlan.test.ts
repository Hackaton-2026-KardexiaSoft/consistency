import { describe, expect, it } from 'vitest'
import clientesDemo from '../../../../provider-mock/datos/clientes.json'
import colaboradoresDemo from '../../../../provider-mock/datos/colaboradores.json'
import { CLIENT_IMPORT_FIELDS, USER_IMPORT_FIELDS } from './mapping'
import { importClients, importUsers, planClientImport, planUserImport, sameValue } from './importPlan'
import { client, fakeApi, MemoryStore, recordingAudit, user } from './testUtils'

const prov = (rfc: string, razonSocial: string, extra: Record<string, unknown> = {}) => ({
  rfc,
  razonSocial,
  tipoPersona: rfc.length === 12 ? 'MORAL' : 'FISICA',
  regimenes: rfc.length === 12 ? ['601'] : ['612'],
  tieneNomina: false,
  correo: `${rfc.toLowerCase()}@cliente.test`,
  telefono: '55 0000 0000',
  estatus: 'ACTIVO',
  igualaMensual: 5000,
  ...extra,
})

const admin = user('adm', { role: 'ADMIN', name: 'Laura' })
const superuser = user('su', { role: 'SUPERUSER' })

// Clientes y usuarios como los deja scripts/seed.mjs (sin RFC ni datos del tracker).
const seedClients = () => [
  client('seed-cli-1', { name: 'Grupo Textil del Valle SA de CV', responsibleUserId: 'seed-sup-1', aliases: ['textil'], paths: ['C:/Clientes/Textil'], accountantId: 'seed-op-1' }),
  client('seed-cli-2', { name: 'Constructora Aurora SA de CV', responsibleUserId: 'seed-sup-2' }),
  client('seed-cli-3', { name: 'Dr. Héctor Villanueva', type: 'PHYSICAL_PERSON', responsibleUserId: 'seed-sup-1' }),
  client('seed-cli-4', { name: 'Café La Esquina SAPI', responsibleUserId: 'seed-sup-2' }),
]
const seedUsers = () =>
  [
    ['seed-admin', 'Laura Mendoza', 'ADMIN', 'Socia directora'],
    ['seed-sup-1', 'Ricardo Salas', 'SUPERVISOR', 'Supervisor fiscal'],
    ['seed-sup-2', 'Patricia Núñez', 'SUPERVISOR', 'Supervisora contable'],
    ['seed-op-1', 'Andrea Cruz', 'OPERATOR', 'Contadora senior'],
    ['seed-op-2', 'Miguel Torres', 'OPERATOR', 'Contador junior'],
    ['seed-op-3', 'Sofía Herrera', 'OPERATOR', 'Contadora junior'],
    ['seed-op-4', 'Daniel Ortega', 'OPERATOR', 'Auxiliar contable'],
    ['seed-op-5', 'Valeria Ríos', 'OPERATOR', 'Auxiliar fiscal'],
  ].map(([id, name, role, position]) => user(id, { name, role: role as 'ADMIN', position, email: `${id}@demo.test`, coordinatorId: 'x' }))

describe('sameValue', () => {
  it('compara arreglos como conjuntos y trata vacío como nulo', () => {
    expect(sameValue(['PM', 'PATRON'], ['PATRON', 'PM'])).toBe(true)
    expect(sameValue(undefined, [])).toBe(true)
    expect(sameValue(undefined, null)).toBe(true)
    expect(sameValue(undefined, 0)).toBe(false)
    expect(sameValue('a', 'a')).toBe(true)
  })
})

describe('planClientImport', () => {
  it('actualiza por RFC normalizado solo los campos permitidos y que cambiaron', () => {
    const existing = [client('c1', { name: 'Textil', rfc: 'gtv-150312-kd4', aliases: ['tex'], paths: ['C:/T'], accountantId: 'op1', responsibleUserId: 'sup1', monthlyFee: 5000, email: 'viejo@x.test' })]
    const plan = planClientImport([prov('GTV150312KD4', 'Textil', { igualaMensual: 6000, correo: 'viejo@x.test', telefono: '' })], existing)
    expect(plan.counts).toMatchObject({ update: 1, create: 0 })
    const [it0] = plan.items
    expect(it0).toMatchObject({ action: 'update', clientId: 'c1', matchedBy: 'RFC' })
    expect(Object.keys(it0.data).sort()).toEqual(['monthlyFee', 'rfc', 'taxpayerTypes'])
    expect(it0.data).toMatchObject({ rfc: 'GTV150312KD4', monthlyFee: 6000 })
    for (const k of Object.keys(it0.data)) expect(CLIENT_IMPORT_FIELDS).toContain(k)
  })

  it('no hay cambios cuando la plataforma ya coincide con el proveedor', () => {
    const p = prov('GTV150312KD4', 'Textil')
    const existing = [client('c1', { name: 'Textil', rfc: 'GTV150312KD4', email: p.correo, phone: p.telefono, monthlyFee: 5000, taxpayerTypes: ['PM'] })]
    expect(planClientImport([p], existing).counts).toMatchObject({ unchanged: 1, update: 0, create: 0 })
  })

  it('crea con id determinista los que no existen y omite inválidos y repetidos del proveedor', () => {
    const repetida = prov('abc-010203-xy1', 'Repetida', { tipoPersona: 'MORAL', regimenes: ['601'] })
    const plan = planClientImport([prov('ABC010203XY1', 'Nueva SA de CV'), repetida, prov('MAL', 'Mala')], [client('prov-ABC010203XY1', { rfc: 'ZZZ010101ZZ1', name: 'Otro' })])
    expect(plan.counts).toMatchObject({ create: 1, invalid: 2 })
    const created = plan.items[0]
    expect(created.clientId).toBe('prov-ABC010203XY1-2') // el id base ya estaba ocupado
    expect(created.data).toMatchObject({ name: 'Nueva SA de CV', rfc: 'ABC010203XY1', type: 'LEGAL_ENTITY', status: 'ACTIVE', monthlyFee: 5000 })
    expect(plan.items[1].reason).toMatch(/repetido/)
  })

  it('vincula por razón social a un cliente sin RFC en vez de duplicarlo', () => {
    const plan = planClientImport([prov('GTV150312KD4', 'GRUPO TEXTIL DEL VALLE, S.A. DE C.V.')], seedClients())
    expect(plan.items[0]).toMatchObject({ action: 'update', clientId: 'seed-cli-1', matchedBy: 'NAME' })
    expect(plan.items[0].data.rfc).toBe('GTV150312KD4')
  })

  it('marca conflicto si la razón social existe con otro RFC, y lo resuelve con la decisión de la administradora', () => {
    const existing = [client('c1', { name: 'Grupo Textil del Valle SA de CV', rfc: 'TVX100101A0B' })]
    const p = [prov('GTV150312KD4', 'Grupo Textil del Valle SA de CV')]
    const plan = planClientImport(p, existing)
    expect(plan.items[0]).toMatchObject({ action: 'conflict', candidates: [{ id: 'c1', rfc: 'TVX100101A0B' }] })
    expect(plan.counts.create).toBe(0)

    const linked = planClientImport(p, existing, { GTV150312KD4: { kind: 'link', clientId: 'c1' } })
    expect(linked.items[0]).toMatchObject({ action: 'update', clientId: 'c1', matchedBy: 'LINK' })
    expect(linked.items[0].changes.find((c) => c.field === 'rfc')).toEqual({ field: 'rfc', before: 'TVX100101A0B', after: 'GTV150312KD4' })

    const created = planClientImport(p, existing, { GTV150312KD4: { kind: 'create' } })
    expect(created.items[0]).toMatchObject({ action: 'create', clientId: 'prov-GTV150312KD4' })

    const stale = planClientImport(p, existing, { GTV150312KD4: { kind: 'link', clientId: 'no-existe' } })
    expect(stale.items[0].action).toBe('conflict')
  })

  it('no deja que dos registros del proveedor tomen el mismo cliente ni importa RFC repetidos en la plataforma', () => {
    const existing = [client('c1', { name: 'Doble', rfc: '' }), client('d1', { rfc: 'DUP010101AA1' }), client('d2', { rfc: 'DUP010101AA1' })]
    const plan = planClientImport([prov('AAA010101AA1', 'Doble'), prov('BBB010101BB1', 'Doble'), prov('DUP010101AA1', 'X')], existing)
    expect(plan.items.map((i) => i.action)).toEqual(['update', 'create', 'conflict'])
    expect(plan.items[2].reason).toMatch(/2 clientes/)
  })

  it('con los datos de prueba del simulador: 4 clientes del seed se completan, 9 se crean y 1 es inválido', () => {
    const plan = planClientImport(clientesDemo, seedClients())
    expect(plan.counts).toEqual({ create: 9, update: 4, unchanged: 0, conflict: 0, invalid: 1 })
    expect(plan.items.filter((i) => i.action === 'update').every((i) => i.matchedBy === 'NAME')).toBe(true)
    expect(plan.items.find((i) => i.action === 'invalid')?.label).toBe('Servicios Integrales Omega SA de CV')
    expect(plan.items.find((i) => i.rfc === 'PTR210405JK2')?.action).toBe('create')
  })
})

describe('importClients', () => {
  it('importar dos veces no duplica ni cambia nada la segunda vez, y deja bitácora en ambas', async () => {
    const store = new MemoryStore(seedClients())
    const api = fakeApi(clientesDemo)
    const audit = recordingAudit()
    const deps = { api, store, audit, now: () => 1_800_000_000_000 }

    const first = await importClients(deps, admin)
    expect(first.counts).toMatchObject({ create: 9, update: 4 })
    expect(store.clients.size).toBe(13)

    const second = await importClients(deps, admin)
    expect(second.counts).toEqual({ create: 0, update: 0, unchanged: 13, conflict: 0, invalid: 1 })
    expect(store.clients.size).toBe(13)
    expect(store.writes).toBe(1) // la segunda corrida no escribe

    const rfcs = [...store.clients.values()].map((c) => c.rfc)
    expect(new Set(rfcs).size).toBe(rfcs.length)

    expect(audit.calls).toHaveLength(2)
    expect(audit.calls.every((c) => c.actorId === admin.id && c.entity === 'proveedor' && c.entityId === 'clientes' && c.action === 'importar clientes')).toBe(true)
    expect(audit.calls[0].after).toMatchObject({ creados: 9, actualizados: 4, invalidos: 1 })
  })

  it('no pisa aliases, rutas, contador de cartera ni responsable', async () => {
    const store = new MemoryStore(seedClients())
    await importClients({ api: fakeApi(clientesDemo), store, audit: recordingAudit() }, admin)
    const textil = store.clients.get('seed-cli-1')!
    expect(textil).toMatchObject({ aliases: ['textil'], paths: ['C:/Clientes/Textil'], accountantId: 'seed-op-1', responsibleUserId: 'seed-sup-1' })
    expect(textil).toMatchObject({ rfc: 'GTV150312KD4', monthlyFee: 12500, taxpayerTypes: ['PM', 'PATRON'] })
    const nuevo = store.clients.get('prov-PTR210405JK2')!
    expect(nuevo).toMatchObject({ name: 'Panadería El Trigal SA de CV', status: 'ACTIVE', createdAt: expect.any(Number), updatedAt: expect.any(Number) })
    expect(nuevo).not.toHaveProperty('aliases')
    expect(nuevo).not.toHaveProperty('accountantId')
  })

  it('si el proveedor falla, no escribe y deja la bitácora del intento', async () => {
    const store = new MemoryStore(seedClients())
    const api = fakeApi()
    api.getClients = async () => {
      throw new Error('sin conexión')
    }
    const audit = recordingAudit()
    await expect(importClients({ api, store, audit }, admin)).rejects.toThrow('sin conexión')
    expect(store.writes).toBe(0)
    expect(audit.calls).toEqual([expect.objectContaining({ actorId: 'adm', action: 'importar clientes (falló)' })])
  })
})

describe('colaboradores', () => {
  it('actualiza por correo, lista los que faltan y no crea cuentas', () => {
    const users = [user('u1', { email: 'Ana@Demo.test', name: 'Ana', level: 2 }), superuser]
    const plan = planUserImport(
      [
        { correo: 'ana@demo.test', nombre: 'Ana López', puesto: 'Contadora', nivel: 3, horasSemana: 40, estatus: 'ACTIVO' },
        { correo: 'nuevo@demo.test', nombre: 'Nuevo', nivel: 1, estatus: 'ACTIVO' },
        { correo: 'baja@demo.test', nombre: 'Baja', estatus: 'BAJA' },
        { correo: 'su@demo.test', nombre: 'Súper', estatus: 'ACTIVO' },
        { correo: 'ana@demo.test', nombre: 'Repetida', estatus: 'ACTIVO' },
      ],
      users,
      admin
    )
    expect(plan.items.map((i) => i.action)).toEqual(['update', 'missing', 'skipped', 'forbidden', 'invalid'])
    expect(plan.items[0].data).toEqual({ name: 'Ana López', position: 'Contadora', level: 3, weeklyHours: 40 })
    for (const k of Object.keys(plan.items[0].data)) expect(USER_IMPORT_FIELDS).toContain(k)
    expect(plan.items[1].provider).toMatchObject({ name: 'Nuevo', level: 1 })
    // Un superusuario sí puede actualizar a otro superusuario.
    expect(planUserImport([{ correo: 'su@demo.test', nombre: 'Súper', estatus: 'ACTIVO' }], users, superuser).items[0].action).toBe('update')
  })

  it('avisa si alguien está de baja en el proveedor pero activo en la plataforma, sin desactivarlo', () => {
    const plan = planUserImport([{ correo: 'u1@demo.test', nombre: 'Usuario u1', estatus: 'BAJA' }], [user('u1')], admin)
    expect(plan.items[0].action).toBe('unchanged')
    expect(plan.items[0].warnings.join(' ')).toMatch(/desactívalo en Usuarios/)
    expect(plan.items[0].data).not.toHaveProperty('active')
  })

  it('con los datos del simulador: 8 se actualizan, 2 por dar de alta, 1 baja; la segunda vez no cambia nada', async () => {
    const store = new MemoryStore([], seedUsers())
    const audit = recordingAudit()
    const deps = { api: fakeApi([], colaboradoresDemo), store, audit }
    const first = await importUsers(deps, admin)
    expect(first.counts).toMatchObject({ update: 8, missing: 2, skipped: 1, forbidden: 0, invalid: 0 })
    expect(store.users.size).toBe(8)
    expect(store.users.get('seed-op-2')).toMatchObject({ position: 'Contador semisenior', level: 3, weeklyHours: 40, role: 'OPERATOR', coordinatorId: 'x', active: true })

    const second = await importUsers(deps, admin)
    expect(second.counts).toMatchObject({ update: 0, unchanged: 8, missing: 2 })
    expect(store.writes).toBe(1)
    expect(audit.calls.map((c) => [c.actorId, c.entityId, c.action])).toEqual([
      ['adm', 'colaboradores', 'importar colaboradores'],
      ['adm', 'colaboradores', 'importar colaboradores'],
    ])
    expect(audit.calls[0].after).toMatchObject({ actualizados: 8, porDarDeAlta: ['jorge.pacheco@despacho-demo.test', 'carla.mendez@despacho-demo.test'] })
  })
})
