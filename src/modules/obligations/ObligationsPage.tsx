import { PageHeader } from '../../components/PageHeader'

import React, { useEffect, useMemo, useState } from 'react'
import { CircleCheck, LayoutGrid, List, Plus } from 'lucide-react'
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
import { DetailPlaceholder, EmptyState, Field, Drawer, FilterBar, MasterDetail, MasterItem, SegmentedControl } from '../../components/ui'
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
  const view: 'matriz' | 'lista' = params.get('vista') === 'lista' || agenda || selectedObligation ? 'lista' : 'matriz'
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
      setShowForm(false)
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
          <SegmentedControl
            label="Formato de visualización"
            value={view}
            onChange={setView}
            options={[{ value: 'matriz', label: 'Matriz', icon: LayoutGrid }, { value: 'lista', label: 'Lista', icon: List }]}
          />
          {canManage && (
            <button type="button" className="btn" onClick={() => { setSuccess(''); setShowForm(true) }}>
              <Plus size={16} aria-hidden="true" /> Nueva obligación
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
        <Drawer
          title="Nueva obligación fiscal"
          description="Se asigna a un responsable y aparece en la matriz del mes de su fecha límite."
          onClose={() => setShowForm(false)}
          busy={busyId === 'new'}
          onSubmit={handleSubmit}
          footer={<>
            <button type="button" className="btn btn-ghost" disabled={busyId === 'new'} onClick={() => setShowForm(false)}>Cancelar</button>
            <button type="submit" className="btn" disabled={busyId !== null}>{busyId === 'new' ? 'Guardando…' : 'Crear obligación'}</button>
          </>}
        >
          <Field label="Cliente" required>
            <select className="field w-full" value={form.clientId} onChange={(e) => { setSuccess(''); setForm({ ...form, clientId: e.target.value }) }} required>
              <option value="">Selecciona un cliente</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Obligación" required>
            <input className="field w-full" placeholder="Ej. IVA mensual" value={form.name} onChange={(e) => { setSuccess(''); setForm({ ...form, name: e.target.value }) }} required />
          </Field>
          <Field label="Fecha límite" required>
            <input className="field w-full font-mono" type="date" value={form.dueDate} onChange={(e) => { setSuccess(''); setForm({ ...form, dueDate: e.target.value }) }} required />
          </Field>
          <Field label="Responsable" required>
            <select className="field w-full" value={form.assignedUserId} onChange={(e) => { setSuccess(''); setForm({ ...form, assignedUserId: e.target.value }) }} required>
              <option value="">Selecciona un responsable</option>
              {users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </Field>
        </Drawer>
      )}

      <FilterBar
        label="Filtros de obligaciones fiscales"
        actions={<button type="button" className="btn btn-ghost" onClick={() => {
          setFilters({ clientId: '', status: '', assignedUserId: '', period: '' })
          if (agenda || selectedObligation) {
            const next = new URLSearchParams(params)
            next.delete('agenda')
            next.delete('obligacion')
            setParams(next, { replace: true })
          }
        }}>Limpiar filtros</button>}
      >
        <Field label="Cliente">
          <select className="field max-w-60" value={filters.clientId} onChange={(e) => setFilters({ ...filters, clientId: e.target.value })}>
            <option value="">Todos</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Estado">
          <select className="field" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
            <option value="">Todos</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Responsable">
          <select className="field max-w-60" value={filters.assignedUserId} onChange={(e) => setFilters({ ...filters, assignedUserId: e.target.value })}>
            <option value="">Todos</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="Periodo">
          <input className="field font-mono" type="month" value={filters.period} onChange={(e) => setFilters({ ...filters, period: e.target.value })} />
        </Field>
      </FilterBar>

      <ul aria-label="Leyenda del semáforo" className="m-0 mb-4 flex list-none flex-wrap items-center gap-x-4 gap-y-2 p-0 text-[0.82rem] text-muted">
        {TONE_ORDER.map(t => (
          <li key={t} className="inline-flex items-center gap-1.5"><ToneCell tone={t} size="sm" decorative />{TONE_STYLE[t].label}</li>
        ))}
        {view === 'matriz' && <li className="inline-flex items-center gap-1.5"><ToneCell size="sm" decorative />No aplica</li>}
      </ul>

      {view === 'matriz' ? (
        loading ? <p role="status" className="text-muted">Cargando…</p> : (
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
        <p className="mt-0 text-sm text-muted">{agenda ? `Agenda de vencimientos: atrasos y próximos ${OBLIGATION_AGENDA_DAYS} días.` : 'Obligación seleccionada desde otra pantalla.'}</p>
      )}

      {loading ? (
        <p role="status" className="text-muted">Cargando…</p>
      ) : (() => {
        const current = filtered.find(o => o.id === historyId) ?? filtered[0]
        const allowed = (o: Obligation) => canManage || o.assignedUserId === profile?.id
        const detail = !current ? <DetailPlaceholder>No hay obligaciones fiscales con estos filtros.</DetailPlaceholder> : (
          <article aria-label={`Ficha de ${current.name}`} className="grid gap-5 rounded-[10px] border border-solid border-border bg-surface p-6">
            <header className="flex flex-wrap items-start gap-4">
              <ToneCell tone={obligationTone(current, settings, todayKey)} />
              <div className="grid min-w-0 flex-1 gap-1">
                <p className="eyebrow">{clientName(current.clientId)}</p>
                <h2 className="m-0 text-[1.4rem]">{current.name}</h2>
              </div>
              <span className="grid justify-items-end gap-0.5">
                <span className="text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">Fecha límite</span>
                <span className="font-mono text-lg font-semibold">{current.dueDate}</span>
              </span>
            </header>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Estado">
                {allowed(current) && current.status !== 'DONE' ? (
                  <select className="field w-full" disabled={busyId !== null} value={current.status} onChange={(e) => changeStatus(current, e.target.value as ObligationStatus)}>
                    {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                ) : <StatusBadge tone={obligationTone(current, settings, todayKey)} label={STATUS_LABEL[current.status]} />}
              </Field>
              <Field label="Responsable">
                {canManage ? (
                  <select className="field w-full" disabled={busyId !== null || current.status === 'DONE'} value={current.assignedUserId} onChange={(e) => changeAssignee(current, e.target.value)}>
                    <option value="">Sin responsable</option>
                    {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                ) : <span className="text-sm">{userName(current.assignedUserId)}</span>}
              </Field>
            </div>
            {current.completedAt ? (
              <p className="m-0 flex flex-wrap items-center gap-2 rounded-lg bg-success-soft px-4 py-3 text-sm text-success-ink">
                <CircleCheck size={16} aria-hidden="true" />Cumplida el <span className="font-mono">{new Date(current.completedAt).toLocaleString('es-MX')}</span> por {current.completedByName || userName(current.completedBy || '')}
              </p>
            ) : null}
            <section aria-label="Historial" className="grid gap-4 border-0 border-t border-solid border-border pt-4 sm:grid-cols-2">
              <div className="grid content-start gap-1.5 text-sm">
                <h3 className="m-0 text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">Reasignaciones</h3>
                {(current.assignmentHistory || []).length === 0 ? <span className="text-muted">Sin reasignaciones registradas.</span> : (
                  <ul className="m-0 grid list-none gap-1.5 p-0">
                    {current.assignmentHistory!.map((h, i) => (
                      <li key={i}>{userName(h.fromUserId)} → {userName(h.toUserId)} <span className="text-muted">· <span className="font-mono">{new Date(h.changedAt).toLocaleDateString('es-MX')}</span> · por {h.changedByName}</span></li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="grid content-start gap-1.5 text-sm">
                <h3 className="m-0 text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">Cumplimientos</h3>
                {(current.completionHistory || []).length === 0 ? <span className="text-muted">Sin registros de cumplimiento.</span> : (
                  <ul className="m-0 grid list-none gap-1.5 p-0">
                    {current.completionHistory!.map((h, i) => (
                      <li key={i}>{h.userName} <span className="text-muted">· <span className="font-mono">{new Date(h.completedAt).toLocaleDateString('es-MX')}</span></span></li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </article>
        )
        return (
          <MasterDetail
            listLabel="Obligaciones fiscales"
            toolbar={<p className="m-0 text-sm text-muted"><span className="font-mono font-semibold text-ink">{filtered.length}</span> obligación(es) · ordenadas por fecha límite</p>}
            list={filtered.length === 0 ? (
              <div className="p-4"><EmptyState compact title="No hay obligaciones fiscales con estos filtros" /></div>
            ) : (
              <ul className="m-0 max-h-[70vh] list-none overflow-y-auto p-0">
                {filtered.map(o => (
                  <MasterItem key={o.id} selected={current?.id === o.id} onSelect={() => setHistoryId(o.id)}>
                    <ToneCell tone={obligationTone(o, settings, todayKey)} size="sm" />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate text-sm font-semibold">{o.name}</span>
                      <span className="truncate text-xs text-muted">{clientName(o.clientId)} · {userName(o.assignedUserId)}</span>
                    </span>
                    <span className="font-mono text-xs text-muted">{o.dueDate}</span>
                  </MasterItem>
                ))}
              </ul>
            )}
            detail={detail}
          />
        )
      })()}
      </>)}
    </div>
  )
}
