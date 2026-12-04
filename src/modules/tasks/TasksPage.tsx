import { notifyUser } from '../../services/notify'
import React, { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, ChevronRight, ListTodo, Plus, Search } from 'lucide-react'
import { tasksService } from './tasksService'
import { projectsService } from '../projects/projectsService'
import { clientsService } from '../clients/clientsService'
import { useUsers } from '../users/useUsers'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { can } from '../../services/permissions'
import {
  Task, TaskStatus, TaskPriority, Project, Client
} from '../../models'
import { PriorityTag, TaskStatusBadge } from './PriorityTag'
import { deadlineText, taskTone } from './taskTone'
import { Avatar, EmptyState, Field, FilterBar, FormPanel, KpiCard, KpiGrid, ToneCell } from '../../components/ui'
import { PageHeader } from '../../components/PageHeader'
import { TaskViewLinks } from './TaskViewLinks'

const priorityChoiceTone = {
  LOW: 'aria-pressed:border-muted aria-pressed:bg-subtle',
  MEDIUM: 'aria-pressed:border-warning aria-pressed:bg-warning-soft',
  HIGH: 'aria-pressed:border-danger aria-pressed:bg-danger-soft',
}
const taskColumns = 'xl:grid-cols-[22px_minmax(0,2fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,0.9fr)_1rem]'
const fieldError = 'text-xs font-medium text-danger-ink'

export const STATUS_LABEL: Record<TaskStatus, string> = {
  PENDING: 'Pendiente',
  IN_PROGRESS: 'En progreso',
  COMPLETED: 'Completada'
}

export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  LOW: 'Baja',
  MEDIUM: 'Media',
  HIGH: 'Alta'
}

const COLUMNS: TaskStatus[] = [
  'PENDING', 'IN_PROGRESS', 'COMPLETED'
]

const emptyForm = {
  projectId: '',
  title: '',
  description: '',
  assignedUserId: '',
  priority: 'MEDIUM' as TaskPriority,
  dueDate: '',
  estimatedHours: ''
}

type FormErrors = Partial<Record<keyof typeof emptyForm, string>>

