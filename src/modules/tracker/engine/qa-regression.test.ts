// Pruebas de regresión de los defectos encontrados en la corrida de QA del 2026-12-05.
import { describe, expect, it } from 'vitest'
import type { Client } from '../../../models'
import type { IdlePeriod, TrackerBlock, TrackerEvent } from '../types'
import { classifyClient, classifyEvents } from './classify'
import { autoBlockId, consolidate, emptyBlock, mergeBlocks, mergeWithExisting, planIdleResolution } from './consolidate'
import { dayFromParam, toDateKey } from './dates'
import { generateOrders } from './orders'
import type { AppUser } from '../../../models'

const client = (id: string, aliases: string[]): Client =>
  ({ id, name: `Cliente ${id}`, type: 'LEGAL_ENTITY', status: 'ACTIVE', email: '', phone: '', createdAt: 0, aliases }) as Client

let seq = 0
const ev = (start: number, durationSec: number, title: string): TrackerEvent => ({
  id: `e${++seq}`,
  userId: 'u1',
  deviceId: 'pc1',
  deviceName: 'PC-1',
  app: 'EXCEL.EXE',
  title,
  url: '',
  path: '',
  start,
  end: start + durationSec * 1000,
  durationSec,
  kind: 'WINDOW',
  date: toDateKey(start),
  source: 'AGENT',
  createdAt: 0,
})

const ctx = { userId: 'u1', clients: [client('A', ['esperanza'])], rules: [], orders: [], inheritWindowMin: 5 }

// Réplica de processDay (data.ts): clasifica solo los eventos nuevos y los suma a los bloques automáticos abiertos.
function processDay(all: TrackerEvent[], blocks: TrackerBlock[]): void {
  const used = new Set(blocks.flatMap((b) => b.eventIds))
  const fresh = all.filter((e) => !used.has(e.id))
  const plan = mergeWithExisting(consolidate(classifyEvents(fresh, ctx), 'u1', 0), blocks, 0, all)
  for (const c of plan.create) blocks.push({ ...c, id: `b${blocks.length + 1}` } as TrackerBlock)
  for (const u of plan.update) Object.assign(blocks.find((b) => b.id === u.id)!, u.data)
}

describe('englobe incremental (RN-03)', () => {
  const nine = new Date(2026, 11, 3, 9).getTime()

  it('los minutos no dependen de cuántas veces se procese el día', () => {
    // 30 tramos de 90 s = 45 min. Procesados uno por uno se redondeaban a 2 min cada uno (60 min).
    const events = Array.from({ length: 30 }, (_, i) => ev(nine + i * 90_000, 90, 'esperanza nomina.xlsx'))
    const blocks: TrackerBlock[] = []
    for (let i = 1; i <= events.length; i++) processDay(events.slice(0, i), blocks)
    expect(blocks).toHaveLength(1)
    expect([blocks[0].minutes, blocks[0].minutesMeasured]).toEqual([45, 45])
  })

  it('conserva los minutos que se sumaron aparte de lo medido', () => {
    const events = [ev(nine, 600, 'esperanza.xlsx'), ev(nine + 600_000, 600, 'esperanza.xlsx')]
    const blocks: TrackerBlock[] = []
    processDay(events.slice(0, 1), blocks)
    blocks[0].minutes += 5 // p. ej. inactividad mantenida en esta actividad
    processDay(events, blocks)
    expect([blocks[0].minutes, blocks[0].minutesMeasured]).toEqual([25, 20])
  })
})

describe('bandeja abierta en dos pestañas (RN-18)', () => {
  it('dos procesos simultáneos del mismo día escriben los mismos bloques, no el doble', () => {
    const nine = new Date(2026, 11, 4, 9).getTime()
    const events = [ev(nine, 600, 'esperanza.xlsx'), ev(nine + 600_000, 300, 'Bandeja - Outlook'), ev(nine + 900_000, 600, 'esperanza.xlsx')]
    // Las dos pestañas leen el día antes de que la otra escriba: los dos planes crean bloques.
    const plan = () => mergeWithExisting(consolidate(classifyEvents(events, ctx), 'u1', 0), [], 0, events).create.map(autoBlockId)
    const [tab1, tab2] = [plan(), plan()]
    expect(tab1.length).toBeGreaterThan(1)
    expect(new Set(tab1).size).toBe(tab1.length)
    expect(tab2).toEqual(tab1)
  })
})

describe('ruta raíz del cliente (RF-CLA-01)', () => {
  const at = new Date(2026, 11, 3, 9).getTime()
  const withPath = (id: string, paths: string[]) => ({ ...client(id, []), paths }) as Client

  it('una ruta que es prefijo de otra no se queda con los archivos del otro cliente', () => {
    const cs = [withPath('X', ['C:/Clientes/Beta']), withPath('Y', ['C:/Clientes/Beta Norte'])]
    const e = { ...ev(at, 60, 'nomina.xlsx - Excel'), path: String.raw`C:\Clientes\Beta Norte\Nominas\nomina.xlsx` }
    expect(classifyClient(e, cs)).toEqual({ clientId: 'Y', detection: 'PATH' })
    const own = { ...ev(at, 60, 'balanza.xlsx - Excel'), path: String.raw`C:\Clientes\Beta\balanza.xlsx` }
    expect(classifyClient(own, cs)).toEqual({ clientId: 'X', detection: 'PATH' })
  })
})

