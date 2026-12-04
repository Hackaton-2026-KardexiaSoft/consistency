import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { tasksService } from '../tasks/tasksService'
import { isOverdue } from '../tasks/taskLabels'
import { timeEntriesService, startOfWeek } from '../timeTracker/timeTrackerService'
import { useUsers } from '../users/useUsers'
import { Link } from 'react-router-dom'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { formatHours } from '../../services/billing'
import { currentMonthValue, monthOptions, monthRange } from '../../services/period'
import { ArrowUpRight, CircleAlert, UsersRound } from 'lucide-react'
import { Avatar, EmptyState, Field, FilterBar, KpiCard, KpiGrid } from '../../components/ui'
import { Task, TimeEntry } from '../../models'
import { buildTeamStats, WEEKLY_TARGET_HOURS } from './teamStats'

// HU-43: dashboard del equipo para el Supervisor (también disponible para Admin).
// Muestra, por colaborador, las horas de la semana (contra la meta de 40 h),
// las horas del periodo y el estado de sus tareas.
export default function TeamDashboardPage() {
  const { profile } = useAuth()
  const users = useUsers()
  const [tasks, setTasks] = useState<Task[]>([])
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [period, setPeriod] = useState(currentMonthValue())
  const [onlyProblems, setOnlyProblems] = useState(false)

  useEffect(() => {
    const u1 = tasksService.subscribe(setTasks)
    const u2 = timeEntriesService.subscribe(setEntries)
    return () => { u1(); u2() }
  }, [])

  // El equipo son los colaboradores activos (rol Operador).
  const members = useMemo(() => users.filter((u) => u.role === 'OPERATOR' && u.active), [users])

  const stats = useMemo(
    () => buildTeamStats(members, tasks, entries, startOfWeek(), monthRange(period), isOverdue),
    [members, tasks, entries, period]
  )

  if (!profile) return null
  const base = homeRouteForRole(profile.role)

  const rows = stats
    .filter((s) => !onlyProblems || s.overdueTasks > 0 || s.weekSeconds < (WEEKLY_TARGET_HOURS * 3600) * 0.5)
    .sort((a, b) => b.weekSeconds - a.weekSeconds)

  const totalWeek = stats.reduce((s, r) => s + r.weekSeconds, 0)
  const totalMonth = stats.reduce((s, r) => s + r.monthSeconds, 0)
  const totalActive = stats.reduce((s, r) => s + r.activeTasks, 0)
  const totalOverdue = stats.reduce((s, r) => s + r.overdueTasks, 0)
  const workingNow = stats.filter((s) => s.runningNow).length

  const target = WEEKLY_TARGET_HOURS * 3600

  return (
    <div className="min-w-0">
      <PageHeader eyebrow="Análisis" title="Panel del equipo" description={<>Horas y avance de <span className="font-mono">{members.length}</span> colaboradores activos.</>} />

      <FilterBar label="Filtros del equipo">
        <Field label="Periodo">
          <select className="field" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {monthOptions().map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </Field>
        <label className="inline-flex min-h-10 items-center gap-2 self-end text-sm">
          <input type="checkbox" className="size-4" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
          Solo con pendientes de atención
        </label>
      </FilterBar>

      <KpiGrid>
        <KpiCard label="Horas esta semana" value={formatHours(totalWeek)} detail={`Meta del equipo: ${members.length * WEEKLY_TARGET_HOURS} h`}>
          <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-sm bg-subtle"><span className="block h-full bg-action" style={{ width: `${members.length ? Math.min(100, (totalWeek / (members.length * target)) * 100) : 0}%` }} /></span>
        </KpiCard>
        <KpiCard label="Horas del periodo" value={formatHours(totalMonth)} detail={`${workingNow} ${workingNow === 1 ? 'persona' : 'personas'} con cronómetro activo`} />
        <KpiCard label="Tareas activas" value={totalActive} detail="Asignadas al equipo" />
        <KpiCard label="Tareas vencidas" value={totalOverdue} urgent={totalOverdue > 0} tag={totalOverdue ? 'Atender' : undefined} detail="Requieren atención" />
      </KpiGrid>

      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-[1.2rem]">Colaboradores</h2>
        <span className="text-sm text-muted">Semana actual contra la meta de {WEEKLY_TARGET_HOURS} h</span>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={UsersRound} title="No hay colaboradores que mostrar">{onlyProblems ? 'Nadie tiene pendientes de atención en este momento.' : 'Da de alta operadores activos para verlos aquí.'}</EmptyState>
      ) : (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-4 p-0">
          {rows.map((r) => {
            const pct = Math.min(100, (r.weekSeconds / target) * 100)
            const low = r.weekSeconds < target * 0.5
            return (
              <li key={r.user.id}>
                <Link to={`${base}/team/${r.user.id}`} className="card group grid gap-4 text-foreground no-underline hover:border-control">
                  <span className="flex items-center gap-3">
                    <Avatar name={r.user.name} size={40} />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate font-semibold">{r.user.name}</span>
                      <span className="truncate text-xs text-muted">{r.user.position ?? 'Colaborador'}</span>
                    </span>
                    {r.runningNow
                      ? <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success-ink"><span aria-hidden="true" className="size-1.5 rounded-full bg-success motion-safe:animate-[qt-pulse_1.4s_ease-in-out_infinite]" />En curso</span>
                      : <ArrowUpRight size={16} aria-hidden="true" className="text-muted group-hover:text-ink" />}
                  </span>
                  <span className="grid gap-1.5">
                    <span className="flex items-baseline justify-between text-sm">
                      <span className="text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Semana</span>
                      <span className="font-mono"><strong className="text-ink">{formatHours(r.weekSeconds)}</strong><span className="text-muted"> / {WEEKLY_TARGET_HOURS} h</span></span>
                    </span>
                    <span aria-hidden="true" className="block h-2 overflow-hidden rounded-sm bg-subtle"><span className={`block h-full ${low ? 'bg-warning' : 'bg-action'}`} style={{ width: `${pct}%` }} /></span>
                  </span>
                  <dl className="m-0 grid grid-cols-4 gap-2 border-0 border-t border-solid border-subtle pt-3 text-center">
                    {[
                      ['Periodo', formatHours(r.monthSeconds), ''],
                      ['Activas', r.activeTasks, ''],
                      ['Vencidas', r.overdueTasks, r.overdueTasks > 0 ? 'text-danger' : ''],
                      ['Hechas', r.completedInPeriod, ''],
                    ].map(([label, value, cls]) => (
                      <div key={String(label)} className="grid gap-0.5">
                        <dt className="text-[0.62rem] font-semibold tracking-[0.06em] text-muted uppercase">{label}</dt>
                        <dd className={`m-0 font-mono text-[0.95rem] font-semibold ${cls}`}>{value}</dd>
                      </div>
                    ))}
                  </dl>
                  {(r.overdueTasks > 0 || low) && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-danger-ink">
                      <CircleAlert size={13} aria-hidden="true" />
                      {r.overdueTasks > 0 ? `${r.overdueTasks} ${r.overdueTasks === 1 ? 'tarea vencida' : 'tareas vencidas'}` : 'Menos de la mitad de la meta semanal'}
                    </span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
