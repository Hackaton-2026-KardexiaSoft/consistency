import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, CalendarDays, Printer } from 'lucide-react'
import { Link } from 'react-router-dom'
import { addDays, format } from 'date-fns'
import { where } from 'firebase/firestore'
import { homeRouteForRole, useAuth } from '../../hooks/useAuth'
import { tasksService } from '../tasks/tasksService'
import { isOverdue, PRIORITY_LABEL } from '../tasks/TasksPage'
import { clientsService } from '../clients/clientsService'
import { projectsService } from '../projects/projectsService'
import {
  isObligationDueBy, obligationAgendaCutoff, obligationsService, OBLIGATION_AGENDA_DAYS,
} from '../obligations/obligationsService'
import { obligationTone, TONE_ORDER, type ObligationTone } from '../obligations/obligationTone'
import { useSemaphoreSettings } from '../calendar/semaphoreSettings'
import { startOfWeek, timeEntriesService, WEEKLY_GOAL_SECONDS } from '../timeTracker/timeTrackerService'
import { clientRatesService } from '../billing/ratesService'
import { useUsers } from '../users/useUsers'
import { entryLevel, estimatedCharge, unpricedSeconds, formatCompactMoney, formatHours } from '../../services/billing'
import { currentMonthValue, entryDate, inRange, monthOptions, monthRange, MONTH_NAMES } from '../../services/period'
import { StatusBadge } from '../../components/StatusBadge'
import { TONE_STYLE, TONE_SWATCH } from '../../components/statusTone'
import type { Client, ClientRate, Obligation, Project, Task, TaskPriority, TimeEntry } from '../../models'

const TIMELINE_DAYS = 15
const DAILY_GOAL_HOURS = WEEKLY_GOAL_SECONDS / 3600 / 5
const WEEKDAYS = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE']
const PRIORITY_TONE: Record<TaskPriority, string> = {
  HIGH: 'font-semibold text-danger-ink',
  MEDIUM: 'font-semibold text-warning-ink',
  LOW: 'text-muted',
}

function Kpi({ to, label, value, detail, tag, urgent = false, children }: {
  to: string
  label: string
  value: ReactNode
  detail: string
  tag?: string
  urgent?: boolean
  children?: ReactNode
}) {
  return (
    <Link to={to} className="card group grid min-w-0 content-start gap-2.5 text-foreground no-underline hover:border-control">
      <span className="flex items-center justify-between gap-2">
        <span className="text-[0.7rem] font-semibold tracking-[0.08em] text-muted uppercase">{label}</span>
        {tag && <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-semibold text-danger-ink">{tag}</span>}
      </span>
      <strong className={`font-mono text-[2.4rem] leading-none font-medium tabular-nums ${urgent ? 'text-danger' : 'text-ink'}`}>{value}</strong>
      {children}
      <span className="text-[0.82rem] text-muted">{detail}</span>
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
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-sm bg-subtle">
            <div className="h-full rounded-sm bg-action" style={{ width: `${(r.seconds / max) * 100}%` }} />
          </div>
          <span className="text-right font-mono text-[0.8rem] text-muted tabular-nums">{formatHours(r.seconds)}</span>
        </li>
      ))}
    </ul>
  )
}

const pad2 = (n: number) => String(n).padStart(2, '0')
function dateParts(value: string) {
  const [, m, d] = value.split('-')
  return { day: d ?? '—', month: (MONTH_NAMES[Number(m) - 1] ?? '').slice(0, 3).toUpperCase() }
}

const quietLink = 'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg text-sm font-semibold text-action no-underline hover:underline'

