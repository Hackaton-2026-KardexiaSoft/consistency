import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, CalendarDays, CheckCircle2, Clock3 } from 'lucide-react'
import { tasksService } from './tasksService'
import { projectsService } from '../projects/projectsService'
import { clientsService } from '../clients/clientsService'
import { useUsers } from '../users/useUsers'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { Task, TaskStatus, Project, Client } from '../../models'
import { STATUS_LABEL, PRIORITY_LABEL, isOverdue } from './TasksPage'
import { buildStatusPatch } from './statusHistory'
import { taskCard, taskCardTitle, taskCardMeta, taskFeedback, taskDeadline, taskDeadlineTone } from './taskStyles'
import { PageHeader } from '../../components/PageHeader'
import { TaskViewLinks } from './TaskViewLinks'
import { can } from '../../services/permissions'

const COLUMNS: TaskStatus[] = ['PENDING', 'IN_PROGRESS', 'COMPLETED']

export default function KanbanPage({ onlyMine = false }: { onlyMine?: boolean }) {
  const { profile } = useAuth()
  const users = useUsers()
  const [tasks, setTasks] = useState<Task[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [assignee, setAssignee] = useState('')
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const unsubTasks = tasksService.subscribe(items => {
      setTasks(items)
      setLoading(false)
    })
    const unsubProjects = projectsService.subscribe(setProjects)
    const unsubClients = clientsService.subscribe(setClients)

    return () => {
      unsubTasks()
      unsubProjects()
      unsubClients()
    }
  }, [])

  if (!profile) return null

  const base = homeRouteForRole(profile.role)
  const isOperator = profile.role === 'OPERATOR'

  const visible = tasks
    .filter(t => !onlyMine || t.assignedUserId === profile.id)
    .filter(t => !assignee || t.assignedUserId === assignee)
    .filter(t => t.title.toLowerCase().includes(search.trim().toLowerCase()))

  const projectOf = (id: string) => projects.find(p => p.id === id)
  const clientName = (id: string) =>
    clients.find(c => c.id === projectOf(id)?.clientId)?.name ?? '—'
  const userName = (id: string) =>
    users.find(u => u.id === id)?.name ?? 'Sin asignar'

  const moveTask = async (taskId: string, status: TaskStatus) => {
    if (busy) return

    const task = tasks.find(t => t.id === taskId)
    if (!task || task.status === status) return

    if (isOperator && task.assignedUserId !== profile.id) {
      setError('Solo puedes cambiar tus tareas asignadas.')
      return
    }

    setBusy(true)
    setError('')

    try {
      const patch = buildStatusPatch(task, status, profile)

      await tasksService.update(task.id, patch)
    } catch (err) {
      console.error('Error al mover tarea:', err)
      setError(
        'No se pudo actualizar la tarea. ' +
        'Verifica los permisos de Firestore.'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-w-0">
      <PageHeader title="Tablero Kanban" description="Consulta el avance de las tareas por estado." actions={<TaskViewLinks base={base} />} />

      <div className="toolbar">
        <input
          aria-label="Buscar tareas"
          placeholder="Buscar tarea…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />

        {!onlyMine && (
          <select
            aria-label="Filtrar por responsable"
            value={assignee}
            onChange={e => setAssignee(e.target.value)}
          >
            <option value="">Responsable: Todos</option>
            {users.map(u => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
        )}

        {can(profile.role, 'tasks.create') && <Link className="btn ml-auto inline-flex items-center justify-center gap-2 no-underline" to={`${base}/tasks?new=1`}>
          + Nueva tarea
        </Link>}
      </div>

      {error && (
        <div className={taskFeedback} role="alert">
          {error}
          <button
            type="button"
            onClick={() => setError('')}
            className="ml-3"
          >
            Cerrar
          </button>
        </div>
      )}

      {loading ? (
        <p>Cargando tareas…</p>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-3">
          {COLUMNS.map(column => {
            const columnTasks = visible.filter(t => t.status === column)

            return (
              <div
                className="min-w-0 rounded-xl border border-solid border-border bg-brand-soft/60 p-3"
                key={column}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault()
                  if (draggedId) void moveTask(draggedId, column)
                  setDraggedId(null)
                }}
              >
                <h2 className="mt-0 mb-3 flex justify-between gap-2 text-sm">
                  <span>{STATUS_LABEL[column]}</span>
                  <span className="rounded-md bg-surface px-2 text-muted tabular-nums">{columnTasks.length}</span>
                </h2>

                {columnTasks.map(task => {
                  const overdue = isOverdue(task)
                  const completed = task.status === 'COMPLETED'
                  const canMove = !isOperator || task.assignedUserId === profile.id

                  return (
                    <div
                      key={task.id}
                      draggable={canMove && !busy}
                      onDragStart={e => {
                        e.dataTransfer.effectAllowed = 'move'
                        setDraggedId(task.id)
                      }}
                      onDragEnd={() => setDraggedId(null)}
                      className={`mb-3 rounded-xl border border-solid border-border bg-surface last:mb-0 ${draggedId === task.id ? 'opacity-50' : ''}`}
                    >
                      <Link
                        className={`${taskCard} mb-0 border-0 shadow-none`}
                        to={`${base}/tasks/${task.id}`}
                      >
                        <div className={taskCardTitle}>
                          <span>{task.title}</span>
                          <span
                            className={`priority-pill priority-${(task.priority ?? 'MEDIUM').toLowerCase()}`}
                          >
                            {PRIORITY_LABEL[task.priority ?? 'MEDIUM']}
                          </span>
                        </div>

                        <div className={taskCardMeta}>
                          <span>
                            {clientName(task.projectId)} · {projectOf(task.projectId)?.name ?? '—'}
                          </span>
                          <span>{userName(task.assignedUserId)}</span>
                          <span className={overdue ? 'overdue' : ''}>
                            <CalendarDays size={13} />
                            Vence {task.dueDate || '—'}
                          </span>
                          {(task.subtasks ?? []).length > 0 && (
                            <span>
                              Subtareas {(task.subtasks ?? []).filter(s => s.done).length}/
                              {(task.subtasks ?? []).length}
                            </span>
                          )}
                        </div>

                        <div
                          className={`${taskDeadline} ${taskDeadlineTone[completed ? 'completed' : overdue ? 'overdue' : 'safe']}`}
                        >
                          {completed ? (
                            <CheckCircle2 size={14} />
                          ) : overdue ? (
                            <AlertCircle size={14} />
                          ) : (
                            <Clock3 size={14} />
                          )}
                          <span>
                            {completed
                              ? 'Completada'
                              : overdue
                                ? 'Vencida'
                                : `Vence ${task.dueDate || 'sin fecha'}`}
                          </span>
                        </div>
                      </Link>
                      {canMove && <div className="px-3 pb-3">
                        <select className="field w-full" aria-label={`Cambiar estado de ${task.title}`} value={task.status} disabled={busy}
                          onChange={event => void moveTask(task.id, event.target.value as TaskStatus)}>
                          {COLUMNS.map(status => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
                        </select>
                      </div>}
                    </div>
                  )
                })}

                {columnTasks.length === 0 && (
                  <p className="text-[0.85rem] text-muted m-0">
                    Sin tareas
                  </p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
