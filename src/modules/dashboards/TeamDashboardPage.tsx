import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { tasksService } from '../tasks/tasksService'
import { isOverdue } from '../tasks/taskLabels'
import { timeEntriesService, startOfWeek } from '../timeTracker/timeTrackerService'
import { useUsers } from '../users/useUsers'
import { Link } from 'react-router-dom'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { formatHours } from '../../services/billing'
import { currentMonthValue, entryDate, monthOptions, monthRange } from '../../services/period'
import { ChevronLeft, ChevronRight, CircleAlert, UsersRound } from 'lucide-react'
import { Avatar, EmptyState, Field } from '../../components/ui'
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
  const [weekOffset, setWeekOffset] = useState(0)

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

  const totalMonth = stats.reduce((s, r) => s + r.monthSeconds, 0)
  const totalActive = stats.reduce((s, r) => s + r.activeTasks, 0)
  const totalOverdue = stats.reduce((s, r) => s + r.overdueTasks, 0)
  const workingNow = stats.filter((s) => s.runningNow).length

  const target = WEEKLY_TARGET_HOURS * 3600
  const DAY = 86400000
  const weekStart = startOfWeek() + weekOffset * 7 * DAY
  const dayStarts = Array.from({ length: 7 }, (_, i) => weekStart + i * DAY)
  const dayLabel = (ms: number) => new Date(ms).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' })
  const weekText = `${new Date(weekStart).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })} – ${new Date(weekStart + 6 * DAY).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}`
  const hoursOf = (userId: string, start: number) => entries
    .filter(e => e.userId === userId && e.status === 'STOPPED' && entryDate(e) >= start && entryDate(e) < start + DAY)
    .reduce((sum, e) => sum + e.duration, 0) / 3600
  const matrix = rows.map(r => {
    const perDay = dayStarts.map(d => hoursOf(r.user.id, d))
    return { ...r, perDay, week: perDay.reduce((a2, b2) => a2 + b2, 0) }
  })
  const dayTotals = dayStarts.map((_, i) => matrix.reduce((sum, m) => sum + m.perDay[i], 0))
  const teamWeek = matrix.reduce((sum, m) => sum + m.week, 0)
  // Escala de calor: la intensidad se marca con luminosidad (más horas, más oscuro).
  const heat = (h: number) =>
    h === 0 ? 'bg-canvas text-muted'
    : h < 4 ? 'bg-info-soft text-info-ink'
    : h < 7 ? 'bg-info-line text-info-ink'
    : h < 9 ? 'bg-info-mid text-ink'
    : 'bg-action text-white'
  const todayStart = startOfWeek() + ((new Date().getDay() + 6) % 7) * DAY

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Análisis"
        title="Panel del equipo"
        description={<>Horas por día de <span className="font-mono">{members.length}</span> colaboradores activos · <span className="font-mono">{workingNow}</span> con cronómetro en curso.</>}
        actions={
          <Field label="Periodo de tareas">
            <select className="field" value={period} onChange={(e) => setPeriod(e.target.value)}>
              {monthOptions().map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </Field>
        }
      />

      <dl className="mb-5 flex flex-wrap gap-x-8 gap-y-3 rounded-[10px] border border-solid border-border bg-surface px-5 py-4">
        {[
          ['Horas de la semana', `${teamWeek.toFixed(1)} h`, `meta ${members.length * WEEKLY_TARGET_HOURS} h`, ''],
          ['Horas del periodo', formatHours(totalMonth), '', ''],
          ['Tareas activas', String(totalActive), '', ''],
          ['Tareas vencidas', String(totalOverdue), '', totalOverdue ? 'text-danger' : ''],
        ].map(([label, value, sub, cls]) => (
          <div key={label} className="grid gap-0.5">
            <dt className="text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">{label}</dt>
            <dd className={`m-0 font-mono text-xl font-medium ${cls}`}>{value}{sub && <span className="ml-1.5 text-xs font-normal text-muted">{sub}</span>}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="mapa-titulo">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 id="mapa-titulo" className="m-0 text-[1.2rem]">Semana del {weekText}</h2>
          <span className="flex gap-1">
            <button type="button" className="btn btn-ghost size-9 p-0" aria-label="Semana anterior" onClick={() => setWeekOffset(w => w - 1)}><ChevronLeft size={16} aria-hidden="true" /></button>
            <button type="button" className="btn btn-ghost btn-sm min-h-9" disabled={weekOffset === 0} onClick={() => setWeekOffset(0)}>Esta semana</button>
            <button type="button" className="btn btn-ghost size-9 p-0" aria-label="Semana siguiente" disabled={weekOffset >= 0} onClick={() => setWeekOffset(w => w + 1)}><ChevronRight size={16} aria-hidden="true" /></button>
          </span>
          <label className="ml-auto inline-flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
            Solo con pendientes de atención
          </label>
        </div>

        {matrix.length === 0 ? (
          <EmptyState icon={UsersRound} title="No hay colaboradores que mostrar">{onlyProblems ? 'Nadie tiene pendientes de atención en este momento.' : 'Da de alta operadores activos para verlos aquí.'}</EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-[10px] border border-solid border-border bg-surface">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <caption className="sr-only">Horas registradas por colaborador y día de la semana</caption>
              <thead>
                <tr className="text-[0.66rem] font-semibold tracking-[0.07em] text-muted uppercase">
                  <th scope="col" className="border-0 border-b border-solid border-border px-4 py-3 text-left font-semibold">Colaborador</th>
                  {dayStarts.map(d => <th key={d} scope="col" className={`border-0 border-b border-solid border-border px-1 py-3 text-center font-semibold ${d === todayStart ? 'text-action' : ''}`}>{dayLabel(d)}</th>)}
                  <th scope="col" className="border-0 border-b border-solid border-border px-3 py-3 text-left font-semibold">Semana</th>
                  <th scope="col" className="border-0 border-b border-solid border-border px-3 py-3 text-right font-semibold">Activas</th>
                  <th scope="col" className="border-0 border-b border-solid border-border px-4 py-3 text-right font-semibold">Vencidas</th>
                </tr>
              </thead>
              <tbody>
                {matrix.map(m => {
                  const pct = Math.min(100, (m.week * 3600 / target) * 100)
                  return (
                    <tr key={m.user.id} className="hover:bg-canvas">
                      <th scope="row" className="border-0 border-b border-solid border-subtle px-4 py-2 text-left font-normal">
                        <Link to={`${base}/team/${m.user.id}`} className="flex items-center gap-2.5 text-foreground no-underline hover:underline">
                          <Avatar name={m.user.name} size={30} />
                          <span className="grid min-w-0 leading-tight">
                            <span className="truncate font-semibold">{m.user.name}</span>
                            <span className="inline-flex items-center gap-1 text-xs text-muted">
                              {m.runningNow && <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />}
                              {m.runningNow ? 'Cronómetro en curso' : (m.user.position ?? 'Colaborador')}
                            </span>
                          </span>
                        </Link>
                      </th>
                      {m.perDay.map((h, i) => (
                        <td key={i} className="border-0 border-b border-solid border-subtle p-1">
                          <span className={`grid h-10 place-items-center rounded-md font-mono text-[0.8rem] font-semibold ${heat(h)}`} title={`${m.user.name} · ${dayLabel(dayStarts[i])}: ${h.toFixed(1)} h`}>
                            {h ? h.toFixed(1) : '·'}
                          </span>
                        </td>
                      ))}
                      <td className="border-0 border-b border-solid border-subtle px-3 py-2">
                        <span className="grid gap-1">
                          <span className="font-mono text-[0.82rem]"><strong>{m.week.toFixed(1)}</strong><span className="text-muted"> / {WEEKLY_TARGET_HOURS}</span></span>
                          <span aria-hidden="true" className="block h-1.5 w-24 overflow-hidden rounded-sm bg-subtle"><span className={`block h-full ${pct < 50 ? 'bg-warning' : 'bg-action'}`} style={{ width: `${pct}%` }} /></span>
                        </span>
                      </td>
                      <td className="border-0 border-b border-solid border-subtle px-3 py-2 text-right font-mono">{m.activeTasks}</td>
                      <td className={`border-0 border-b border-solid border-subtle px-4 py-2 text-right font-mono ${m.overdueTasks ? 'font-semibold text-danger' : ''}`}>
                        {m.overdueTasks > 0 && <CircleAlert size={13} aria-hidden="true" className="mr-1 inline align-[-2px]" />}{m.overdueTasks}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <th scope="row" className="px-4 py-3 text-left">Total del equipo</th>
                  {dayTotals.map((h, i) => <td key={i} className="px-1 py-3 text-center font-mono text-[0.8rem]">{h.toFixed(1)}</td>)}
                  <td className="px-3 py-3 font-mono">{teamWeek.toFixed(1)}</td>
                  <td className="px-3 py-3 text-right font-mono">{totalActive}</td>
                  <td className="px-4 py-3 text-right font-mono">{totalOverdue}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <ul aria-label="Escala de horas" className="m-0 mt-3 flex list-none flex-wrap items-center gap-x-4 gap-y-1.5 p-0 text-xs text-muted">
          {[['0 h', 'bg-canvas border border-solid border-border'], ['menos de 4 h', 'bg-info-soft'], ['4 a 7 h', 'bg-info-line'], ['7 a 9 h', 'bg-info-mid'], ['9 h o más', 'bg-action']].map(([label, cls]) => (
            <li key={label} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`size-3 rounded-sm ${cls}`} />{label}</li>
          ))}
        </ul>
      </section>
    </div>
  )
}
