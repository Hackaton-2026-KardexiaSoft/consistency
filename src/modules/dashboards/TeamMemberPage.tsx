import React, { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { where } from 'firebase/firestore'
import { tasksService } from '../tasks/tasksService'
import { isOverdue } from '../tasks/taskLabels'
import { ArrowLeft, Mail } from 'lucide-react'
import { Avatar, EmptyState, Field, KpiCard, KpiGrid, SectionCard, ToneCell } from '../../components/ui'
import { PriorityTag, TaskStatusBadge } from '../tasks/PriorityTag'
import { taskTone } from '../tasks/taskTone'
import { projectsService } from '../projects/projectsService'
import { clientsService } from '../clients/clientsService'
import { timeEntriesService, startOfWeek } from '../timeTracker/timeTrackerService'
import { useUsers } from '../users/useUsers'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { ROLE_LABEL } from '../../services/permissions'
import { formatHours } from '../../services/billing'
import { currentMonthValue, entryDate, monthLabel, monthOptions, monthRange } from '../../services/period'
import { Client, Project, Task, TimeEntry } from '../../models'
import { buildTeamStats, WEEKLY_TARGET_HOURS } from './teamStats'

// HU-43 (Sprint 2): detalle de un colaborador al que se llega desde el dashboard del equipo.
export default function TeamMemberPage() {
  const { userId = '' } = useParams()
  const { profile } = useAuth()
  const users = useUsers()
  const [tasks, setTasks] = useState<Task[]>([])
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [period, setPeriod] = useState(currentMonthValue())

  useEffect(() => {
    const u1 = tasksService.subscribe(setTasks, [where('assignedUserId', '==', userId)])
    const u2 = timeEntriesService.subscribe(setEntries, [where('userId', '==', userId)])
    const u3 = projectsService.subscribe(setProjects)
    const u4 = clientsService.subscribe(setClients)
    return () => { u1(); u2(); u3(); u4() }
  }, [userId])

  const member = users.find((u) => u.id === userId)
  const stats = useMemo(
    () => (member ? buildTeamStats([member], tasks, entries, startOfWeek(), monthRange(period), isOverdue)[0] : null),
    [member, tasks, entries, period]
  )

  if (!profile) return null
  const base = homeRouteForRole(profile.role)
  const back = <Link className="mb-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-muted no-underline hover:text-ink print:hidden" to={`${base}/team`}><ArrowLeft size={16} aria-hidden="true" /> Volver al panel del equipo</Link>

  if (!member || !stats) return <div className="min-w-0">{back}<p role="status" className="text-muted">Cargando o colaborador no encontrado…</p></div>

  const projectOf = (id: string) => projects.find((p) => p.id === id)
  const clientName = (id: string) => clients.find((c) => c.id === id)?.name ?? '—'
  const range = monthRange(period)
  const periodEntries = entries
    .filter((e) => e.status === 'STOPPED' && entryDate(e) >= range[0] && entryDate(e) < range[1])
    .sort((a, b) => entryDate(b) - entryDate(a))
  const openTasks = tasks.filter((t) => t.status !== 'COMPLETED').sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))
  const weekPct = Math.min(100, (stats.weekSeconds / (WEEKLY_TARGET_HOURS * 3600)) * 100)

  return (
    <div className="mx-auto min-w-0 max-w-[1240px]">
      {back}
      <header className="mb-6 flex flex-wrap items-center gap-4">
        <Avatar name={member.name} size={56} />
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="eyebrow">{member.position ?? ROLE_LABEL[member.role]}</p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="m-0">{member.name}</h1>
            {stats.runningNow && <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success-ink"><span aria-hidden="true" className="size-1.5 rounded-full bg-success motion-safe:animate-[qt-pulse_1.4s_ease-in-out_infinite]" />Cronómetro en curso</span>}
          </div>
          <a href={`mailto:${member.email}`} className="inline-flex items-center gap-1.5 text-sm text-action"><Mail size={14} aria-hidden="true" />{member.email}</a>
        </div>
        <Field label="Periodo">
          <select className="field" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {monthOptions().map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </Field>
      </header>

      <KpiGrid>
        <KpiCard label="Horas esta semana" value={formatHours(stats.weekSeconds)} detail={`Meta ${WEEKLY_TARGET_HOURS} h`}>
          <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-sm bg-subtle"><span className="block h-full bg-action" style={{ width: `${weekPct}%` }} /></span>
        </KpiCard>
        <KpiCard label={`Horas · ${monthLabel(period)}`} value={formatHours(stats.monthSeconds)} />
        <KpiCard label="Tareas activas" value={stats.activeTasks} detail={`${stats.overdueTasks} vencidas`} urgent={stats.overdueTasks > 0} />
        <KpiCard label="Completadas en el periodo" value={stats.completedInPeriod} />
      </KpiGrid>

      <div className="flex flex-wrap items-start gap-5">
        <SectionCard flush className="flex-[1_1_440px]" title="Tareas abiertas" actions={<span className="font-mono text-sm text-muted">{openTasks.length}</span>}>
          {openTasks.length === 0 ? <div className="px-5 pb-5"><EmptyState compact title="Sin tareas abiertas" /></div> : (
            <ul className="m-0 list-none p-0">
              {openTasks.map((t) => (
                <li key={t.id} className="border-0 border-t border-solid border-subtle">
                  <Link to={`${base}/tasks/${t.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-3 text-foreground no-underline hover:bg-canvas">
                    <ToneCell tone={taskTone(t)} size="sm" />
                    <span className="grid min-w-0 flex-[1_1_180px] gap-0.5"><strong className="text-sm">{t.title}</strong><small className="text-muted">{projectOf(t.projectId)?.name ?? '—'}</small></span>
                    <PriorityTag priority={t.priority} />
                    <TaskStatusBadge status={t.status} overdue={isOverdue(t)} />
                    <span className={`font-mono text-[0.78rem] ${isOverdue(t) ? 'font-semibold text-danger-ink' : 'text-muted'}`}>{t.dueDate || '—'}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard flush className="flex-[1_1_440px]" title="Registros de tiempo" description={`${monthLabel(period)} · ${periodEntries.length} registros`}>
          {periodEntries.length === 0 ? <div className="px-5 pb-5"><EmptyState compact title="Sin horas registradas en el periodo" /></div> : (
            <>
              <ul className="m-0 list-none p-0">
                {periodEntries.slice(0, 20).map((e) => (
                  <li key={e.id} className="flex items-center gap-3 border-0 border-t border-solid border-subtle px-5 py-2.5 text-sm">
                    <span className="w-14 shrink-0 font-mono text-xs text-muted">{new Date(entryDate(e)).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })}</span>
                    <span className="grid min-w-0 flex-1 gap-0.5"><span className="truncate">{e.description || '—'}</span><small className="text-muted">{clientName(e.clientId)}</small></span>
                    <span className="font-mono text-[0.85rem] font-semibold">{formatHours(e.duration)}</span>
                  </li>
                ))}
              </ul>
              {periodEntries.length > 20 && <p className="m-0 border-0 border-t border-solid border-subtle px-5 py-3 text-xs text-muted">Mostrando los 20 más recientes.</p>}
            </>
          )}
        </SectionCard>
      </div>
    </div>
  )
}
