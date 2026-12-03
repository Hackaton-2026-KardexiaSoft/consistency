import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowRight, CalendarDays, CalendarRange, CircleAlert, ClipboardList, Clock3, Printer,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import { where } from 'firebase/firestore'
import { homeRouteForRole, useAuth } from '../../hooks/useAuth'
import { tasksService } from '../tasks/tasksService'
import { isOverdue } from '../tasks/TasksPage'
import { clientsService } from '../clients/clientsService'
import {
  isObligationDueBy, obligationAgendaCutoff, obligationsService, OBLIGATION_AGENDA_DAYS,
} from '../obligations/obligationsService'
import { startOfWeek, timeEntriesService, WEEKLY_GOAL_SECONDS } from '../timeTracker/timeTrackerService'
import { clientRatesService } from '../billing/ratesService'
import { useUsers } from '../users/useUsers'
import { entryLevel, estimatedCharge, unpricedSeconds, formatCompactMoney, formatHours } from '../../services/billing'
import { currentMonthValue, entryDate, inRange, monthOptions, monthRange, shortDate } from '../../services/period'
import type { Client, ClientRate, Obligation, Task, TimeEntry } from '../../models'

function ActionMetric({ to, label, value, detail, icon: Icon, urgent = false, wide = false }: {
  to: string
  label: string
  value: ReactNode
  detail: string
  icon: LucideIcon
  urgent?: boolean
  wide?: boolean
}) {
  return (
    <Link to={to} className={`group flex min-w-0 flex-col gap-2 rounded-xl border border-solid border-border bg-surface p-3 text-foreground no-underline transition-colors hover:border-focus sm:p-4 ${wide ? 'col-span-2 xl:col-span-1' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <div className={`grid size-9 shrink-0 place-items-center rounded-lg ${urgent ? 'bg-red-100 text-red-800' : 'bg-brand-soft text-brand'}`}>
          <Icon size={18} aria-hidden="true" />
        </div>
        <ArrowRight size={16} aria-hidden="true" className="shrink-0 text-muted group-hover:text-brand" />
      </div>
      <span className="text-sm leading-snug font-semibold">{label}</span>
      <strong className={`text-2xl leading-none tabular-nums sm:text-3xl ${urgent ? 'text-red-800' : 'text-brand'}`}>{value}</strong>
      <span className="text-xs leading-snug text-muted">{detail}</span>
    </Link>
  )
}

function Bars({ rows }: { rows: { key: string; name: string; seconds: number }[] }) {
  const max = Math.max(1, ...rows.map(r => r.seconds))
  if (rows.length === 0) return <p className="m-0 text-sm text-muted">Sin horas registradas en el periodo.</p>
  return (
    <ul className="m-0 grid list-none gap-3 p-0">
      {rows.map(r => (
        <li key={r.key} className="grid grid-cols-[minmax(4.5rem,1fr)_minmax(1rem,1.8fr)_auto] items-center gap-2 text-sm">
          <span className="truncate" title={r.name}>{r.name}</span>
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-brand-soft">
            <div className="h-full rounded-full bg-accent" style={{ width: `${(r.seconds / max) * 100}%` }} />
          </div>
          <span className="text-right text-muted tabular-nums">{formatHours(r.seconds)}</span>
        </li>
      ))}
    </ul>
  )
}

function dueLabel(value: string): string {
  const date = new Date(value + 'T00:00:00')
  return Number.isNaN(date.getTime()) ? value : shortDate(date.getTime())
}

const itemClass = 'flex min-h-12 items-center justify-between gap-3 rounded-lg px-2 py-2 text-foreground no-underline hover:bg-canvas'
const quietLink = 'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg text-sm font-semibold text-brand no-underline hover:underline'

export default function DashboardPage() {
  const { profile } = useAuth()
  const users = useUsers()
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [clients, setClients] = useState<Client[]>([])
  const [obligations, setObligations] = useState<Obligation[] | null>(null)
  const [entries, setEntries] = useState<TimeEntry[] | null>(null)
  const [rates, setRates] = useState<ClientRate[] | null>(null)
  const [loadError, setLoadError] = useState(false)

  const [period, setPeriod] = useState(currentMonthValue())
  const [employee, setEmployee] = useState('')
  const [clientId, setClientId] = useState('')

  const isOperator = profile?.role === 'OPERATOR'
  const userId = profile?.id

  useEffect(() => {
    const fail = () => setLoadError(true)
    const stopTasks = tasksService.subscribe(setTasks, [], fail)
    const stopClients = clientsService.subscribe(setClients, [], fail)
    const stopObligations = obligationsService.subscribe(setObligations, [], fail)
    return () => { stopTasks(); stopClients(); stopObligations() }
  }, [])

  useEffect(() => {
    if (!userId) return
    const filters = isOperator ? [where('userId', '==', userId)] : []
    return timeEntriesService.subscribe(setEntries, filters, () => setLoadError(true))
  }, [userId, isOperator])

  useEffect(() => {
    if (!userId || isOperator) return
    return clientRatesService.subscribe(setRates, [], () => setLoadError(true))
  }, [userId, isOperator])

  const { current, totalSeconds, previousSeconds } = useMemo(() => {
    const filtered = (entries ?? []).filter(e =>
      e.status === 'STOPPED' && (!clientId || e.clientId === clientId) && (!employee || e.userId === employee)
    )
    const currentRange = monthRange(period)
    const previousRange = monthRange(period, -1)
    const current = filtered.filter(e => inRange(entryDate(e), currentRange))
    const previous = filtered.filter(e => inRange(entryDate(e), previousRange))
    return {
      current,
      totalSeconds: current.reduce((sum, e) => sum + e.duration, 0),
      previousSeconds: previous.reduce((sum, e) => sum + e.duration, 0),
    }
  }, [entries, period, clientId, employee])

  if (!profile) return null

  const base = homeRouteForRole(profile.role)
  const today = new Date()
  const todayKey = format(today, 'yyyy-MM-dd')
  const weekStart = startOfWeek(today)
  const cutoff = obligationAgendaCutoff(today)
  const dateHeading = today.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })

  const active = (tasks ?? []).filter(t => t.status !== 'COMPLETED' && (!isOperator || t.assignedUserId === userId))
  const overdue = active.filter(isOverdue)
  const taskQueue = [...active].sort((a, b) =>
    (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.title.localeCompare(b.title)
  )
  const agenda = (obligations ?? [])
    .filter(o => isObligationDueBy(o, cutoff) && (!isOperator || o.assignedUserId === userId))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const registeredThisWeek = (entries ?? [])
    .filter(e => e.userId === userId && e.status === 'STOPPED' && (e.endTime ?? 0) >= weekStart)
    .reduce((sum, e) => sum + e.duration, 0)
  const remaining = Math.max(0, WEEKLY_GOAL_SECONDS - registeredThisWeek)

  const delta = previousSeconds > 0 ? Math.round(((totalSeconds - previousSeconds) / previousSeconds) * 100) : null
  const group = (keyOf: (e: TimeEntry) => string, nameOf: (key: string) => string) => {
    const totals = new Map<string, number>()
    current.forEach(e => {
      const key = keyOf(e)
      totals.set(key, (totals.get(key) ?? 0) + e.duration)
    })
    return [...totals.entries()].map(([key, seconds]) => ({ key, name: nameOf(key), seconds }))
      .sort((a, b) => b.seconds - a.seconds).slice(0, 5)
  }
  const byEmployee = group(e => e.userId, key => users.find(user => user.id === key)?.name ?? '—')
  const byClient = group(e => e.clientId, key => key ? clients.find(client => client.id === key)?.name ?? '—' : 'Sin cliente')
  const adminSeconds = current.filter(e => entryLevel(e, users) === 'ADMIN').reduce((sum, e) => sum + e.duration, 0)
  const adminPct = totalSeconds > 0 ? Math.round((adminSeconds / totalSeconds) * 100) : 0
  const staffPct = totalSeconds > 0 ? 100 - adminPct : 0
  const unpriced = rates ? unpricedSeconds(current, rates) : 0
  const pendingText = loadError ? 'Datos no disponibles.' : 'Cargando…'

  return (
    <div className="min-w-0 space-y-6">
      <section className="flex flex-wrap items-end justify-between gap-4 rounded-2xl bg-[linear-gradient(110deg,var(--primary),var(--primary-hover))] px-5 py-5 text-white sm:px-7 sm:py-7 print:bg-none print:text-foreground">
        <div className="min-w-0">
          <time dateTime={todayKey} className="block text-sm font-medium text-accent first-letter:uppercase print:text-muted">{dateHeading}</time>
          <h1 className="mx-0 mt-1 mb-2 text-[1.65rem] leading-tight font-bold tracking-tight sm:text-[2rem]">
            {isOperator ? 'Mi panel' : 'Panel de control'}
          </h1>
          <p className="m-0 break-words text-sm text-white/80 print:text-muted">Hola, {profile.name}</p>
        </div>
        <Link to={`${base}/calendar`} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-solid border-white/35 px-3 text-sm font-semibold text-white no-underline hover:bg-white/12 print:hidden">
          <CalendarDays size={17} aria-hidden="true" />
          Ver calendario
        </Link>
      </section>

      {loadError && <p role="alert" className="alert alert-error">Algunos datos del panel no se pudieron cargar.</p>}

      <section aria-labelledby="pendientes-panel" className="space-y-4">
        <h2 id="pendientes-panel" className="m-0 text-xl font-semibold tracking-tight text-brand">Pendientes de trabajo</h2>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          <ActionMetric
            to={`${base}/tasks?estado=vencidas`}
            label="Tareas vencidas"
            value={tasks ? overdue.length : '—'}
            detail="Tareas activas fuera de plazo"
            icon={CircleAlert}
            urgent={overdue.length > 0}
          />
          <ActionMetric
            to={`${base}/obligations?agenda=1`}
            label="Vencimientos fiscales"
            value={obligations ? agenda.length : '—'}
            detail={`Atrasos y próximos ${OBLIGATION_AGENDA_DAYS} días`}
            icon={CalendarRange}
            urgent={agenda.some(o => o.dueDate < todayKey)}
          />
          {isOperator ? (
            <ActionMetric
              to={`${base}/time-tracker`}
              label="Tiempo por registrar"
              value={entries ? formatHours(remaining) : '—'}
              detail={`Meta semanal de ${WEEKLY_GOAL_SECONDS / 3600} h`}
              icon={Clock3}
              wide
            />
          ) : (
            <ActionMetric
              to={`${base}/tasks?estado=activas`}
              label="Tareas activas"
              value={tasks ? active.length : '—'}
              detail="Pendientes y en progreso"
              icon={ClipboardList}
              wide
            />
          )}
        </div>

        <div className="grid min-w-0 gap-4 xl:grid-cols-[1.15fr_1fr]">
          <section className="min-w-0 rounded-xl border border-solid border-border bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h3 className="m-0 text-lg font-semibold text-brand">Agenda de vencimientos</h3>
              <Link to={`${base}/obligations?agenda=1`} className={quietLink}>Ver agenda <ArrowRight size={15} aria-hidden="true" /></Link>
            </div>
            {agenda.length ? (
              <ul className="m-0 list-none divide-y divide-border p-0">
                {agenda.slice(0, 5).map(o => (
                  <li key={o.id}>
                    <Link to={`${base}/obligations?obligacion=${encodeURIComponent(o.id)}`} className={itemClass}>
                      <div className="min-w-0">
                        <div className="wrap-anywhere text-sm font-semibold">{o.name}</div>
                        <span className="text-xs text-muted">{clients.find(c => c.id === o.clientId)?.name ?? 'Cliente por identificar'}</span>
                      </div>
                      <time dateTime={o.dueDate} className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium ${o.dueDate < todayKey ? 'bg-red-100 text-red-800' : 'bg-brand-soft text-brand'}`}>
                        {o.dueDate < todayKey ? 'Vencida · ' : ''}{dueLabel(o.dueDate)}
                      </time>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="my-2 text-sm text-muted">{obligations ? 'Sin obligaciones vencidas ni próximas.' : pendingText}</p>}
          </section>

          <section className="min-w-0 rounded-xl border border-solid border-border bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h3 className="m-0 text-lg font-semibold text-brand">{isOperator ? 'Mis tareas por atender' : 'Tareas por atender'}</h3>
              <Link to={`${base}/tasks?estado=activas`} className={quietLink}>Ver tareas <ArrowRight size={15} aria-hidden="true" /></Link>
            </div>
            {taskQueue.length ? (
              <ul className="m-0 list-none divide-y divide-border p-0">
                {taskQueue.slice(0, 5).map(task => (
                  <li key={task.id}>
                    <Link to={`${base}/tasks/${task.id}`} className={itemClass}>
                      <div className="min-w-0">
                        <div className="wrap-anywhere text-sm font-semibold">{task.title}</div>
                        {!isOperator && <span className="text-xs text-muted">{users.find(u => u.id === task.assignedUserId)?.name ?? 'Sin asignar'}</span>}
                      </div>
                      <span className={`shrink-0 text-xs font-medium ${isOverdue(task) ? 'text-red-800' : 'text-muted'}`}>
                        {task.dueDate ? dueLabel(task.dueDate) : 'Sin fecha'}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="my-2 text-sm text-muted">{tasks ? 'Sin tareas pendientes.' : pendingText}</p>}
          </section>
        </div>
      </section>

      <section aria-labelledby="resumen-panel" className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="resumen-panel" className="m-0 text-xl font-semibold tracking-tight text-brand">Resumen del periodo</h2>
          <button type="button" onClick={() => window.print()} className="btn btn-ghost inline-flex min-h-10 items-center gap-2 print:hidden">
            <Printer size={16} aria-hidden="true" /> Generar PDF
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-solid border-border bg-surface p-3 sm:p-4 print:hidden">
          <label className="grid min-w-0 grow gap-1 text-xs font-medium text-muted sm:grow-0">
            Periodo
            <select className="field min-h-10 min-w-0" value={period} onChange={e => setPeriod(e.target.value)}>
              {monthOptions().map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          {!isOperator && (
            <label className="grid min-w-0 grow gap-1 text-xs font-medium text-muted sm:grow-0">
              Empleado
              <select className="field min-h-10 min-w-0 max-w-60" value={employee} onChange={e => setEmployee(e.target.value)}>
                <option value="">Todos los empleados</option>
                {users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}
              </select>
            </label>
          )}
          <label className="grid min-w-0 grow gap-1 text-xs font-medium text-muted sm:grow-0">
            Cliente
            <select className="field min-h-10 min-w-0 max-w-60" value={clientId} onChange={e => setClientId(e.target.value)}>
              <option value="">Todos los clientes</option>
              {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>

        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <div className="card">
            <h3 className="mt-0 mb-2 text-sm font-semibold text-muted">Horas totales</h3>
            <strong className="text-2xl text-brand tabular-nums">{entries ? formatHours(totalSeconds) : '—'}</strong>
            <p className="mt-1 mb-0 text-sm text-muted">{!entries ? pendingText : delta === null ? 'Sin datos del mes anterior' : `${delta >= 0 ? '+' : ''}${delta}% frente al mes anterior`}</p>
          </div>
          {!isOperator && (
            <div className="card">
              <h3 className="mt-0 mb-2 text-sm font-semibold text-muted">Cobro estimado</h3>
              <strong className="text-2xl text-brand tabular-nums">{entries && rates ? formatCompactMoney(estimatedCharge(current, rates)) : '—'}</strong>
              <p className="mt-1 mb-0 text-sm text-muted">
                {!entries || !rates ? pendingText : unpriced > 0 ? `${formatHours(unpriced)} sin tarifa definida` : 'Según la tarifa vigente por cliente'}
              </p>
            </div>
          )}
        </div>

        <div className={`grid min-w-0 gap-4 ${isOperator ? '' : 'lg:grid-cols-2'}`}>
          {!isOperator && <div className="card"><h3 className="mt-0 mb-3 text-base font-semibold text-brand">Tiempo por empleado</h3>{entries ? <Bars rows={byEmployee} /> : <p className="m-0 text-sm text-muted">{pendingText}</p>}</div>}
          <div className="card"><h3 className="mt-0 mb-3 text-base font-semibold text-brand">Tiempo por cliente</h3>{entries ? <Bars rows={byClient} /> : <p className="m-0 text-sm text-muted">{pendingText}</p>}</div>
        </div>

        {!isOperator && (
          <div className="card">
            <h3 className="mt-0 mb-3 text-base font-semibold text-brand">Distribución del tiempo</h3>
            {totalSeconds > 0 ? (
              <>
                <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full">
                  <div className="bg-brand" style={{ width: `${adminPct}%` }} />
                  <div className="bg-accent" style={{ width: `${staffPct}%` }} />
                </div>
                <div className="mt-3 flex flex-wrap gap-4 text-sm text-muted">
                  <span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="size-2.5 rounded-sm bg-brand" />Administradores · {adminPct}%</span>
                  <span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="size-2.5 rounded-sm bg-accent" />Colaboradores · {staffPct}%</span>
                </div>
              </>
            ) : <p className="m-0 text-sm text-muted">{entries ? 'Sin horas para este periodo.' : pendingText}</p>}
          </div>
        )}
      </section>
    </div>
  )
}
