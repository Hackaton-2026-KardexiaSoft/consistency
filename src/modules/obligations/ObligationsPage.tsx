import { PageHeader } from '../../components/PageHeader'

import React, { useEffect, useMemo, useState } from 'react'
import { LayoutGrid, List, Plus, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import {
  obligationsService,
  isObligationDueBy,
  obligationAgendaCutoff,
  OBLIGATION_AGENDA_DAYS,
  completeObligation,
  reassignObligation
} from './obligationsService'
import { useSemaphoreSettings } from '../calendar/semaphoreSettings'
import { clientsService } from '../clients/clientsService'
import { useUsers } from '../users/useUsers'
import { useAuth } from '../../hooks/useAuth'
import { can } from '../../services/permissions'
import { Obligation, ObligationStatus, Client } from '../../models'
import { MONTH_NAMES } from '../../services/period'
import { StatusBadge, ToneCell } from '../../components/StatusBadge'
import { TONE_STYLE } from '../../components/statusTone'
import { localDateKey, obligationTone, TONE_ORDER } from './obligationTone'
import { ObligationMatrix } from './ObligationMatrix'

const emptyForm = {
  clientId: '',
  name: '',
  status: 'PENDING' as ObligationStatus,
  dueDate: '',
  assignedUserId: ''
}

const STATUS_LABEL: Record<ObligationStatus, string> = {
  PENDING: 'Pendiente',
  IN_PROGRESS: 'En progreso',
  DONE: 'Cumplida',
  OVERDUE: 'Vencida'
}

export default function ObligationsPage() {
  const { profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const agenda = params.get('agenda') === '1'
  const selectedObligation = params.get('obligacion')
  const agendaCutoff = obligationAgendaCutoff()
  const agendaAssignee = agenda && profile?.role === 'OPERATOR' ? profile.id : null
  const { settings } = useSemaphoreSettings()
  const canManage = can(profile?.role, 'obligations.manage')

  const [items, setItems] = useState<Obligation[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const users = useUsers()

  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [form, setForm] = useState({ ...emptyForm })

  const [filters, setFilters] = useState({
    clientId: '',
    status: '',
    assignedUserId: '',
    period: ''
  })

  const [historyId, setHistoryId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const view = params.get('vista') === 'lista' || agenda || selectedObligation ? 'lista' : 'matriz'
  const setView = (next: 'matriz' | 'lista') => {
    const p = new URLSearchParams(params)
    if (next === 'lista') p.set('vista', 'lista')
    else { p.delete('vista'); p.delete('agenda'); p.delete('obligacion') }
    setParams(p, { replace: true })
  }
  const todayKey = localDateKey()
  const matrixPeriod = filters.period || todayKey.slice(0, 7)
  const matrixLabel = `${MONTH_NAMES[Number(matrixPeriod.slice(5, 7)) - 1]} ${matrixPeriod.slice(0, 4)}`

  useEffect(() => {
    const unsubO = obligationsService.subscribe((i) => {
      setItems(i)
      setLoading(false)
    })

    const unsubC = clientsService.subscribe(setClients)

    return () => {
      unsubO()
      unsubC()
    }
  }, [])

  const clientName = (id: string) =>
    clients.find((c) => c.id === id)?.name ?? '—'

  const userName = (id: string) =>
    users.find((u) => u.id === id)?.name ?? '—'

  const filtered = useMemo(
    () =>
      items
        .filter(
          (o) =>
            (!filters.clientId || o.clientId === filters.clientId) &&
            (!selectedObligation || o.id === selectedObligation) &&
            (!agenda || isObligationDueBy(o, agendaCutoff)) &&
            (!agendaAssignee || o.assignedUserId === agendaAssignee) &&
            (!filters.status || o.status === filters.status) &&
            (!filters.assignedUserId ||
              o.assignedUserId === filters.assignedUserId) &&
            (!filters.period ||
              o.dueDate?.slice(0, 7) === filters.period)
        )
        .sort((a, b) =>
          (a.dueDate || '').localeCompare(b.dueDate || '')
        ),
    [items, filters, selectedObligation, agenda, agendaCutoff, agendaAssignee]
  )

  const matrixItems = useMemo(
    () => items.filter(o =>
      o.dueDate?.slice(0, 7) === matrixPeriod &&
      (!filters.clientId || o.clientId === filters.clientId) &&
      (!filters.status || o.status === filters.status) &&
      (!filters.assignedUserId || o.assignedUserId === filters.assignedUserId) &&
      (profile?.role !== 'OPERATOR' || o.assignedUserId === profile.id)
    ),
    [items, filters, matrixPeriod, profile]
  )

  async function perform(
    id: string,
    action: () => Promise<unknown>
  ) {
    setError('')
    setBusyId(id)

    try {
      await action()
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'No fue posible guardar el cambio'
      )
    } finally {
      setBusyId(null)
    }
  }

  // Crear obligación fiscal y mostrar aviso de confirmación
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!profile || !canManage || busyId !== null) return

    setError('')
    setSuccess('')
    setBusyId('new')

    try {
      await obligationsService.create({
        ...form,
        assignedBy: profile.id,
        assignmentHistory: [],
        completionHistory: []
      })

      setForm({ ...emptyForm })

      setSuccess('¡Obligación fiscal creada correctamente!')
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'No fue posible crear la obligación fiscal.'
      )
    } finally {
      setBusyId(null)
    }
  }

  const changeStatus = (
    o: Obligation,
    status: ObligationStatus
  ) => {
    if (!profile || busyId) return

    if (status === 'DONE') {
      void perform(o.id, () =>
        completeObligation(o.id, profile.id, profile.name)
      )
    } else {
      void perform(o.id, () =>
        obligationsService.update(o.id, { status })
      )
    }
  }

  const changeAssignee = (
    o: Obligation,
    nextId: string
  ) => {
    if (
      !profile ||
      !canManage ||
      !nextId ||
      nextId === o.assignedUserId ||
      busyId
    ) {
      return
    }

    void perform(o.id, () =>
      reassignObligation(
        o.id,
        nextId,
        profile.id,
        profile.name
      )
    )
  }

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Despacho"
        title="Obligaciones fiscales"
        description={view === 'matriz'
          ? `Vencimientos de ${matrixLabel.toLowerCase()} · ${new Set(matrixItems.map(o => o.clientId)).size} clientes · ${matrixItems.length} obligaciones`
          : 'Control de obligaciones fiscales por cliente, responsable y fecha límite.'}
        actions={<>
          <div role="group" aria-label="Formato de visualización" className="inline-flex gap-0.5 rounded-[9px] bg-[#ECEAE3] p-[3px]">
            {([['matriz', 'Matriz', LayoutGrid], ['lista', 'Lista', List]] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                onClick={() => setView(key)}
                className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-[7px] border-0 px-3.5 text-sm font-semibold ${view === key ? 'bg-white text-ink shadow-[0_1px_2px_rgba(20,28,46,.15)]' : 'bg-transparent text-muted hover:text-ink'}`}
              >
                <Icon size={15} strokeWidth={1.8} aria-hidden="true" />{label}
              </button>
            ))}
          </div>
          {canManage && (
            <button type="button" className={`btn ${showForm ? 'btn-ghost' : ''}`} aria-expanded={showForm} onClick={() => setShowForm(v => !v)}>
              {showForm ? <X size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
              {showForm ? 'Cerrar' : 'Nueva obligación'}
            </button>
          )}
        </>}
      />

      {error && (
        <p role="alert" className="alert alert-error">
          {error}
        </p>
      )}

      {/* Aviso de creación exitosa */}
      {success && (
        <div
          role="status"
          className="alert alert-success font-medium"
        >
          {success}
        </div>
      )}

      {canManage && showForm && (
        <form
          className="inline-form grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] items-center gap-[0.6rem]"
          onSubmit={handleSubmit}
        >
          <select
            value={form.clientId}
            onChange={(e) => {
              setSuccess('')
              setForm({
                ...form,
                clientId: e.target.value
              })
            }}
            required
          >
            <option value="">Cliente…</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <input
            placeholder="Nombre de la obligación fiscal"
            value={form.name}
            onChange={(e) => {
              setSuccess('')
              setForm({
                ...form,
                name: e.target.value
              })
            }}
            required
          />

          <input
            type="date"
            value={form.dueDate}
            onChange={(e) => {
              setSuccess('')
              setForm({
                ...form,
                dueDate: e.target.value
              })
            }}
            required
          />

          <select
            value={form.assignedUserId}
            onChange={(e) => {
              setSuccess('')
              setForm({
                ...form,
                assignedUserId: e.target.value
              })
            }}
            required
          >
            <option value="">Responsable…</option>
            {users
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>

          <button
            type="submit"
            disabled={busyId !== null}
          >
            {busyId === 'new'
              ? 'Guardando…'
              : 'Crear obligación fiscal'}
          </button>
        </form>
      )}

      <div
        className="inline-form grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] items-center gap-[0.6rem]"
        aria-label="Filtros de obligaciones fiscales"
      >
        <select
          aria-label="Filtrar por cliente"
          value={filters.clientId}
          onChange={(e) =>
            setFilters({
              ...filters,
              clientId: e.target.value
            })
          }
        >
          <option value="">Todos los clientes</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por estado"
          value={filters.status}
          onChange={(e) =>
            setFilters({
              ...filters,
              status: e.target.value
            })
          }
        >
          <option value="">Todos los estados</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por responsable"
          value={filters.assignedUserId}
          onChange={(e) =>
            setFilters({
              ...filters,
              assignedUserId: e.target.value
            })
          }
        >
          <option value="">Todos los responsables</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>

        <input
          aria-label={view === 'matriz' ? 'Periodo de la matriz' : 'Filtrar por periodo'}
          type="month"
          value={filters.period}
          onChange={(e) =>
            setFilters({
              ...filters,
              period: e.target.value
            })
          }
        />

        <button
          type="button"
          className="btn-ghost"
          onClick={() => {
            setFilters({
              clientId: '',
              status: '',
              assignedUserId: '',
              period: ''
            })
            if (agenda || selectedObligation) {
              const next = new URLSearchParams(params)
              next.delete('agenda')
              next.delete('obligacion')
              setParams(next, { replace: true })
            }
          }}
        >
          Limpiar filtros
        </button>
      </div>

      <ul aria-label="Leyenda del semáforo" className="m-0 mb-4 flex list-none flex-wrap items-center gap-x-4 gap-y-2 p-0 text-[0.82rem] text-muted">
        {TONE_ORDER.map(t => (
          <li key={t} className="inline-flex items-center gap-1.5"><ToneCell tone={t} size="sm" decorative />{TONE_STYLE[t].label}</li>
        ))}
        {view === 'matriz' && <li className="inline-flex items-center gap-1.5"><ToneCell size="sm" decorative />No aplica</li>}
      </ul>

      {view === 'matriz' ? (
        loading ? <p>Cargando…</p> : (
          <ObligationMatrix
            obligations={matrixItems}
            clients={clients}
            settings={settings}
            today={todayKey}
            linkFor={o => `?vista=lista&obligacion=${encodeURIComponent(o.id)}`}
          />
        )
      ) : (<>
      {(agenda || selectedObligation) && (
        <p className="text-sm text-muted">{agenda ? `Agenda de vencimientos: atrasos y próximos ${OBLIGATION_AGENDA_DAYS} días.` : 'Obligación seleccionada desde el panel.'}</p>
      )}
      <p className="text-sm text-muted"><span className="font-mono font-semibold text-ink">{filtered.length}</span> obligación(es) encontrada(s)</p>

      {loading ? (
        <p>Cargando…</p>
      ) : (
        <div className="min-w-0 overflow-x-auto print:overflow-visible">
          <table className="data-table">
            <thead>
              <tr>
                <th></th>
                <th>Obligación fiscal</th>
                <th>Cliente</th>
                <th>Responsable</th>
                <th>Fecha límite</th>
                <th>Estado</th>
                <th>Cumplimiento / historial</th>
              </tr>
            </thead>

            <tbody>
              {filtered.map((o) => {
                const allowed =
                  canManage ||
                  o.assignedUserId === profile?.id

                return (
                  <tr key={o.id}>
                    <td>
                      <ToneCell tone={obligationTone(o, settings, todayKey)} size="sm" />
                    </td>

                    <td className="font-semibold">{o.name}</td>
                    <td>{clientName(o.clientId)}</td>

                    <td>
                      {canManage ? (
                        <select
                          aria-label={
                            'Responsable de ' + o.name
                          }
                          disabled={
                            busyId !== null ||
                            o.status === 'DONE'
                          }
                          value={o.assignedUserId}
                          onChange={(e) =>
                            changeAssignee(o, e.target.value)
                          }
                        >
                          <option value="">
                            Sin responsable
                          </option>
                          {users.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        userName(o.assignedUserId)
                      )}
                    </td>

                    <td className="font-mono text-[0.85rem] tabular-nums">{o.dueDate}</td>

                    <td>
                      {allowed && o.status !== 'DONE' ? (
                        <select
                          aria-label={'Estado de ' + o.name}
                          disabled={busyId !== null}
                          value={o.status}
                          onChange={(e) =>
                            changeStatus(
                              o,
                              e.target.value as ObligationStatus
                            )
                          }
                        >
                          {Object.entries(STATUS_LABEL).map(
                            ([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            )
                          )}
                        </select>
                      ) : (
                        <StatusBadge tone={obligationTone(o, settings, todayKey)} label={STATUS_LABEL[o.status]} />
                      )}
                    </td>

                    <td>
                      {o.completedAt ? (
                        <div>
                          Completada:{' '}
                          {new Date(
                            o.completedAt
                          ).toLocaleString('es-MX')}
                          <div>
                            Por:{' '}
                            {o.completedByName ||
                              userName(o.completedBy || '')}
                          </div>
                        </div>
                      ) : (
                        '—'
                      )}

                      <button
                        type="button"
                        className="chip-btn mt-1"
                        onClick={() =>
                          setHistoryId(
                            historyId === o.id ? null : o.id
                          )
                        }
                      >
                        {historyId === o.id
                          ? 'Ocultar'
                          : 'Ver'}{' '}
                        historial
                      </button>

                      {historyId === o.id && (
                        <div>
                          <strong>Reasignaciones</strong>

                          {(o.assignmentHistory || []).length ===
                          0 ? (
                            <p>
                              Sin reasignaciones registradas.
                            </p>
                          ) : (
                            <ul>
                              {o.assignmentHistory!.map(
                                (h, i) => (
                                  <li key={i}>
                                    {userName(h.fromUserId)}
                                    {' → '}
                                    {userName(h.toUserId)}
                                    {' · '}
                                    {new Date(
                                      h.changedAt
                                    ).toLocaleString('es-MX')}
                                    {' · Por '}
                                    {h.changedByName}
                                  </li>
                                )
                              )}
                            </ul>
                          )}

                          <strong>Cumplimientos</strong>

                          {(o.completionHistory || []).length ===
                          0 ? (
                            <p>
                              Sin registros de cumplimiento.
                            </p>
                          ) : (
                            <ul>
                              {o.completionHistory!.map(
                                (h, i) => (
                                  <li key={i}>
                                    {h.userName}
                                    {' · '}
                                    {new Date(
                                      h.completedAt
                                    ).toLocaleString('es-MX')}
                                  </li>
                                )
                              )}
                            </ul>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    No hay obligaciones fiscales con estos filtros.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      </>)}
    </div>
  )
}
