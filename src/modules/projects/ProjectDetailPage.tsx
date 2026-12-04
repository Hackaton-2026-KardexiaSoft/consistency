import React, { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { where } from 'firebase/firestore'
import { projectsService } from './projectsService'
import { clientsService } from '../clients/clientsService'
import { tasksService } from '../tasks/tasksService'
import { timeEntriesService } from '../timeTracker/timeTrackerService'
import { isOverdue } from '../tasks/taskLabels'
import { ArrowLeft, CalendarRange, ListTodo, UserRound } from 'lucide-react'
import { Avatar, EmptyState, KpiCard, KpiGrid, SectionCard, ToneCell } from '../../components/ui'
import { PriorityTag, TaskStatusBadge } from '../tasks/PriorityTag'
import { taskTone } from '../tasks/taskTone'
import { useUsers } from '../users/useUsers'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { formatHours } from '../../services/billing'
import { secondsByTask, summarizeProject } from './projectStats'
import { Client, Project, ProjectStatus, Task, TimeEntry } from '../../models'

const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  PLANNED: 'Planeado', ACTIVE: 'Activo', COMPLETED: 'Completado', CANCELLED: 'Cancelado',
}

// HU-18: detalle del proyecto con sus tareas, responsables, estado y horas acumuladas.
export default function ProjectDetailPage() {
  const { projectId = '' } = useParams()
  const { profile } = useAuth()
  const users = useUsers()

  const [project, setProject] = useState<Project | null | undefined>(undefined) // undefined = cargando
  const [client, setClient] = useState<Client | null>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  const [entries, setEntries] = useState<TimeEntry[]>([])

  useEffect(() => {
    const u1 = projectsService.subscribeOne(projectId, setProject)
    const u2 = tasksService.subscribe(setTasks, [where('projectId', '==', projectId)])
    const u3 = timeEntriesService.subscribe(setEntries, [where('projectId', '==', projectId)])
    return () => { u1(); u2(); u3() }
  }, [projectId])

  useEffect(() => {
    if (!project?.clientId) { setClient(null); return }
    clientsService.getById(project.clientId).then(setClient).catch(() => setClient(null))
  }, [project?.clientId])

  const perTask = useMemo(() => secondsByTask(entries), [entries])
  const summary = useMemo(() => summarizeProject(tasks, entries), [tasks, entries])

  if (!profile) return null
  const base = homeRouteForRole(profile.role)
  const back = <Link className="mb-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-muted no-underline hover:text-ink print:hidden" to={`${base}/projects`}><ArrowLeft size={16} aria-hidden="true" /> Volver a proyectos</Link>

  if (project === undefined) return <div className="min-w-0">{back}<p role="status" className="text-muted">Cargando…</p></div>
  if (project === null) return <div className="min-w-0">{back}<p className="text-muted">El proyecto no existe o no tienes acceso a él.</p></div>

  const userName = (id: string) => (id ? users.find((u) => u.id === id)?.name ?? '—' : 'Sin asignar')
  const sortedTasks = [...tasks].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))

  const overdueCount = tasks.filter(isOverdue).length
  const hoursPct = summary.estimatedHours > 0 ? Math.round((summary.totalSeconds / 3600 / summary.estimatedHours) * 100) : 0
  const statusPill = { PLANNED: 'status-planned', ACTIVE: 'status-active', COMPLETED: 'status-completed', CANCELLED: 'status-cancelled' }

  return (
    <div className="mx-auto min-w-0 max-w-[1240px]">
      {back}
      <header className="mb-6 grid gap-2">
        <p className="eyebrow">{client?.name ?? 'Cliente'} · Proyecto</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="m-0">{project.name}</h1>
          <span className={'status-pill ' + statusPill[project.status]}>{PROJECT_STATUS_LABEL[project.status]}</span>
        </div>
        <p className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5"><UserRound size={15} aria-hidden="true" />Supervisor: <strong className="text-ink">{userName(project.supervisorId)}</strong></span>
          <span className="inline-flex items-center gap-1.5"><CalendarRange size={15} aria-hidden="true" /><span className="font-mono">{project.startDate || 'sin inicio'} → {project.endDate || 'sin fin'}</span></span>
        </p>
        {project.description && <p className="m-0 max-w-[75ch] leading-relaxed">{project.description}</p>}
      </header>

      <KpiGrid>
        <KpiCard label="Avance" value={`${summary.progressPct}%`} detail={`${summary.completedTasks} de ${summary.totalTasks} tareas completadas`}>
          <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-sm bg-subtle"><span className="block h-full bg-success" style={{ width: `${summary.progressPct}%` }} /></span>
        </KpiCard>
        <KpiCard label="Horas acumuladas" value={formatHours(summary.totalSeconds)} detail={summary.estimatedHours > 0 ? `de ${summary.estimatedHours} h estimadas` : 'Sin horas estimadas'} urgent={hoursPct > 100}>
          {summary.estimatedHours > 0 && <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-sm bg-subtle"><span className={`block h-full ${hoursPct > 100 ? 'bg-danger' : 'bg-action'}`} style={{ width: `${Math.min(100, hoursPct)}%` }} /></span>}
        </KpiCard>
        <KpiCard label="Tareas vencidas" value={overdueCount} urgent={overdueCount > 0} tag={overdueCount ? 'Atender' : undefined} detail="Requieren atención" />
      </KpiGrid>

      <SectionCard flush title="Tareas del proyecto" actions={<span className="font-mono text-sm text-muted">{tasks.length}</span>}>
        {sortedTasks.length === 0 ? (
          <div className="px-5 pb-5"><EmptyState compact icon={ListTodo} title="Este proyecto todavía no tiene tareas" /></div>
        ) : (
          <div className="min-w-0 overflow-x-auto print:overflow-visible">
            <table className="data-table rounded-none border-x-0 border-b-0">
              <thead>
                <tr><th><span className="sr-only">Semáforo</span></th><th>Tarea</th><th>Responsable</th><th>Estado</th><th>Prioridad</th><th>Vence</th><th className="num">Horas</th></tr>
              </thead>
              <tbody>
                {sortedTasks.map((t) => (
                  <tr key={t.id}>
                    <td className="w-8"><ToneCell tone={taskTone(t)} size="sm" /></td>
                    <td><Link to={`${base}/tasks/${t.id}`} className="font-semibold text-ink no-underline hover:underline">{t.title}</Link></td>
                    <td><span className="inline-flex items-center gap-2"><Avatar name={userName(t.assignedUserId)} size={24} muted={!t.assignedUserId} />{userName(t.assignedUserId)}</span></td>
                    <td><TaskStatusBadge status={t.status} overdue={isOverdue(t)} /></td>
                    <td><PriorityTag priority={t.priority} /></td>
                    <td className={`font-mono text-[0.82rem] ${isOverdue(t) ? 'font-semibold text-danger-ink' : ''}`}>{t.dueDate || '—'}</td>
                    <td className="num">
                      {formatHours(perTask.get(t.id) ?? 0)}
                      {!!t.estimatedHours && <small className="text-muted"> / {t.estimatedHours} h</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  )
}
