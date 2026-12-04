// @vitest-environment jsdom
// La pantalla completa con un almacén en memoria y un proveedor falso: importar, decidir un conflicto y enviar horas.
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser } from '../../../models'
import { monthOf, shiftMonth, todayKey } from '../engine/dates'
import type { ApprovedHoursPayload } from './contract'
import ProviderSyncPage from './ProviderSyncPage'
import type { FakeApi } from './testUtils'
import { block, client, fakeApi, MemoryStore, recordingAudit, user } from './testUtils'

const h = vi.hoisted(() => ({
  profile: null as AppUser | null,
  store: null as unknown as MemoryStore,
  api: null as unknown as FakeApi,
  audit: null as unknown as ReturnType<typeof recordingAudit>,
}))

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ profile: h.profile }) }))
vi.mock('../../clients/clientsService', () => ({ clientsService: { subscribe: () => () => undefined } }))
vi.mock('../data', () => ({ audit: (...args: Parameters<typeof h.audit>) => h.audit(...args) }))
vi.mock('./firestoreStore', () => ({
  firestoreStore: {
    listClients: () => h.store.listClients(),
    listClientFees: () => h.store.listClientFees(),
    listUsers: () => h.store.listUsers(),
    listApprovedBlocks: (month: string) => h.store.listApprovedBlocks(month),
    writeClients: (...args: Parameters<MemoryStore['writeClients']>) => h.store.writeClients(...args),
    writeClientFees: (...args: Parameters<MemoryStore['writeClientFees']>) => h.store.writeClientFees(...args),
    writeUsers: (...args: Parameters<MemoryStore['writeUsers']>) => h.store.writeUsers(...args),
  },
}))
vi.mock('./providerClient', async (importOriginal) => {
  const real = await importOriginal<typeof import('./providerClient')>()
  return {
    ...real,
    providerApi: {
      baseUrl: real.DEFAULT_PROVIDER_URL,
      ping: () => h.api.ping(),
      getClients: () => h.api.getClients(),
      getCollaborators: () => h.api.getCollaborators(),
      postApprovedHours: (p: ApprovedHoursPayload) => h.api.postApprovedHours(p),
    },
  }
})

const moral = { tipoPersona: 'MORAL', regimenes: ['601'], tieneNomina: false, correo: '', telefono: '', estatus: 'ACTIVO' }
const providerClients = [
  { ...moral, rfc: 'GTV150312KD4', razonSocial: 'Grupo Textil del Valle SA de CV', igualaMensual: 12500 },
  { ...moral, rfc: 'TRN170606T52', razonSocial: 'Transportes Rápidos del Norte SA de CV', igualaMensual: 9000 },
  { ...moral, rfc: 'CAU180921QJ7', razonSocial: 'Constructora Aurora SA de CV', igualaMensual: 18000 },
  { ...moral, rfc: 'SIO-12345', razonSocial: 'Servicios Omega' },
]
const collaborators = [
  { correo: 'ana@demo.test', nombre: 'Ana López', telefono: '3311112222', puesto: 'Contadora', nivel: 3, horasSemana: 40, estatus: 'ACTIVO' },
  { correo: 'jorge@demo.test', nombre: 'Jorge Pacheco', telefono: '', puesto: 'Auxiliar', nivel: 1, horasSemana: 40, estatus: 'ACTIVO' },
]
const lastMonth = shiftMonth(monthOf(todayKey()), -1)

function sections() {
  const [clients, users, hours] = Array.from(document.querySelectorAll('section'))
  return { clients, users, hours }
}

