import { notifyUser } from '../../services/notify'
import React, { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertCircle, CalendarDays, CheckCircle2,
  ChevronRight, Clock3, Plus, Search, X
} from 'lucide-react'
import { tasksService } from './tasksService'
import { projectsService } from '../projects/projectsService'
import { clientsService } from '../clients/clientsService'
import { useUsers } from '../users/useUsers'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { can } from '../../services/permissions'
import {
  Task, TaskStatus, TaskPriority, Project, Client
} from '../../models'
import { taskFeedback, taskDeadline, taskDeadlineTone } from './taskStyles'
import { PageHeader } from '../../components/PageHeader'
import { TaskViewLinks } from './TaskViewLinks'

const taskPanel = 'mt-5 mb-7 rounded-[14px] border border-solid border-slate-200 bg-white p-[30px] shadow-[0_8px_28px_rgba(15,23,42,0.055)] max-[700px]:px-4 max-[700px]:py-5'
const taskHeading = 'mb-[26px] flex items-center justify-between gap-4 border-0 border-b border-solid border-slate-200 pb-5 [&_h2]:mx-0 [&_h2]:mt-0 [&_h2]:mb-[5px] [&_h2]:text-[22px] [&_h2]:font-bold [&_h2]:tracking-[-0.4px] [&_h2]:text-[#172b4d] [&_p]:m-0 [&_p]:text-[13px] [&_p]:leading-[1.6] [&_p]:text-slate-500'
const taskField = 'flex min-w-0 flex-col gap-[7px] [&>label]:mb-0.5 [&>label]:text-[13px] [&>label]:font-[650] [&>label]:text-slate-700'
const taskControl = 'w-full min-w-0 rounded-[9px] border border-solid border-slate-300 bg-white px-3.5 py-3 text-[14px] text-slate-800 transition-[border-color,box-shadow] duration-[180ms] focus:border-slate-500 focus:ring-[3px] focus:ring-slate-500/15 aria-invalid:border-danger aria-invalid:focus:border-danger'
const taskInput = `${taskControl} min-h-11`
const taskColumns = 'xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)_1rem]'
const priorityChoice = 'inline-flex min-h-[44px] min-w-[105px] flex-1 cursor-pointer items-center justify-center gap-[9px] rounded-[9px] border border-solid border-slate-200 bg-white px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition-[background-color,border-color,transform] duration-[180ms] hover:-translate-y-px aria-pressed:border-2 max-[700px]:w-full'
const priorityChoiceTone = {
  LOW: 'aria-pressed:border-green-600 aria-pressed:bg-green-50',
  MEDIUM: 'aria-pressed:border-amber-600 aria-pressed:bg-amber-50',
  HIGH: 'aria-pressed:border-danger aria-pressed:bg-red-50',
}
const priorityDot = { LOW: 'bg-green-600', MEDIUM: 'bg-amber-600', HIGH: 'bg-danger' }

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

