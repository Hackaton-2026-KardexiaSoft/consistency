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
      <div>
        <div>
          <h1>Tablero Kanban</h1>
          <p className="mx-0 mt-0 mb-[1.1rem] text-[0.88rem] text-muted">
            Organiza y consulta el avance de las tareas del despacho.
          </p>
        </div>
      </div>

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

        <Link className="btn ml-auto inline-flex items-center justify-center gap-2" to={`${base}/tasks?new=1`}>
          + Nueva tarea
        </Link>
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
        <div className="grid grid-cols-[repeat(3,minmax(220px,1fr))] items-start gap-4 max-[860px]:grid-cols-1">
          {COLUMNS.map(column => {
            const columnTasks = visible.filter(t => t.status === column)

            return (
              <div
                className="min-h-[120px] rounded-xl bg-[#eef1f7] p-[0.8rem] [&>h3]:mx-0 [&>h3]:mt-0 [&>h3]:mb-[0.7rem] [&>h3]:flex [&>h3]:justify-between [&>h3]:text-[0.8rem] [&>h3]:tracking-[0.06em] [&>h3]:text-muted [&>h3]:uppercase"
                key={column}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault()
                  if (draggedId) void moveTask(draggedId, column)
                  setDraggedId(null)
                }}
              >
                <h3>
                  <span>{STATUS_LABEL[column]}</span>
                  <span>{columnTasks.length}</span>
                </h3>

                {columnTasks.map(task => {
                  const overdue = isOverdue(task)
                  const completed = task.status === 'COMPLETED'

                  return (
                    <div
                      key={task.id}
                      draggable={!busy}
                      onDragStart={e => {
                        e.dataTransfer.effectAllowed = 'move'
                        setDraggedId(task.id)
                      }}
                      onDragEnd={() => setDraggedId(null)}
                      className={`${busy ? 'cursor-wait' : 'cursor-grab'} ${draggedId === task.id ? 'opacity-50' : ''}`}
                    >
                      <Link
                        className={taskCard}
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