function localToday() {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function isOverdue(t: Task): boolean {
  return t.status !== 'COMPLETED' &&
    !!t.dueDate &&
    t.dueDate < localToday()
}

export default function TasksPage({
  onlyMine = false
}: {
  onlyMine?: boolean
}) {
  const { profile } = useAuth()
  const users = useUsers()
  const [params, setParams] = useSearchParams()

  const [tasks, setTasks] = useState<Task[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [loading, setLoading] = useState(true)

  const [form, setForm] = useState({ ...emptyForm })
  const [showForm, setShowForm] = useState(
    params.get('new') === '1'
  )
  const [search, setSearch] = useState('')
  const [assignee, setAssignee] = useState('')
  const [errors, setErrors] = useState<FormErrors>({})
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    const unsubscribeTasks = tasksService.subscribe(items => {
      setTasks(items)
      setLoading(false)
    })
    const unsubscribeProjects = projectsService.subscribe(setProjects)
    const unsubscribeClients = clientsService.subscribe(setClients)

    return () => {
      unsubscribeTasks()
      unsubscribeProjects()
      unsubscribeClients()
    }
  }, [])

  useEffect(() => {
    if (params.get('new') === '1') setShowForm(true)
  }, [params])

  if (!profile) return null

  const base = homeRouteForRole(profile.role)
  const canCreate = can(profile.role, 'tasks.create')

  const projectOf = (id: string) =>
    projects.find(p => p.id === id)

  const clientNameOfProject = (id: string) =>
    clients.find(c => c.id === projectOf(id)?.clientId)?.name ?? '—'

  const userName = (id: string) =>
    users.find(u => u.id === id)?.name ?? 'Sin asignar'

  const updateForm = <K extends keyof typeof emptyForm>(
    field: K,
    value: (typeof emptyForm)[K]
  ) => {
    setForm(prev => ({ ...prev, [field]: value }))
    setErrors(prev => ({ ...prev, [field]: undefined }))
  }

  const closeForm = () => {
    if (saving) return
    setShowForm(false)
    setForm({ ...emptyForm })
    setErrors({})

    if (params.get('new')) {
      const next = new URLSearchParams(params)
      next.delete('new')
      setParams(next, { replace: true })
    }
  }

  const validate = () => {
    const next: FormErrors = {}

    if (!form.projectId) next.projectId = 'Selecciona un proyecto.'
    if (!form.title.trim()) next.title = 'Ingresa el título de la tarea.'
    else if (form.title.trim().length < 3)
      next.title = 'El título debe tener al menos 3 caracteres.'

    if (!form.dueDate) next.dueDate = 'Selecciona una fecha límite.'
    else if (form.dueDate < localToday())
      next.dueDate = 'La fecha no puede ser anterior a hoy.'

    if (
      form.estimatedHours !== '' &&
      (!Number.isFinite(Number(form.estimatedHours)) ||
        Number(form.estimatedHours) < 0)
    ) {
      next.estimatedHours = 'Ingresa una cantidad válida de horas.'
    }

    if (
      form.assignedUserId &&
      !users.some(u => u.id === form.assignedUserId && u.active)
    ) {
      next.assignedUserId = 'Selecciona un usuario activo.'
    }

    setErrors(next)
    return Object.keys(next).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || !canCreate || !validate()) return

    setSaving(true)
    setFeedback('')

    const data: Omit<Task, 'id'> = {
      projectId: form.projectId,
      title: form.title.trim(),
      description: form.description.trim(),
      assignedUserId: form.assignedUserId,
      assignedBy: form.assignedUserId ? profile.id : '',
      status: 'PENDING',
      priority: form.priority,
      dueDate: form.dueDate,
      createdAt: Date.now(),
      estimatedHours: Number(form.estimatedHours || 0),
      subtasks: [],
      comments: []
    }

    try {
      const createdTaskId = await tasksService.create(data)
      if (data.assignedUserId && data.assignedUserId !== profile.id) {
        await notifyUser(data.assignedUserId, `Se te asignó la tarea ${data.title}`, 'Nueva tarea asignada', 'INFO', { kind: 'TASK_ASSIGNED', sourceId: createdTaskId, actorId: profile.id })
      }
    } catch (error) {
      console.error('Error al crear tarea:', error)
      setFeedback('No se pudo guardar la tarea. Verifica tu conexión y permisos.')
      setSaving(false)
      return
    }

    setSaving(false)
    closeForm()
  }

  const requestedStatus = params.get('estado')
  const statusFilter = requestedStatus === 'activas' || requestedStatus === 'vencidas' ? requestedStatus : ''
  const visible = tasks
    .filter(t => !onlyMine || t.assignedUserId === profile.id)
    .filter(t => !assignee || t.assignedUserId === assignee)
    .filter(t => statusFilter !== 'vencidas' || isOverdue(t))
    .filter(t => statusFilter !== 'activas' || t.status !== 'COMPLETED')
    .filter(t => t.title.toLowerCase().includes(search.trim().toLowerCase()))

  const scope = tasks.filter(t => !onlyMine || t.assignedUserId === profile.id)
  const counts = {
    active: scope.filter(t => t.status !== 'COMPLETED').length,
    progress: scope.filter(t => t.status === 'IN_PROGRESS').length,
    overdue: scope.filter(isOverdue).length,
    done: scope.filter(t => t.status === 'COMPLETED').length,
  }
  const setStatusFilter = (value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set('estado', value)
    else next.delete('estado')
    setParams(next, { replace: true })
  }

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Trabajo"
        title={onlyMine ? 'Mis tareas' : 'Tareas'}
        description={onlyMine ? 'Tus tareas asignadas, ordenadas por fecha límite.' : 'Responsables, prioridades y fechas de entrega del despacho.'}
        actions={<>
          <TaskViewLinks base={base} />
          {canCreate && !showForm && (
            <button type="button" className="btn" onClick={() => setShowForm(true)}>
              <Plus size={16} aria-hidden="true" /> Nueva tarea
            </button>
          )}
        </>}
      />

      <KpiGrid min={170}>
        <KpiCard size="md" label="Activas" value={counts.active} detail="Pendientes y en progreso" />
        <KpiCard size="md" label="En progreso" value={counts.progress} detail="Con trabajo iniciado" />
        <KpiCard size="md" label="Vencidas" value={counts.overdue} urgent={counts.overdue > 0} detail="Fuera de la fecha límite" />
        <KpiCard size="md" label="Completadas" value={counts.done} detail="Histórico" />
      </KpiGrid>

      {feedback && <div className="alert alert-error" role="status">{feedback}</div>}

      {showForm && canCreate && (
        <FormPanel
          title="Nueva tarea"
          description="Completa la información para registrar una tarea."
          onClose={saving ? undefined : closeForm}
          onSubmit={handleSubmit}
          footer={<>
            <span className="mr-auto text-xs text-muted">* Campos obligatorios</span>
            <button type="button" className="btn btn-ghost" onClick={closeForm} disabled={saving}>Cancelar</button>
            <button type="submit" className="btn" disabled={saving}>{saving ? 'Guardando…' : 'Crear tarea'}</button>
          </>}
        >
          <Field label="Proyecto" required hint={errors.projectId && <span className={fieldError}>{errors.projectId}</span>}>
            <select id="task-project" className="field w-full" value={form.projectId} aria-invalid={!!errors.projectId} onChange={e => updateForm('projectId', e.target.value)}>
              <option value="">Seleccionar proyecto</option>
              {projects.map(p => (
                <option key={p.id} value={p.id}>{p.name} — {clients.find(c => c.id === p.clientId)?.name ?? ''}</option>
              ))}
            </select>
          </Field>
          <Field label="Responsable" hint={errors.assignedUserId && <span className={fieldError}>{errors.assignedUserId}</span>}>
            <select id="task-assignee" className="field w-full" value={form.assignedUserId} aria-invalid={!!errors.assignedUserId} onChange={e => updateForm('assignedUserId', e.target.value)}>
              <option value="">Sin asignar</option>
              {users.filter(u => u.active).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </Field>
          <Field label="Título de la tarea" required className="col-span-full" hint={errors.title && <span className={fieldError}>{errors.title}</span>}>
            <input id="task-title" className="field w-full" maxLength={120} placeholder="Ej. Preparar declaración mensual" value={form.title} aria-invalid={!!errors.title} onChange={e => updateForm('title', e.target.value)} />
          </Field>
          <div className="col-span-full grid gap-1.5">
            <span id="task-priority-label" className="text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Prioridad</span>
            <div role="group" aria-labelledby="task-priority-label" className="flex flex-wrap gap-2">
              {(['LOW', 'MEDIUM', 'HIGH'] as TaskPriority[]).map(priority => (
                <button
                  key={priority}
                  type="button"
                  aria-pressed={form.priority === priority}
                  className={`inline-flex min-h-11 min-w-[7rem] flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-solid border-border bg-surface px-3.5 text-sm font-semibold text-foreground hover:border-control aria-pressed:border-2 sm:flex-none ${priorityChoiceTone[priority]}`}
                  onClick={() => updateForm('priority', priority)}
                >
                  <PriorityTag priority={priority} />
                  {form.priority === priority && <CheckCircle2 size={15} aria-hidden="true" className="text-ink" />}
                </button>
              ))}
            </div>
            <span className="text-xs text-muted">La prioridad indica la importancia de la tarea, no su vencimiento.</span>
          </div>
          <Field label="Fecha límite" required hint={errors.dueDate && <span className={fieldError}>{errors.dueDate}</span>}>
            <input id="task-due" className="field w-full font-mono" type="date" min={localToday()} value={form.dueDate} aria-invalid={!!errors.dueDate} onChange={e => updateForm('dueDate', e.target.value)} />
          </Field>
          <Field label="Horas estimadas" hint={errors.estimatedHours && <span className={fieldError}>{errors.estimatedHours}</span>}>
            <input id="task-hours" className="field w-full font-mono" type="number" min="0" step="0.5" placeholder="Ej. 4" value={form.estimatedHours} aria-invalid={!!errors.estimatedHours} onChange={e => updateForm('estimatedHours', e.target.value)} />
          </Field>
          <Field label="Descripción" className="col-span-full">
            <textarea id="task-description" className="field min-h-[110px] w-full resize-y leading-relaxed" rows={4} placeholder="Describe las actividades que deben realizarse…" value={form.description} onChange={e => updateForm('description', e.target.value)} />
          </Field>
        </FormPanel>
      )}

      <FilterBar label="Filtros de tareas" actions={<span className="text-sm text-muted" role="status"><span className="font-mono font-semibold text-ink">{visible.length}</span> {visible.length === 1 ? 'tarea' : 'tareas'}</span>}>
        <Field label="Buscar" className="min-w-[14rem] grow sm:max-w-80">
          <span className="relative block">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input type="search" className="field w-full pl-9" placeholder="Título de la tarea…" value={search} onChange={e => setSearch(e.target.value)} />
          </span>
        </Field>
        <Field label="Estado">
          <select className="field" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="">Todos los estados</option>
            <option value="activas">Tareas activas</option>
            <option value="vencidas">Tareas vencidas</option>
          </select>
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

      {loading ? (
        <p role="status" className="text-muted">Cargando tareas…</p>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={ListTodo}
          title="No hay tareas que coincidan con los filtros"
          action={canCreate && !showForm ? <button type="button" className="btn" onClick={() => setShowForm(true)}><Plus size={16} aria-hidden="true" /> Nueva tarea</button> : undefined}
        >
          Cambia la búsqueda o el estado para ver más tareas.
        </EmptyState>
      ) : (
        <section className="overflow-hidden rounded-[10px] border border-solid border-border bg-surface" aria-label="Listado de tareas">
          <div aria-hidden="true" className={`hidden ${taskColumns} gap-4 border-0 border-b border-solid border-border bg-subtle px-5 py-2.5 text-[0.68rem] font-semibold tracking-[0.07em] text-muted uppercase xl:grid`}>
            <span /><span>Tarea y proyecto</span><span>Responsable</span><span>Prioridad</span><span>Fecha límite</span><span>Estado</span><span />
          </div>
          <ul className="m-0 list-none p-0">
            {visible.map(t => {
              const tone = taskTone(t)
              return (
                <li key={t.id} className="border-0 border-b border-solid border-subtle last:border-b-0">
                  <Link to={`${base}/tasks/${t.id}`} className={`grid min-w-0 grid-cols-[22px_minmax(0,1fr)_auto] ${taskColumns} items-center gap-x-4 gap-y-2 px-4 py-3 text-foreground no-underline hover:bg-canvas focus-visible:-outline-offset-2 sm:px-5`}>
                    <ToneCell tone={tone} size="sm" />
                    <div className="min-w-0 break-words">
                      <strong className="block text-sm">{t.title}</strong>
                      <span className="block text-xs text-muted">{clientNameOfProject(t.projectId)} · {projectOf(t.projectId)?.name ?? '—'}</span>
                    </div>
                    <span className="col-start-2 inline-flex min-w-0 items-center gap-2 text-sm text-muted xl:col-start-auto">
                      <Avatar name={userName(t.assignedUserId)} size={24} muted={!t.assignedUserId} />
                      <span className="truncate"><span className="sr-only">Responsable: </span>{userName(t.assignedUserId)}</span>
                    </span>
                    <span className="col-start-2 xl:col-start-auto"><PriorityTag priority={t.priority} /></span>
                    <span className="col-start-2 grid gap-0.5 xl:col-start-auto">
                      {t.dueDate ? <time dateTime={t.dueDate} className="font-mono text-[0.82rem]">{t.dueDate}</time> : <span className="text-xs text-muted">Sin fecha</span>}
                      {t.dueDate && t.status !== 'COMPLETED' && <span className={`text-xs ${tone === 'late' ? 'font-semibold text-danger-ink' : tone === 'soon' ? 'text-warning-ink' : 'text-muted'}`}>{deadlineText(t)}</span>}
                    </span>
                    <span className="col-start-2 xl:col-start-auto"><TaskStatusBadge status={t.status} overdue={tone === 'late'} /></span>
                    <ChevronRight size={16} className="col-start-3 row-start-1 text-muted xl:col-start-7" aria-hidden="true" />
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