export default function DashboardPage() {
  const { profile } = useAuth()
  const users = useUsers()
  const { settings } = useSemaphoreSettings()
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [clients, setClients] = useState<Client[]>([])
  const [projects, setProjects] = useState<Project[]>([])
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
    const stops = [
      tasksService.subscribe(setTasks, [], fail),
      clientsService.subscribe(setClients, [], fail),
      projectsService.subscribe(setProjects, [], fail),
      obligationsService.subscribe(setObligations, [], fail),
    ]
    return () => stops.forEach(stop => stop())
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
  const monthKey = todayKey.slice(0, 7)
  const weekStart = startOfWeek(today)
  const cutoff = obligationAgendaCutoff(today)
  const dateHeading = today.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const clientName = (id: string) => clients.find(c => c.id === id)?.name ?? 'Cliente por identificar'
  const userName = (id: string) => users.find(u => u.id === id)?.name ?? 'Sin responsable'
  const taskClient = (t: Task) => {
    const project = projects.find(p => p.id === t.projectId)
    return project ? clientName(project.clientId) : '—'
  }

  // ----- Tareas -----
  const active = (tasks ?? []).filter(t => t.status !== 'COMPLETED' && (!isOperator || t.assignedUserId === userId))
  const overdue = active.filter(isOverdue)
  const inProgress = active.filter(t => t.status === 'IN_PROGRESS').length
  const highOverdue = overdue.filter(t => t.priority === 'HIGH').length
  const priorityRank: Record<TaskPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }
  const taskQueue = [...active].sort((a, b) =>
    Number(isOverdue(b)) - Number(isOverdue(a)) ||
    (a.dueDate || '9999').localeCompare(b.dueDate || '9999') ||
    priorityRank[a.priority] - priorityRank[b.priority]
  )

  // ----- Obligaciones -----
  const mine = (obligations ?? []).filter(o => !isOperator || o.assignedUserId === userId)
  const pending = mine.filter(o => o.status !== 'DONE')
  const agenda = pending.filter(o => isObligationDueBy(o, cutoff)).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const lateCount = pending.filter(o => obligationTone(o, settings, todayKey) === 'late').length
  const timeline = Array.from({ length: TIMELINE_DAYS }, (_, i) => {
    const date = addDays(today, i)
    const key = format(date, 'yyyy-MM-dd')
    return { key, day: date.getDate(), count: pending.filter(o => o.dueDate === key).length, today: i === 0 }
  })
  const timelineMax = Math.max(1, ...timeline.map(d => d.count))
  const peak = timeline.reduce((best, d) => (d.count > best.count ? d : best), timeline[0])
  const nextDeadline = pending.filter(o => o.dueDate >= todayKey).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]
  const daysToNext = nextDeadline
    ? Math.round((new Date(nextDeadline.dueDate + 'T00:00:00').getTime() - new Date(todayKey + 'T00:00:00').getTime()) / 86400000)
    : null

  const monthObligations = mine.filter(o => o.dueDate?.startsWith(monthKey))
  const toneCount = TONE_ORDER.reduce((acc, tone) => {
    acc[tone] = monthObligations.filter(o => obligationTone(o, settings, todayKey) === tone).length
    return acc
  }, {} as Record<ObligationTone, number>)
  const monthTotal = monthObligations.length
  const pct = (n: number) => (monthTotal ? Math.round((n / monthTotal) * 100) : 0)

  // ----- Horas de la semana -----
  const myWeek = (entries ?? []).filter(e => e.userId === userId && e.status === 'STOPPED' && entryDate(e) >= weekStart)
  const registeredThisWeek = myWeek.reduce((sum, e) => sum + e.duration, 0)
  const remaining = Math.max(0, WEEKLY_GOAL_SECONDS - registeredThisWeek)
  const weekHours = WEEKDAYS.map((label, i) => {
    const start = weekStart + i * 86400000
    const seconds = myWeek.filter(e => inRange(entryDate(e), [start, start + 86400000])).reduce((s, e) => s + e.duration, 0)
    return { label, hours: seconds / 3600, today: format(new Date(start), 'yyyy-MM-dd') === todayKey }
  })
  const weekScale = Math.max(DAILY_GOAL_HOURS * 1.25, ...weekHours.map(d => d.hours))
  const weekPct = Math.min(100, Math.round((registeredThisWeek / WEEKLY_GOAL_SECONDS) * 100))

  // ----- Resumen del periodo (supervisión) -----
  const delta = previousSeconds > 0 ? Math.round(((totalSeconds - previousSeconds) / previousSeconds) * 100) : null
  const group = (keyOf: (e: TimeEntry) => string, nameOf: (key: string) => string) => {
    const totals = new Map<string, number>()
    current.forEach(e => totals.set(keyOf(e), (totals.get(keyOf(e)) ?? 0) + e.duration))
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
    <div className="mx-auto min-w-0 max-w-[1240px] space-y-6">
      <header className="page-heading mb-0">
        <div className="grid min-w-0 gap-1.5">
          <p className="eyebrow"><time dateTime={todayKey}>{dateHeading}</time></p>
          <h1 className="m-0">{isOperator ? 'Mi panel' : 'Panel del despacho'}</h1>
          <p className="m-0">
            {daysToNext === null
              ? `Hola, ${profile.name}. No hay vencimientos fiscales pendientes.`
              : daysToNext === 0
                ? <>Hola, {profile.name}. Hay vencimientos fiscales <strong className="font-mono text-ink">hoy</strong>.</>
                : <>Hola, {profile.name}. Faltan <strong className="font-mono text-ink">{daysToNext} {daysToNext === 1 ? 'día' : 'días'}</strong> para el próximo vencimiento fiscal.</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button type="button" onClick={() => window.print()} className="btn btn-ghost">
            <Printer size={16} strokeWidth={1.75} aria-hidden="true" /> Generar PDF
          </button>
          <Link to={`${base}/calendar`} className="btn no-underline">
            <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" /> Ver calendario
          </Link>
        </div>
      </header>

      {loadError && <p role="alert" className="alert alert-error">Algunos datos del panel no se pudieron cargar.</p>}

      <section aria-label="Indicadores" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-4">
        <Kpi
          to={`${base}/tasks?estado=vencidas`}
          label="Tareas vencidas"
          value={tasks ? pad2(overdue.length) : '—'}
          detail={highOverdue ? `${highOverdue} de prioridad alta` : 'Tareas activas fuera de plazo'}
          tag={overdue.length ? 'Atender hoy' : undefined}
          urgent={overdue.length > 0}
        />
        <Kpi
          to={`${base}/obligations?agenda=1`}
          label="Vencimientos fiscales"
          value={obligations ? pad2(agenda.length) : '—'}
          detail={lateCount ? `${lateCount} atrasadas · próximos ${OBLIGATION_AGENDA_DAYS} días` : `En los próximos ${OBLIGATION_AGENDA_DAYS} días`}
          urgent={lateCount > 0}
        />
        <Kpi
          to={`${base}/time-tracker`}
          label="Tiempo por registrar"
          value={entries ? <>{(remaining / 3600).toFixed(1)}<span className="text-lg text-muted"> h</span></> : '—'}
          detail={`${formatHours(registeredThisWeek)} de ${WEEKLY_GOAL_SECONDS / 3600} h semanales`}
        >
          <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-sm bg-subtle">
            <span className="block h-full bg-action" style={{ width: `${weekPct}%` }} />
          </span>
        </Kpi>
        <Kpi
          to={`${base}/tasks?estado=activas`}
          label="Tareas activas"
          value={tasks ? pad2(active.length) : '—'}
          detail={`${inProgress} en progreso · ${active.length - inProgress} pendientes`}
        />
      </section>

      <div className="flex flex-wrap items-start gap-4">
        <section aria-labelledby="linea-vencimientos" className="card grid min-w-0 flex-[2_1_520px] gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="linea-vencimientos" className="m-0">Línea de vencimientos</h2>
            <span className="text-sm text-muted">
              {lateCount > 0 && <span className="mr-2 font-semibold text-danger-ink">{lateCount} atrasadas ·</span>}
              Próximos {TIMELINE_DAYS} días
            </span>
          </div>
          <div
            role="img"
            aria-label={`Vencimientos por día en los próximos ${TIMELINE_DAYS} días${peak.count ? `; el día con más carga es el ${peak.day} con ${peak.count}` : ''}`}
            className="grid"
          >
            <div className="grid h-[120px] grid-cols-[repeat(15,minmax(0,1fr))] items-end gap-1 border-0 border-b border-solid border-border pb-1.5">
              {timeline.map(d => (
                <div key={d.key} className="flex h-full flex-col items-center justify-end gap-1">
                  {d.count > 0 && <span className="font-mono text-[0.7rem]">{d.count}</span>}
                  <div
                    className={`w-full rounded-t-[3px] ${d.count === 0 ? 'bg-subtle' : d.key === peak.key && d.count > 1 ? 'bg-brass' : d.today ? 'bg-action' : 'bg-[#8FA6D3]'}`}
                    style={{ height: d.count ? `${12 + (d.count / timelineMax) * 70}px` : '4px' }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-1.5 grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1">
              {timeline.map(d => (
                <span key={d.key} className={`text-center font-mono text-[0.7rem] ${d.today ? 'rounded bg-action font-semibold text-white' : d.key === peak.key && d.count > 1 ? 'font-semibold text-brass-ink' : 'text-muted'}`}>{d.day}</span>
              ))}
            </div>
          </div>
          {agenda.length ? (
            <ul className="m-0 list-none p-0">
              {agenda.slice(0, 5).map(o => {
                const { day, month } = dateParts(o.dueDate)
                return (
                  <li key={o.id} className="border-0 border-t border-solid border-subtle">
                    <Link to={`${base}/obligations?obligacion=${encodeURIComponent(o.id)}`} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 py-3 text-foreground no-underline hover:bg-canvas">
                      <span className="grid w-[52px] shrink-0 rounded-md border border-solid border-border py-1 text-center font-mono">
                        <span className="text-lg leading-tight font-semibold text-ink">{day}</span>
                        <span className="text-[0.62rem] text-muted">{month}</span>
                      </span>
                      <span className="grid min-w-0 flex-[1_1_220px] gap-0.5">
                        <span className="wrap-anywhere text-sm font-semibold">{o.name}</span>
                        <span className="text-[0.82rem] text-muted">{clientName(o.clientId)}</span>
                      </span>
                      {!isOperator && <span className="w-32 truncate text-[0.82rem] text-muted">{userName(o.assignedUserId)}</span>}
                      <StatusBadge tone={obligationTone(o, settings, todayKey)} />
                    </Link>
                  </li>
                )
              })}
            </ul>
          ) : <p className="m-0 text-sm text-muted">{obligations ? 'Sin obligaciones vencidas ni próximas.' : pendingText}</p>}
          <Link to={`${base}/obligations?agenda=1`} className={quietLink}>Ver todas las obligaciones <ArrowRight size={15} aria-hidden="true" /></Link>
        </section>

        <div className="grid min-w-0 flex-[1_1_300px] gap-4">
          <section aria-labelledby="semaforo-mes" className="card grid gap-4">
            <div className="grid gap-1">
              <h2 id="semaforo-mes" className="m-0">Semáforo de cumplimiento</h2>
              <span className="text-sm text-muted">Obligaciones de {MONTH_NAMES[today.getMonth()].toLowerCase()} · {monthTotal} en total</span>
            </div>
            {monthTotal ? (
              <>
                <div
                  role="img"
                  aria-label={TONE_ORDER.map(t => `${pct(toneCount[t])}% ${TONE_STYLE[t].label.toLowerCase()}`).join(', ')}
                  className="flex h-3.5 gap-0.5 overflow-hidden rounded"
                >
                  {TONE_ORDER.filter(t => toneCount[t]).map(t => <div key={t} className={TONE_SWATCH[t]} style={{ flex: toneCount[t] }} />)}
                </div>
                <ul className="m-0 grid list-none gap-2.5 p-0">
                  {TONE_ORDER.map(t => (
                    <li key={t} className="flex items-center gap-2.5 text-sm">
                      <span aria-hidden="true" className={`size-3 rounded-[3px] ${TONE_SWATCH[t]}`} />
                      <span className="flex-1">{TONE_STYLE[t].label}</span>
                      <span className="font-mono font-semibold">{toneCount[t]}</span>
                      <span className="w-10 text-right font-mono text-[0.8rem] text-muted">{pct(toneCount[t])}%</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : <p className="m-0 text-sm text-muted">{obligations ? 'Sin obligaciones con vencimiento este mes.' : pendingText}</p>}
          </section>

          <section aria-labelledby="horas-semana" className="card grid gap-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="horas-semana" className="m-0">Horas de la semana</h2>
              <span className="font-mono text-sm font-semibold">{(registeredThisWeek / 3600).toFixed(1)} / {WEEKLY_GOAL_SECONDS / 3600} h</span>
            </div>
            <div
              role="img"
              aria-label={weekHours.map(d => `${d.label} ${d.hours.toFixed(1)} h`).join(', ')}
              className="relative grid h-[130px] grid-cols-5 items-end gap-3.5 border-0 border-b border-solid border-border"
            >
              <span aria-hidden="true" className="absolute inset-x-0 border-0 border-t border-dashed border-brass" style={{ bottom: `${(DAILY_GOAL_HOURS / weekScale) * 120}px` }} />
              <span aria-hidden="true" className="absolute right-0 font-mono text-[0.62rem] text-brass-ink" style={{ bottom: `${(DAILY_GOAL_HOURS / weekScale) * 120 + 3}px` }}>META {DAILY_GOAL_HOURS} h</span>
              {weekHours.map(d => (
                <div key={d.label} className={`rounded-t ${d.today ? 'bg-action' : 'bg-[#C9D4EA]'}`} style={{ height: `${Math.max(2, (d.hours / weekScale) * 120)}px` }} />
              ))}
            </div>
            <div className="grid grid-cols-5 gap-3.5">
              {weekHours.map(d => <span key={d.label} className="text-center font-mono text-[0.68rem] text-muted">{d.label} · {d.hours.toFixed(1)}</span>)}
            </div>
          </section>
        </div>
      </div>

      <section aria-labelledby="tareas-prioritarias" className="card grid gap-3 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="tareas-prioritarias" className="m-0">{isOperator ? 'Mis tareas prioritarias' : 'Tareas prioritarias'}</h2>
          <Link to={`${base}/tasks?estado=activas`} className={quietLink}>Ver todas las tareas <ArrowRight size={15} aria-hidden="true" /></Link>
        </div>
        {taskQueue.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr className="text-left text-[0.68rem] tracking-[0.07em] text-muted uppercase">
                  <th className="border-0 border-b border-solid border-border px-3 py-2.5 font-semibold">Tarea</th>
                  <th className="border-0 border-b border-solid border-border px-3 py-2.5 font-semibold">Cliente</th>
                  {!isOperator && <th className="border-0 border-b border-solid border-border px-3 py-2.5 font-semibold">Responsable</th>}
                  <th className="border-0 border-b border-solid border-border px-3 py-2.5 font-semibold">Prioridad</th>
                  <th className="border-0 border-b border-solid border-border px-3 py-2.5 font-semibold">Vence</th>
                  <th className="border-0 border-b border-solid border-border px-3 py-2.5 font-semibold">Estado</th>
                </tr>
              </thead>
              <tbody>
                {taskQueue.slice(0, 6).map(t => {
                  const late = isOverdue(t)
                  const tone: ObligationTone = late ? 'late' : t.status === 'IN_PROGRESS' ? 'progress' : 'soon'
                  const label = late ? 'Vencida' : t.status === 'IN_PROGRESS' ? 'En progreso' : 'Pendiente'
                  return (
                    <tr key={t.id} className="hover:bg-canvas">
                      <td className="border-0 border-b border-solid border-subtle px-3 py-3 font-semibold">
                        <Link to={`${base}/tasks/${t.id}`} className="text-foreground no-underline hover:underline">{t.title}</Link>
                      </td>
                      <td className="border-0 border-b border-solid border-subtle px-3 py-3 text-muted">{taskClient(t)}</td>
                      {!isOperator && <td className="border-0 border-b border-solid border-subtle px-3 py-3 text-muted">{userName(t.assignedUserId)}</td>}
                      <td className={`border-0 border-b border-solid border-subtle px-3 py-3 text-[0.82rem] ${PRIORITY_TONE[t.priority]}`}>{PRIORITY_LABEL[t.priority]}</td>
                      <td className={`border-0 border-b border-solid border-subtle px-3 py-3 font-mono text-[0.82rem] ${late ? 'font-semibold text-danger-ink' : ''}`}>
                        {t.dueDate ? (() => { const { day, month } = dateParts(t.dueDate); return `${day} ${month}` })() : 'Sin fecha'}
                      </td>
                      <td className="border-0 border-b border-solid border-subtle px-3 py-3"><StatusBadge tone={tone} label={label} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="m-0 text-sm text-muted">{tasks ? 'Sin tareas pendientes.' : pendingText}</p>}
      </section>

      <section aria-labelledby="resumen-panel" className="min-w-0 space-y-4 pt-2">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="grid gap-1">
              <p className="eyebrow">Análisis</p>
              <h2 id="resumen-panel" className="m-0 text-[1.45rem]">Resumen del periodo</h2>
            </div>
            <div className="flex flex-wrap items-end gap-3 print:hidden">
              <label className="grid min-w-0 gap-1 text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">
                Periodo
                <select className="field min-h-10 min-w-0 normal-case" value={period} onChange={e => setPeriod(e.target.value)}>
                  {monthOptions().map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              {!isOperator && <label className="grid min-w-0 gap-1 text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">
                Empleado
                <select className="field min-h-10 max-w-60 min-w-0 normal-case" value={employee} onChange={e => setEmployee(e.target.value)}>
                  <option value="">Todos los empleados</option>
                  {users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}
                </select>
              </label>}
              <label className="grid min-w-0 gap-1 text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">
                Cliente
                <select className="field min-h-10 max-w-60 min-w-0 normal-case" value={clientId} onChange={e => setClientId(e.target.value)}>
                  <option value="">Todos los clientes</option>
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            </div>
          </div>

          <div className={`grid min-w-0 gap-4 ${isOperator ? '' : 'md:grid-cols-2'}`}>
            <div className="stat-card">
              <span className="stat-label">Horas totales</span>
              <strong className="stat-value">{entries ? formatHours(totalSeconds) : '—'}</strong>
              <span className="stat-sub">{!entries ? pendingText : delta === null ? 'Sin datos del mes anterior' : `${delta >= 0 ? '+' : ''}${delta}% frente al mes anterior`}</span>
            </div>
            {!isOperator && <div className="stat-card">
              <span className="stat-label">Cobro estimado</span>
              <strong className="stat-value">{entries && rates ? formatCompactMoney(estimatedCharge(current, rates)) : '—'}</strong>
              <span className="stat-sub">{!entries || !rates ? pendingText : unpriced > 0 ? `${formatHours(unpriced)} sin tarifa definida` : 'Según la tarifa vigente por cliente'}</span>
            </div>}
          </div>

          <div className={`grid min-w-0 gap-4 ${isOperator ? '' : 'lg:grid-cols-2'}`}>
            {!isOperator && <div className="card"><h3 className="mt-0 mb-3 font-display text-base font-semibold text-ink">Tiempo por empleado</h3>{entries ? <Bars rows={byEmployee} /> : <p className="m-0 text-sm text-muted">{pendingText}</p>}</div>}
            <div className="card"><h3 className="mt-0 mb-3 font-display text-base font-semibold text-ink">Tiempo por cliente</h3>{entries ? <Bars rows={byClient} /> : <p className="m-0 text-sm text-muted">{pendingText}</p>}</div>
          </div>

          {!isOperator && <div className="card">
            <h3 className="mt-0 mb-3 font-display text-base font-semibold text-ink">Distribución del tiempo</h3>
            {totalSeconds > 0 ? (
              <>
                <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded">
                  <div className="bg-ink" style={{ width: `${adminPct}%` }} />
                  <div className="bg-brass" style={{ width: `${staffPct}%` }} />
                </div>
                <div className="mt-3 flex flex-wrap gap-4 text-sm text-muted">
                  <span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="size-2.5 rounded-sm bg-ink" />Administradores · <span className="font-mono">{adminPct}%</span></span>
                  <span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="size-2.5 rounded-sm bg-brass" />Colaboradores · <span className="font-mono">{staffPct}%</span></span>
                </div>
              </>
            ) : <p className="m-0 text-sm text-muted">{entries ? 'Sin horas para este periodo.' : pendingText}</p>}
          </div>}
        </section>
    </div>
  )
}
