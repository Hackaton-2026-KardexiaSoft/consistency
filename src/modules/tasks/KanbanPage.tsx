import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, Circle, CircleCheck, CircleDot, ListChecks, Plus, Search } from 'lucide-react'
import { tasksService } from './tasksService'
import { projectsService } from '../projects/projectsService'
import { clientsService } from '../clients/clientsService'
import { useUsers } from '../users/useUsers'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { Task, TaskStatus, Project, Client } from '../../models'
import { STATUS_LABEL, isOverdue } from './taskLabels'
import { buildStatusPatch } from './statusHistory'
import { PriorityTag } from './PriorityTag'
import { deadlineText, taskTone } from './taskTone'
import { Avatar, Field, FilterBar, ToneCell } from '../../components/ui'

const COLUMN_STYLE: Record<TaskStatus, { icon: typeof Circle; accent: string }> = {
  PENDING: { icon: Circle, accent: 'text-muted' },
  IN_PROGRESS: { icon: CircleDot, accent: 'text-action' },
  COMPLETED: { icon: CircleCheck, accent: 'text-success' },
}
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
      <PageHeader
        eyebrow="Trabajo"
        title="Tablero Kanban"
        description="Avance de las tareas por estado. Arrastra una tarjeta para cambiar su estado."
        actions={<>
          <TaskViewLinks base={base} />
          {can(profile.role, 'tasks.create') && (
            <Link className="btn no-underline" to={`${base}/tasks?new=1`}><Plus size={16} aria-hidden="true" /> Nueva tarea</Link>
          )}
        </>}
      />

      <FilterBar label="Filtros del tablero" actions={<span className="text-sm text-muted"><span className="font-mono font-semibold text-ink">{visible.length}</span> tareas</span>}>
        <Field label="Buscar" className="min-w-[14rem] grow sm:max-w-80">
          <span className="relative block">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input type="search" className="field w-full pl-9" placeholder="Título de la tarea…" value={search} onChange={e => setSearch(e.target.value)} />
          </span>
        </Field>
        {!onlyMine && (
          <Field label="Responsable">
            <select className="field max-w-60" value={assignee} onChange={e => setAssignee(e.target.value)}>
              <option value="">Todos</option>
              {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </Field>
        )}
      </FilterBar>

      {error && (
        <div className="alert alert-error flex flex-wrap items-center justify-between gap-2" role="alert">
          {error}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setError('')}>Cerrar</button>
        </div>
      )}

      {loading ? (
        <p role="status" className="text-muted">Cargando tareas…</p>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-3">
          {COLUMNS.map(column => {
            const columnTasks = visible.filter(t => t.status === column)
            const { icon: ColumnIcon, accent } = COLUMN_STYLE[column]
            return (
              <section
                key={column}
                aria-label={`${STATUS_LABEL[column]}: ${columnTasks.length} tareas`}
                className={`min-w-0 rounded-[10px] border border-solid bg-track p-2.5 ${draggedId ? 'border-dashed border-control' : 'border-border'}`}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault()
                  if (draggedId) void moveTask(draggedId, column)
                  setDraggedId(null)
                }}
              >
                <h2 className="mx-1 mt-1 mb-3 flex items-center justify-between gap-2 font-sans text-[0.7rem] font-semibold tracking-[0.08em] text-muted uppercase">
                  <span className="inline-flex items-center gap-1.5"><ColumnIcon size={14} strokeWidth={2.2} aria-hidden="true" className={accent} />{STATUS_LABEL[column]}</span>
                  <span className="rounded-full bg-surface px-2 py-0.5 font-mono text-xs text-ink">{columnTasks.length}</span>
                </h2>

                <ul className="m-0 grid list-none gap-2 p-0">
                  {columnTasks.map(task => {
                    const overdue = isOverdue(task)
                    const canMove = !isOperator || task.assignedUserId === profile.id
                    const tone = taskTone(task)
                    const subtasks = task.subtasks ?? []
                    const doneSubtasks = subtasks.filter(st => st.done).length
                    return (
                      <li
                        key={task.id}
                        draggable={canMove && !busy}
                        onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; setDraggedId(task.id) }}
                        onDragEnd={() => setDraggedId(null)}
                        className={`rounded-[10px] border border-solid border-border bg-surface hover:border-control hover:shadow-[0_2px_8px_rgba(20,28,46,0.08)] ${canMove ? 'cursor-grab active:cursor-grabbing' : ''} ${draggedId === task.id ? 'opacity-50' : ''}`}
                      >
                        <Link className="grid gap-2.5 rounded-[10px] px-3.5 py-3 text-foreground no-underline" to={`${base}/tasks/${task.id}`}>
                          <span className="flex items-start gap-2">
                            <ToneCell tone={tone} size="sm" />
                            <span className="min-w-0 flex-1 text-[0.9rem] leading-snug font-semibold">{task.title}</span>
                          </span>
                          <span className="text-xs text-muted">{clientName(task.projectId)} · {projectOf(task.projectId)?.name ?? '—'}</span>
                          {subtasks.length > 0 && (
                            <span className="grid gap-1">
                              <span className="flex justify-between text-[0.7rem] text-muted"><span className="inline-flex items-center gap-1"><ListChecks size={12} aria-hidden="true" />Subtareas</span><span className="font-mono">{doneSubtasks}/{subtasks.length}</span></span>
                              <span aria-hidden="true" className="h-1 overflow-hidden rounded-sm bg-subtle"><span className="block h-full bg-action" style={{ width: `${(doneSubtasks / subtasks.length) * 100}%` }} /></span>
                            </span>
                          )}
                          <span className="flex flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-subtle pt-2.5">
                            <PriorityTag priority={task.priority} />
                            <span className={`inline-flex items-center gap-1 font-mono text-[0.72rem] ${overdue ? 'font-semibold text-danger-ink' : 'text-muted'}`} title={deadlineText(task)}>
                              <CalendarDays size={12} aria-hidden="true" />{task.dueDate || 'Sin fecha'}
                            </span>
                            <span title={users.find(u => u.id === task.assignedUserId)?.name ?? 'Sin asignar'}><Avatar name={userName(task.assignedUserId)} size={24} muted={!task.assignedUserId} /><span className="sr-only">Responsable: {userName(task.assignedUserId)}</span></span>
                          </span>
                        </Link>
                        {canMove && (
                          <div className="px-3.5 pb-3">
                            <select className="field min-h-9 w-full text-[0.8rem]" aria-label={`Cambiar estado de ${task.title}`} value={task.status} disabled={busy}
                              onChange={event => void moveTask(task.id, event.target.value as TaskStatus)}>
                              {COLUMNS.map(status => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
                            </select>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>

                {columnTasks.length === 0 && (
                  <p className="m-0 rounded-lg border border-dashed border-control px-3 py-6 text-center text-[0.82rem] text-muted">Sin tareas</p>
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