describe('fusionar bloques (RN-02, RF-CON-03)', () => {
  const blk = (id: string, clientId: string, process: string, minutes: number) =>
    ({ ...emptyBlock('u1', '2026-12-03', 0), id, clientId, process, minutes, minutesMeasured: minutes }) as TrackerBlock

  it('no pasa las horas de un cliente a otro', () => {
    expect(() => mergeBlocks([blk('a', 'A', 'IMPUESTOS', 42), blk('b', 'B', 'NOMINAS', 51)])).toThrow(/mismo cliente y proceso/)
    expect(() => mergeBlocks([blk('a', 'A', 'IMPUESTOS', 42), blk('b', 'A', 'NOMINAS', 51)])).toThrow(/mismo cliente y proceso/)
  })

  it('no devuelve los minutos de un bloque descartado o aprobado que quedó seleccionado', () => {
    const gone = { ...blk('c', 'A', 'IMPUESTOS', 30), status: 'DISCARDED' } as TrackerBlock
    expect(() => mergeBlocks([blk('a', 'A', 'IMPUESTOS', 42), gone])).toThrow(/descartados ni aprobados/)
    expect(() => mergeBlocks([blk('a', 'A', 'IMPUESTOS', 42), { ...gone, status: 'APPROVED' } as TrackerBlock])).toThrow(/descartados ni aprobados/)
  })

  it('sí une bloques del mismo cliente y proceso, o sin cliente', () => {
    expect(mergeBlocks([blk('a', 'A', 'IMPUESTOS', 42), blk('b', 'A', 'IMPUESTOS', 51)]).minutes).toBe(93)
    expect(mergeBlocks([blk('a', 'A', 'IMPUESTOS', 42), blk('b', '', 'OTROS', 8)]).minutes).toBe(50)
  })
})

describe('órdenes del mes (RF-PLA-07, RN-11)', () => {
  it('no asigna órdenes nuevas a un contador de cartera dado de baja', () => {
    const c = { ...client('A', []), accountantId: 'op1', taxpayerTypes: ['PM'] } as Client
    const op = (active: boolean) => [{ id: 'op1', name: 'op1', email: '', role: 'OPERATOR', active, level: 6, createdAt: 0 } as AppUser]
    const active = generateOrders([c], '2026-12', op(true), 0)
    expect(active.length).toBeGreaterThan(0)
    expect(active.every((o) => o.assignedUserId === 'op1')).toBe(true)
    expect(generateOrders([c], '2026-12', op(false), 0).every((o) => o.assignedUserId === '' && o.status === 'GENERATED')).toBe(true)
  })
})

describe('día de la bandeja por URL (RN-04)', () => {
  it('una fecha que no existe o futura se cambia por hoy', () => {
    const today = '2026-12-06'
    expect(['foo', '2026-13-45', '2026-02-30', '2026-12-6', '', null, '2027-01-15', '2026-12-07'].map((d) => dayFromParam(d, today))).toEqual(Array(8).fill(today))
    expect(['2026-12-06', '2026-12-05', '2024-02-29'].map((d) => dayFromParam(d, today))).toEqual(['2026-12-06', '2026-12-05', '2024-02-29'])
  })
})

describe('mantener la inactividad en la actividad anterior (RF-CON-04)', () => {
  const T = (h: number, m = 0) => new Date(2026, 11, 3, h, m).getTime()
  const blk = (id: string, process: string, start: number, end: number, minutes: number) =>
    ({ ...emptyBlock('u1', '2026-12-03', 0), id, clientId: 'A', process, start, end, minutes, minutesMeasured: minutes, status: 'SUGGESTED' }) as TrackerBlock
  const period = {
    id: 'p1', userId: 'u1', date: '2026-12-03', weekKey: '2026-11-30', start: T(10), end: T(10, 30), minutes: 30,
    reason: '', reasonNote: '', evidence: null, resolution: 'PENDING', clientId: '', process: '', blockId: '', needsReview: false, createdAt: 0, updatedAt: 0,
  } as IdlePeriod
  const keep = { reason: 'LLAMADA', reasonNote: '', resolution: 'KEEP', clientId: '', process: '' } as const
  // Contabilidad de A con eventos de 9 a 10 y de 16 a 17: el bloque del día va de 9:00 a 17:00.
  const conta = blk('conta', 'CONTABILIDAD', T(9), T(17), 120)
  const whatsapp = blk('wa', 'COMUNICACION', T(8, 50), T(8, 55), 5)

  it('suma al bloque que trabajaba justo antes aunque tenga eventos más tarde', () => {
    expect(planIdleResolution(period, keep, [conta, whatsapp]).blockId).toBe('conta')
    expect(planIdleResolution(period, keep, [conta]).update[0]).toMatchObject({ id: 'conta', data: { minutes: 150 } })
  })

  it('en empate prefiere el bloque que terminó justo al salir', () => {
    const justBefore = blk('x', 'IMPUESTOS', T(9, 30), T(10), 30)
    expect(planIdleResolution(period, keep, [conta, justBefore]).blockId).toBe('x')
  })
})
