// @vitest-environment jsdom
// La bandeja con datos en memoria: lo que ve el contador cuando el día aún no se puede aprobar.
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, Client } from '../../../models'
import type { IdlePeriod, TrackerBlock } from '../types'
import { emptyBlock } from '../engine/consolidate'
import InboxPage from './InboxPage'

const DAY = '2026-12-03'
const h = vi.hoisted(() => ({ data: {} as Record<string, unknown[]> }))

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'op1', name: 'Andrea', role: 'OPERATOR', active: true } as AppUser }) }))
vi.mock('../../clients/clientsService', () => ({
  clientsService: { subscribe: (cb: (c: Client[]) => void) => (cb([{ id: 'c1', name: 'Café La Esquina', status: 'ACTIVE' } as Client]), () => undefined) },
}))
vi.mock('../data', async () => {
  const { DEFAULT_PARAMS } = await vi.importActual<typeof import('../types')>('../types')
  return {
    COL: { events: 'trackerEvents', blocks: 'trackerBlocks', idle: 'idlePeriods', weeks: 'weekApprovals', rules: 'classificationRules', orders: 'workOrders' },
    processDay: vi.fn(),
    useParams: () => DEFAULT_PARAMS,
    useLive: (col: string) => ({ items: h.data[col] ?? [], loading: false, error: '' }),
  }
})
vi.mock('./actions', () => ({}))
vi.mock('../simulator', () => ({ buildSimulatedDay: vi.fn(), writeSimulatedDay: vi.fn() }))

const block = (id: string, start: number, minutes: number): TrackerBlock =>
  ({ ...emptyBlock('op1', DAY, 0), id, clientId: 'c1', process: 'CONTABILIDAD', start, end: start + minutes * 60000, minutes, minutesMeasured: minutes, status: 'CONFIRMED' }) as TrackerBlock

const nine = new Date(2026, 11, 3, 9).getTime()
const lunch: IdlePeriod = {
  id: 'op1_1', userId: 'op1', date: DAY, weekKey: '2026-11-30', start: nine + 3 * 3600000, end: nine + 4 * 3600000, minutes: 60,
  reason: '', reasonNote: '', evidence: null, resolution: 'PENDING', clientId: '', process: '', blockId: '', needsReview: false, createdAt: 0, updatedAt: 0,
}

afterEach(cleanup)

describe('bandeja: día con todos los bloques confirmados uno por uno (RF-INA-05)', () => {
  it('sigue avisando que falta el motivo de la inactividad', () => {
    h.data = { trackerBlocks: [block('b1', nine, 120), block('b2', nine + 2 * 3600000, 60)], idlePeriods: [lunch] }
    render(
      <MemoryRouter initialEntries={[`/operator/inbox?date=${DAY}`]}>
        <InboxPage />
      </MemoryRouter>
    )
    expect(screen.getByText(/Para confirmar el día falta resolver: 1 inactividad\(es\) sin motivo/)).toBeTruthy()
  })
})
