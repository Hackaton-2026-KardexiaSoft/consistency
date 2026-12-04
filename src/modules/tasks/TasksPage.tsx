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
  Task, TaskPriority, Project, Client
} from '../../models'
import { PriorityTag, TaskStatusBadge } from './PriorityTag'
import { isOverdue, localToday } from './taskLabels'
import { deadlineText, taskTone } from './taskTone'
import { localDateKey } from '../obligations/obligationTone'
import { Avatar, ChipGroup, Drawer, EmptyState, Field, ToneCell } from '../../components/ui'
import { PageHeader } from '../../components/PageHeader'
import { TaskViewLinks } from './TaskViewLinks'

const priorityChoiceTone = {
  LOW: 'aria-pressed:border-muted aria-pressed:bg-subtle',
  MEDIUM: 'aria-pressed:border-warning aria-pressed:bg-warning-soft',
  HIGH: 'aria-pressed:border-danger aria-pressed:bg-danger-soft',
}
const fieldError = 'text-xs font-medium text-danger-ink'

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

  type StatusFilter = '' | 'activas' | 'progreso' | 'vencidas' | 'completadas'
  const requestedStatus = params.get('estado') ?? ''
  const statusFilter: StatusFilter = (['activas', 'progreso', 'vencidas', 'completadas'] as const).includes(requestedStatus as never) ? requestedStatus as StatusFilter : ''
  const matchesStatus = (t: Task, f: StatusFilter) =>
    f === '' ||
    (f === 'activas' && t.status !== 'COMPLETED') ||
    (f === 'progreso' && t.status === 'IN_PROGRESS') ||
    (f === 'vencidas' && isOverdue(t)) ||
    (f === 'completadas' && t.status === 'COMPLETED')

  const scope = tasks.filter(t => !onlyMine || t.assignedUserId === profile.id)
  const visible = scope
    .filter(t => !assignee || t.assignedUserId === assignee)
    .filter(t => matchesStatus(t, statusFilter))
    .filter(t => t.title.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((x, y) => (x.dueDate || '9999').localeCompare(y.dueDate || '9999'))

  const setStatusFilter = (value: StatusFilter) => {
    const next = new URLSearchParams(params)
    if (value) next.set('estado', value)
    else next.delete('estado')
    setParams(next, { replace: true })
  }

  // Grupos por plazo: el orden de lectura es el orden de urgencia.
  const today = localToday()
  const weekEnd = (() => { const d = new Date(); d.setDate(d.getDate() + 7); return localDateKey(d) })()
  const groupOf = (t: Task) =>
    t.status === 'COMPLETED' ? 'done'
    : !t.dueDate ? 'nodate'
    : t.dueDate < today ? 'late'
    : t.dueDate === today ? 'today'
    : t.dueDate <= weekEnd ? 'week'
    : 'later'
  const GROUPS = [
    { id: 'late', label: 'Vencidas', accent: 'text-danger-ink' },
    { id: 'today', label: 'Hoy', accent: 'text-warning-ink' },
    { id: 'week', label: 'Próximos 7 días', accent: 'text-ink' },
    { id: 'later', label: 'Después', accent: 'text-ink' },
    { id: 'nodate', label: 'Sin fecha límite', accent: 'text-muted' },
    { id: 'done', label: 'Completadas', accent: 'text-success-ink' },
  ] as const
  const grouped = GROUPS.map(g => ({ ...g, items: visible.filter(t => groupOf(t) === g.id) })).filter(g => g.items.length > 0)

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Trabajo"
        title={onlyMine ? 'Mis tareas' : 'Tareas'}
        description={onlyMine ? 'Tus tareas asignadas, agrupadas por plazo.' : 'Responsables, prioridades y fechas de entrega del despacho, agrupadas por plazo.'}
        actions={canCreate && (
          <button type="button" className="btn" onClick={() => setShowForm(true)}>
            <Plus size={16} aria-hidden="true" /> Nueva tarea
          </button>
        )}
      />

      <TaskViewLinks base={base} />

      {feedback && <div className="alert alert-error" role="status">{feedback}</div>}

      {showForm && canCreate && (
        <Drawer
          title="Nueva tarea"
          description="Completa la información para registrar una tarea."
          onClose={closeForm}
          busy={saving}
          onSubmit={handleSubmit}
          width={560}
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
          <Field label="Título de la tarea" required  hint={errors.title && <span className={fieldError}>{errors.title}</span>}>
            <input id="task-title" className="field w-full" maxLength={120} placeholder="Ej. Preparar declaración mensual" value={form.title} aria-invalid={!!errors.title} onChange={e => updateForm('title', e.target.value)} />
          </Field>
          <div className="grid gap-1.5">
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
          <Field label="Descripción" >
            <textarea id="task-description" className="field min-h-[110px] w-full resize-y leading-relaxed" rows={4} placeholder="Describe las actividades que deben realizarse…" value={form.description} onChange={e => updateForm('description', e.target.value)} />
          </Field>
        </Drawer>
      )}

      <div className="mb-5 grid gap-3 rounded-[10px] border border-solid border-border bg-surface p-3.5 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative block min-w-[14rem] flex-1 sm:max-w-80">
            <span className="sr-only">Buscar tarea</span>
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input type="search" className="field w-full pl-9" placeholder="Título de la tarea…" value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          {!onlyMine && (
            <label className="flex items-center gap-2 text-sm text-muted">
              Responsable
              <select className="field max-w-56" value={assignee} onChange={e => setAssignee(e.target.value)}>
                <option value="">Todos</option>
                {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </label>
          )}
          <span className="ml-auto text-sm text-muted" role="status"><span className="font-mono font-semibold text-ink">{visible.length}</span> {visible.length === 1 ? 'tarea' : 'tareas'}</span>
        </div>
        <ChipGroup<StatusFilter> label="Mostrar" value={statusFilter} onChange={setStatusFilter} options={[
          { value: '', label: 'Todas', count: scope.length },
          { value: 'activas', label: 'Activas', count: scope.filter(t => matchesStatus(t, 'activas')).length },
          { value: 'progreso', label: 'En progreso', count: scope.filter(t => matchesStatus(t, 'progreso')).length },
          { value: 'vencidas', label: 'Vencidas', count: scope.filter(t => matchesStatus(t, 'vencidas')).length },
          { value: 'completadas', label: 'Completadas', count: scope.filter(t => matchesStatus(t, 'completadas')).length },
        ]} />
      </div>

      {loading ? (
        <p role="status" className="text-muted">Cargando tareas…</p>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={ListTodo}
          title="No hay tareas que coincidan con los filtros"
          action={canCreate ? <button type="button" className="btn" onClick={() => setShowForm(true)}><Plus size={16} aria-hidden="true" /> Nueva tarea</button> : undefined}
        >
          Cambia la búsqueda o el filtro para ver más tareas.
        </EmptyState>
      ) : (
        <div className="grid gap-6">
          {grouped.map(group => (
            <section key={group.id} aria-labelledby={`grupo-${group.id}`}>
              <h2 id={`grupo-${group.id}`} className={`mb-2 flex items-center gap-2 font-sans text-[0.72rem] font-semibold tracking-[0.08em] uppercase ${group.accent}`}>
                {group.label}<span className="rounded-full bg-subtle px-2 font-mono text-xs text-muted">{group.items.length}</span>
              </h2>
              <ul className="m-0 list-none overflow-hidden rounded-[10px] border border-solid border-border bg-surface p-0">
                {group.items.map(t => {
                  const tone = taskTone(t)
                  return (
                    <li key={t.id} className="border-0 border-b border-solid border-subtle last:border-b-0">
                      <Link to={`${base}/tasks/${t.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-foreground no-underline hover:bg-canvas focus-visible:-outline-offset-2">
                        <ToneCell tone={tone} size="sm" />
                        <span className="grid min-w-0 flex-[1_1_240px] gap-0.5">
                          <strong className={`text-sm ${t.status === 'COMPLETED' ? 'text-muted line-through decoration-control' : ''}`}>{t.title}</strong>
                          <span className="truncate text-xs text-muted">{clientNameOfProject(t.projectId)} · {projectOf(t.projectId)?.name ?? '—'}</span>
                        </span>
                        <PriorityTag priority={t.priority} />
                        <TaskStatusBadge status={t.status} overdue={tone === 'late'} />
                        <span className="w-28 text-right">
                          {t.dueDate ? <time dateTime={t.dueDate} className="block font-mono text-[0.8rem]">{t.dueDate}</time> : <span className="text-xs text-muted">Sin fecha</span>}
                          {t.dueDate && t.status !== 'COMPLETED' && <span className={`block text-[0.7rem] ${tone === 'late' ? 'font-semibold text-danger-ink' : 'text-muted'}`}>{deadlineText(t)}</span>}
                        </span>
                        <span title={userName(t.assignedUserId)}><Avatar name={userName(t.assignedUserId)} size={28} muted={!t.assignedUserId} /><span className="sr-only">Responsable: {userName(t.assignedUserId)}</span></span>
                        <ChevronRight size={16} className="text-muted" aria-hidden="true" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