function getTrafficLight(t: Task): { label: string; level: keyof typeof taskDeadlineTone } {
  if (t.status === 'COMPLETED') {
    return { label: 'Completada', level: 'completed' }
  }

  if (!t.dueDate) {
    return { label: 'Sin fecha', level: 'neutral' }
  }

  const today = localToday()
  const parseUTC = (value: string) =>
    Date.parse(`${value}T00:00:00Z`)

  const days = Math.round(
    (parseUTC(t.dueDate) - parseUTC(today)) / 86400000
  )

  if (days < 0) {
    return { label: 'Vencida', level: 'overdue' }
  }

  if (days <= 3) {
    return {
      label: days === 0 ? 'Vence hoy' : `${days} días restantes`,
      level: 'danger'
    }
  }

  if (days <= 7) {
    return { label: `${days} días restantes`, level: 'warning' }
  }

  return { label: `${days} días restantes`, level: 'safe' }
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

  return (
    <div className="min-w-0">
      <PageHeader title="Tareas" description={onlyMine ? 'Tus tareas asignadas' : 'Consulta responsables, prioridades y fechas de entrega.'}
        actions={<TaskViewLinks base={base} />} />

      <div className="toolbar">
        <label className="relative min-w-0 grow sm:max-w-72">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input type="search" className="w-full pl-9" aria-label="Buscar tareas" placeholder="Buscar tarea…" value={search} onChange={e => setSearch(e.target.value)} />
        </label>

        <select aria-label="Filtrar por estado de la tarea" value={statusFilter} onChange={e => {
          const next = new URLSearchParams(params)
          if (e.target.value) next.set('estado', e.target.value)
          else next.delete('estado')
          setParams(next, { replace: true })
        }}>
          <option value="">Todos los estados</option>
          <option value="activas">Tareas activas</option>
          <option value="vencidas">Tareas vencidas</option>
        </select>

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

        {canCreate && (
          <button
            type="button"
            className="btn ml-auto inline-flex items-center justify-center gap-2"
            disabled={saving}
            onClick={() => showForm ? closeForm() : setShowForm(true)}
          >
            {showForm ? <X size={16} /> : <Plus size={16} />}
            {showForm ? 'Cancelar' : 'Nueva tarea'}
          </button>
        )}
      </div>

      {feedback && (
        <div className={taskFeedback} role="status">{feedback}</div>
      )}

      {showForm && canCreate && (
        <form className={taskPanel} onSubmit={handleSubmit} noValidate>
          <div className={taskHeading}>
            <div>
              <h2>Nueva tarea</h2>
              <p>Completa la información para registrar una tarea.</p>
            </div>
            <button
              type="button"
              className="inline-flex size-[34px] cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-1 text-slate-500 hover:bg-slate-100"
              onClick={closeForm}
              disabled={saving}
              aria-label="Cerrar formulario"
            >
              <X size={20} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-x-6 gap-y-[23px] max-[700px]:grid-cols-1 max-[700px]:gap-[18px]">
            <div className={taskField}>
              <label htmlFor="task-project">Proyecto *</label>
              <select
                id="task-project"
                className={taskInput}
                value={form.projectId}
                aria-invalid={!!errors.projectId}
                onChange={e => updateForm('projectId', e.target.value)}
              >
                <option value="">Seleccionar proyecto</option>
                {projects.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {clients.find(c => c.id === p.clientId)?.name ?? ''}
                  </option>
                ))}
              </select>
              {errors.projectId && <small className="text-[12px] text-red-700">{errors.projectId}</small>}
            </div>

            <div className={taskField}>
              <label htmlFor="task-assignee">Responsable</label>
              <select
                id="task-assignee"
                className={taskInput}
                value={form.assignedUserId}
                aria-invalid={!!errors.assignedUserId}
                onChange={e => updateForm('assignedUserId', e.target.value)}
              >
                <option value="">Sin asignar</option>
                {users.filter(u => u.active).map(u => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
              {errors.assignedUserId && <small className="text-[12px] text-red-700">{errors.assignedUserId}</small>}
            </div>

            <div className={`${taskField} col-span-full`}>
              <label htmlFor="task-title">Título de la tarea *</label>
              <input
                id="task-title"
                className={taskInput}
                maxLength={120}
                placeholder="Ej. Preparar declaración mensual"
                value={form.title}
                aria-invalid={!!errors.title}
                onChange={e => updateForm('title', e.target.value)}
              />
              {errors.title && <small className="text-[12px] text-red-700">{errors.title}</small>}
            </div>

            <div className={`${taskField} col-span-full`}>
              <label>Prioridad de la tarea</label>
              <div className="flex flex-wrap gap-3 max-[700px]:flex-col">
                {(['LOW', 'MEDIUM', 'HIGH'] as TaskPriority[]).map(priority => (
                  <button
                    key={priority}
                    type="button"
                    aria-pressed={form.priority === priority}
                    className={`${priorityChoice} ${priorityChoiceTone[priority]}`}
                    onClick={() => updateForm('priority', priority)}
                  >
                    <span className={`size-[9px] rounded-full ${priorityDot[priority]}`} />
                    {PRIORITY_LABEL[priority]}
                    {form.priority === priority && <CheckCircle2 size={15} />}
                  </button>
                ))}
              </div>
              <small className="text-[12px] text-slate-500">
                La prioridad indica la importancia de la tarea, no su vencimiento.
              </small>
            </div>

            <div className={taskField}>
              <label htmlFor="task-due">Fecha límite *</label>
              <input
                id="task-due"
                className={taskInput}
                type="date"
                min={localToday()}
                value={form.dueDate}
                aria-invalid={!!errors.dueDate}
                onChange={e => updateForm('dueDate', e.target.value)}
              />
              {errors.dueDate && <small className="text-[12px] text-red-700">{errors.dueDate}</small>}
            </div>

            <div className={taskField}>
              <label htmlFor="task-hours">Horas estimadas</label>
              <input
                id="task-hours"
                className={taskInput}
                type="number"
                min="0"
                step="0.5"
                placeholder="Ej. 4"
                value={form.estimatedHours}
                aria-invalid={!!errors.estimatedHours}
                onChange={e => updateForm('estimatedHours', e.target.value)}
              />
              {errors.estimatedHours && <small className="text-[12px] text-red-700">{errors.estimatedHours}</small>}
            </div>

            <div className={`${taskField} col-span-full`}>
              <label htmlFor="task-description">Descripción</label>
              <textarea
                id="task-description"
                className={`${taskControl} min-h-[115px] resize-y leading-[1.6]`}
                rows={4}
                placeholder="Describe las actividades que deben realizarse..."
                value={form.description}
                onChange={e => updateForm('description', e.target.value)}
              />
            </div>
          </div>

          <div className="mt-[30px] flex items-center justify-between gap-4 border-0 border-t border-solid border-slate-200 pt-[22px] max-[700px]:flex-col max-[700px]:items-stretch">
            <span className="text-[12px] text-slate-500">* Campos obligatorios</span>
            <div className="flex gap-3 max-[700px]:w-full max-[700px]:justify-end [&>button]:min-h-[43px] [&>button]:rounded-[9px] [&>button]:px-[22px] [&>button]:py-[11px] [&>button]:font-semibold max-[700px]:[&>button]:flex-1">
              <button
                type="button"
                className="cursor-pointer border border-solid border-slate-300 bg-white text-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
                onClick={closeForm}
                disabled={saving}
              >
                Cancelar
              </button>
              <button type="submit" className="btn" disabled={saving}>
                {saving ? 'Guardando…' : 'Crear tarea'}
              </button>
            </div>
          </div>
        </form>
      )}


      {loading ? (
        <p role="status" className="text-muted">Cargando tareas…</p>
      ) : (
        <section className="rounded-xl border border-solid border-border bg-surface" aria-labelledby="task-results">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
            <h2 id="task-results" className="m-0">Listado de tareas</h2>
            <span className="text-sm text-muted tabular-nums" role="status">{visible.length} {visible.length === 1 ? 'tarea' : 'tareas'}</span>
          </div>
          {visible.length > 0 && <div aria-hidden="true" className={`hidden ${taskColumns} gap-4 border-0 border-t border-solid border-border bg-brand-soft/50 px-5 py-2 text-xs font-semibold text-muted xl:grid`}>
            <span>Tarea y proyecto</span><span>Responsable</span><span>Prioridad y estado</span><span>Fecha límite</span>
          </div>}
          <ul className="m-0 list-none p-0">
            {visible.map(t => {
              const traffic = getTrafficLight(t)

              return (
                <li key={t.id} className="border-0 border-t border-solid border-border">
                  <Link to={`${base}/tasks/${t.id}`} className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] ${taskColumns} items-center gap-x-4 gap-y-2 px-4 py-3 text-foreground no-underline hover:bg-accent-soft/50 focus-visible:-outline-offset-2 sm:px-5`}>
                    <div className="min-w-0 break-words">
                      <strong className="block text-sm">{t.title}</strong>
                      <span className="block text-xs text-muted">{clientNameOfProject(t.projectId)} · {projectOf(t.projectId)?.name ?? '—'}</span>
                    </div>
                    <span className="col-start-1 min-w-0 break-words text-sm text-muted xl:col-start-auto">
                      <span className="sr-only">Responsable: </span>{userName(t.assignedUserId)}
                    </span>
                    <div className="col-start-1 flex flex-wrap items-center gap-1.5 xl:col-start-auto">
                      <span className={`priority-pill priority-${(t.priority ?? 'MEDIUM').toLowerCase()}`}><span className="sr-only">Prioridad </span>{PRIORITY_LABEL[t.priority ?? 'MEDIUM']}</span>
                      <span className="text-xs text-muted">{STATUS_LABEL[t.status]}</span>
                    </div>
                    <div className="col-start-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 xl:col-start-auto">
                      {t.dueDate && <time dateTime={t.dueDate} className="inline-flex items-center gap-1 text-xs text-muted tabular-nums"><CalendarDays size={13} aria-hidden="true" />{t.dueDate}</time>}
                      {traffic.level !== 'completed' && <span className={`${taskDeadline} ${taskDeadlineTone[traffic.level]} mt-0`}>
                        {traffic.level === 'overdue' || traffic.level === 'danger' ? <AlertCircle size={14} aria-hidden="true" /> : <Clock3 size={14} aria-hidden="true" />}
                        {traffic.label}
                      </span>}
                    </div>
                    <ChevronRight size={16} className="col-start-2 row-start-1 text-muted xl:col-start-5" aria-hidden="true" />
                  </Link>
                </li>
              )
            })}

          </ul>
          {visible.length === 0 && <p className="m-0 border-0 border-t border-solid border-border px-5 py-8 text-sm text-muted">No hay tareas que coincidan con los filtros.</p>}
        </section>
      )}

    </div>
  )
}