beforeEach(() => {
  h.profile = user('adm', { role: 'ADMIN', name: 'Admin' })
  h.audit = recordingAudit()
  h.api = fakeApi(providerClients, collaborators)
  h.store = new MemoryStore(
    [client('c1', { name: 'Grupo Textil del Valle' }), client('c2', { name: 'Constructora Aurora', rfc: 'CAU180921QJ8' })],
    [user('u1', { name: 'Ana', email: 'Ana@Demo.test' }), h.profile],
    [
      block('b1', { userId: 'u1', clientId: 'c1', month: lastMonth, date: `${lastMonth}-10`, minutes: 90, frozenCost: 480 }),
      block('b2', { userId: 'u1', clientId: '', process: 'JUNTAS_INTERNAS', month: lastMonth, date: `${lastMonth}-11`, minutes: 30, frozenCost: 160 }),
    ]
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('pantalla del proveedor', () => {
  it('importa clientes con vista previa, deja decidir el conflicto y no vuelve a escribir lo que ya está', async () => {
    const ui = userEvent.setup()
    render(<ProviderSyncPage />)
    const { clients } = sections()

    await within(clients).findByRole('button', { name: 'Aplicar importación (1 nuevos, 1 actualizaciones)' })
    expect(h.store.writes).toBe(0)
    expect(within(clients).getByText('Por razón social (no tenía RFC)')).toBeTruthy()
    expect(within(clients).getByText(/Ya existe «Constructora Aurora» con RFC CAU180921QJ8/)).toBeTruthy()

    await ui.selectOptions(within(clients).getByRole('combobox'), 'create')
    await ui.click(within(clients).getByRole('button', { name: 'Aplicar importación (2 nuevos, 1 actualizaciones)' }))

    await within(clients).findByText(/Importación aplicada: 2 nuevo\(s\), 1 actualizado\(s\), 0 sin cambios, 1 sin importar/)
    expect([...h.store.clients.keys()].sort()).toEqual(['c1', 'c2', 'prov-CAU180921QJ7', 'prov-TRN170606T52'])
    expect(h.store.clients.get('c1')).toMatchObject({ rfc: 'GTV150312KD4' })
    expect(h.store.clients.get('c1')).not.toHaveProperty('monthlyFee')
    expect(h.store.fees.get('c1')).toMatchObject({ monthlyFee: 12500, updatedBy: 'adm' })
    expect(h.store.fees.get('prov-CAU180921QJ7')).toMatchObject({ monthlyFee: 18000 })
    expect(h.store.clients.get('c2')?.rfc).toBe('CAU180921QJ8')
    expect(h.audit.calls).toEqual([expect.objectContaining({ actorId: 'adm', entity: 'proveedor', action: 'importar clientes' })])

    const again = await within(clients).findByRole('button', { name: 'Aplicar importación (0 nuevos, 0 actualizaciones)' })
    expect((again as HTMLButtonElement).disabled).toBe(true)
    expect(h.store.writes).toBe(2) // clients y clientFees, una sola vez
  })

  it('si clientFees no se deja leer, avisa y aun así importa los clientes', async () => {
    const ui = userEvent.setup()
    h.store.failFees.read = new Error('Missing or insufficient permissions.')
    render(<ProviderSyncPage />)
    const { clients } = sections()

    await within(clients).findByText(/No se pudo leer clientFees \(Missing or insufficient permissions\.\); la iguala no se importa esta vez/)
    await ui.click(within(clients).getByRole('button', { name: 'Aplicar importación (1 nuevos, 1 actualizaciones)' }))
    await within(clients).findByText(/Importación aplicada: 1 nuevo\(s\), 1 actualizado\(s\)/)
    expect(h.store.clients.get('prov-TRN170606T52')).toMatchObject({ rfc: 'TRN170606T52' })
    expect(h.store.fees.size).toBe(0)
  })

  it('actualiza colaboradores por correo y lista los que faltan sin crear cuentas', async () => {
    const ui = userEvent.setup()
    render(<ProviderSyncPage />)
    const { users } = sections()
    await ui.click(screen.getByRole('button', { name: 'Colaboradores' }))

    await within(users).findByText('Por dar de alta (1)')
    expect(within(users).getByText('jorge@demo.test')).toBeTruthy()
    await ui.click(within(users).getByRole('button', { name: 'Copiar correos' }))
    expect(await navigator.clipboard.readText()).toBe('jorge@demo.test')

    await ui.click(within(users).getByRole('button', { name: 'Aplicar importación (1 actualizaciones)' }))
    await within(users).findByText(/Importación aplicada: 1 actualizado\(s\), \d+ sin cambios, 1 por dar de alta/)
    expect(h.store.users.get('u1')).toMatchObject({ name: 'Ana López', level: 3, weeklyHours: 40, position: 'Contadora' })
    expect(h.store.users.size).toBe(2)
    expect(h.audit.calls.map((c) => c.action)).toEqual(['importar colaboradores'])
  })

  it('muestra la vista previa del mes anterior y envía exactamente eso, con acuse y bitácora', async () => {
    const ui = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<ProviderSyncPage />)
    const { hours } = sections()
    await ui.click(screen.getByRole('button', { name: 'Horas aprobadas' }))

    await within(hours).findByText('Por cliente')
    expect(within(hours).getByText(/1 bloque\(s\) sin cliente/)).toBeTruthy()
    await ui.click(within(hours).getByRole('button', { name: 'Enviar al proveedor' }))

    await within(hours).findByText(`Acuse ACU-${lastMonth}-0001`)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(h.api.sent).toHaveLength(1)
    expect(h.api.sent[0]).toMatchObject({ periodo: lastMonth, enviadoPor: 'adm', totales: { registros: 2, minutos: 120, costo: 640 } })
    expect(h.audit.calls).toEqual([expect.objectContaining({ actorId: 'adm', entityId: lastMonth, action: 'exportar horas aprobadas' })])
  })

  it('no envía si se cancela la confirmación y prueba la conexión', async () => {
    const ui = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<ProviderSyncPage />)
    await ui.click(screen.getByRole('button', { name: 'Probar conexión' }))
    await screen.findByText('Conectado · contrato 1.0.0')

    const { hours } = sections()
    await ui.click(screen.getByRole('button', { name: 'Horas aprobadas' }))
    await within(hours).findByText('Por cliente')
    await ui.click(within(hours).getByRole('button', { name: 'Enviar al proveedor' }))
    expect(h.api.sent).toHaveLength(0)
    expect(h.audit.calls).toEqual([])
  })

  it('solo ADMIN y SUPERUSER la ven', () => {
    h.profile = user('op', { role: 'OPERATOR' })
    render(<ProviderSyncPage />)
    expect(screen.getByText(/Solo la administración/)).toBeTruthy()
    expect(document.querySelector('section')).toBeNull()
  })
})
