import LateTimeForm from '../timeTracker/LateTimeForm'
import React, { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { where } from 'firebase/firestore'
import { tasksService } from './tasksService'
import { STATUS_LABEL, PRIORITY_LABEL, isOverdue } from './taskLabels'
import { buildStatusPatch } from './statusHistory'
import { projectsService } from '../projects/projectsService'
import { clientsService } from '../clients/clientsService'
import { timeEntriesService } from '../timeTracker/timeTrackerService'
import { useTimer } from '../timeTracker/useTimer'
import { useUsers } from '../users/useUsers'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { notifyUser } from '../../services/notify'
import { formatClock, formatHours } from '../../services/billing'
import { timeAgo } from '../../services/period'
import { ArrowLeft, CircleCheck, History, Pause, Pencil, Play, Plus, Send, Square } from 'lucide-react'
import { Avatar, Field, SectionCard, ToneCell } from '../../components/ui'
import { PriorityTag, TaskStatusBadge } from './PriorityTag'
import { deadlineText, taskTone } from './taskTone'
import { Task, TaskStatus, TaskPriority, Project, Client, TimeEntry } from '../../models'

const newId = () => Math.random().toString(36).slice(2, 10)

export default function TaskDetailPage() {
  const { taskId = '' } = useParams()
  const { profile } = useAuth()
  const users = useUsers()
  const timer = useTimer()

  const [task, setTask] = useState<Task | null | undefined>(undefined) // undefined = cargando
  const [projects, setProjects] = useState<Project[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [entries, setEntries] = useState<TimeEntry[]>([])

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({ title: '', description: '' })
  const [newSubtask, setNewSubtask] = useState('')
  const [commentText, setCommentText] = useState('')
  const [showManual, setShowManual] = useState(false)
  const [sent, setSent] = useState(false)
  const [timerError, setTimerError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    const u1 = tasksService.subscribeOne(taskId, setTask)
    const u2 = projectsService.subscribe(setProjects)
    const u3 = clientsService.subscribe(setClients)
    return () => { u1(); u2(); u3() }
  }, [taskId])

  // El Operador solo puede leer sus propios registros de tiempo (reglas de Firestore).
  useEffect(() => {
    if (!profile) return
    const constraints = [where('taskId', '==', taskId), ...(profile.role === 'OPERATOR' ? [where('userId', '==', profile.id)] : [])]
    return timeEntriesService.subscribe(setEntries, constraints)
  }, [taskId, profile])

  const perPerson = useMemo(() => {
    const map = new Map<string, number>()
    entries.filter((e) => e.status === 'STOPPED').forEach((e) => map.set(e.userId, (map.get(e.userId) ?? 0) + e.duration))
    return [...map.entries()].map(([userId, seconds]) => ({ userId, seconds })).sort((a, b) => b.seconds - a.seconds)
  }, [entries])

  if (!profile) return null
  const base = homeRouteForRole(profile.role)
  const back = <Link className="mb-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-muted no-underline hover:text-ink print:hidden" to={`${base}/tasks`}><ArrowLeft size={16} aria-hidden="true" /> Volver a tareas</Link>

  if (task === undefined) return <div className="mx-auto min-w-0 max-w-[1450px]">{back}<p role="status" className="text-muted">Cargando…</p></div>
  if (task === null) return <div className="min-w-0">{back}<p className="text-muted">La tarea no existe o no tienes acceso a ella.</p></div>

  const isOperator = profile.role === 'OPERATOR'
  const project = projects.find((p) => p.id === task.projectId)
  const client = clients.find((c) => c.id === project?.clientId)
  const userName = (id: string) => users.find((u) => u.id === id)?.name ?? '—'
  const subtasks = task.subtasks ?? []
  const comments = task.comments ?? []
  const totalSeconds = perPerson.reduce((s, p) => s + p.seconds, 0)
  const maxSeconds = Math.max(1, ...perPerson.map((p) => p.seconds))

  const save = (patch: Partial<Task>) => tasksService.update(task.id, patch)

  const changeStatus = async (status: TaskStatus) => {
    if (!task || status === task.status) return

    setSaveError(null)
    try {
      const patch = buildStatusPatch(task, status, profile)

      await save(patch)
      if (status === 'COMPLETED' && project?.supervisorId && project.supervisorId !== profile.id) {
        try {
          await notifyUser(project.supervisorId, `La tarea "${task.title}" fue marcada como completada`, `${client?.name ?? ''} · por ${profile.name}`, 'INFO', { kind: 'TASK_COMPLETED', sourceId: task.id, actorId: profile.id })
        } catch (notifyError) {
          console.error('No se pudo enviar la notificación de finalización:', notifyError)
        }
      }
    } catch (error) {
      console.error('Error al actualizar estado:', error)
      setSaveError('No se pudo actualizar el estado de la tarea. Comprueba tu conexión y permisos.')
    }
  }

  const changeAssignee = async (userId: string) => {
    await save({
      assignedUserId: userId,
      assignedBy: profile.id
    })
    if (userId && userId !== profile.id) {
      try {
        await notifyUser(userId, `Se te asignó la tarea "${task.title}"`, `Cliente: ${client?.name ?? '—'}`, 'INFO', { kind: 'TASK_ASSIGNED', sourceId: task.id, actorId: profile.id })
      } catch (notifyError) {
        console.error('No se pudo enviar la notificación de asignación:', notifyError)
      }
    }
  }

  const toggleSubtask = (id: string) => save({ subtasks: subtasks.map((s) => (s.id === id ? { ...s, done: !s.done } : s)) })

  const addSubtask = async () => {
    const title = newSubtask.trim()
    if (!title) return
    await save({ subtasks: [...subtasks, { id: newId(), title, done: false }] })
    setNewSubtask('')
  }

  const addComment = async () => {
    const text = commentText.trim()
    if (!text) return

    await save({
      comments: [
        ...comments,
        {
          id: newId(),
          userId: profile.id,
          userName: profile.name,
          text,
          createdAt: Date.now()
        }
      ]
    })

    setCommentText('')
    if (task.assignedUserId && task.assignedUserId !== profile.id) {
      try {
        await notifyUser(task.assignedUserId, `${profile.name} comentó en "${task.title}"`, text.slice(0, 120), 'INFO', { kind: 'TASK_COMMENT', sourceId: task.id, actorId: profile.id })
      } catch (notifyError) {
        console.error('No se pudo enviar la notificación del comentario:', notifyError)
      }
    }
  }

  const startEdit = () => { setDraft({ title: task.title, description: task.description }); setEditing(true) }
  const saveEdit = async () => { await save({ title: draft.title.trim() || task.title, description: draft.description }); setEditing(false) }

  const activity = { clientId: project?.clientId ?? '', projectId: task.projectId, taskId: task.id, description: task.title }
  const mine = timer.active?.taskId === task.id
  const otherActive = !!timer.active && !mine

  const handleStart = async () => setTimerError(await timer.start(activity))
  const due = task.dueDate ? new Date(task.dueDate + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '') : 'sin fecha'

  const tone = taskTone(task)
  const doneSubtasks = subtasks.filter((st) => st.done).length
  const estimatedSeconds = (task.estimatedHours ?? 0) * 3600
  const timeline = [
    ...(task.statusHistory ?? []).map((c) => ({
      at: c.changedAt, who: c.userName,
      text: `${STATUS_LABEL[c.from] ?? c.from} → ${STATUS_LABEL[c.to] ?? c.to}`, done: c.to === 'COMPLETED',
    })),
    ...(task.completionHistory ?? []).map((c) => ({ at: c.completedAt, who: c.userName, text: 'Marcó la tarea como completada', done: true })),
  ]
    .sort((a, b) => b.at - a.at)
    .filter((item, i, all) => !(item.done && all[i - 1]?.done && all[i - 1].at === item.at))
  const fmtDateTime = (ms: number) => new Date(ms).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

  return (
    <div className="mx-auto min-w-0 max-w-[1320px]">
      {back}
      <header className="mb-6 grid gap-2">
        <p className="eyebrow">{client?.name ?? 'Sin cliente'} · {project?.name ?? 'Sin proyecto'}</p>
        <div className="flex flex-wrap items-center gap-3">
          {editing
            ? <input aria-label="Título de la tarea" className="field min-w-[280px] grow font-display text-[1.4rem] font-semibold" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            : <h1 className="m-0">{task.title}</h1>}
          <TaskStatusBadge status={task.status} overdue={isOverdue(task)} />
          <PriorityTag priority={task.priority} />
        </div>
        <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5"><Avatar name={userName(task.assignedUserId)} size={22} muted={!task.assignedUserId} />Asignada a <strong className="text-ink">{task.assignedUserId ? userName(task.assignedUserId) : 'nadie'}</strong></span>
          {task.assignedBy && task.assignedBy !== task.assignedUserId && <span>· por {userName(task.assignedBy)}</span>}
          <span>· Vence <time dateTime={task.dueDate} className={`font-mono ${tone === 'late' ? 'font-semibold text-danger-ink' : 'text-ink'}`}>{due}</time></span>
        </p>
      </header>

      <div className="flex flex-wrap items-start gap-5">
        <div className="grid min-w-0 flex-[2_1_520px] gap-5">
          <SectionCard
            title="Descripción"
            actions={!isOperator && !editing && <button className="btn btn-ghost btn-sm" onClick={startEdit}><Pencil size={14} aria-hidden="true" /> Editar</button>}
          >
            {editing ? (
              <div className="grid gap-3">
                <textarea aria-label="Descripción" className="field min-h-[120px] w-full resize-y leading-relaxed" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                <div className="flex gap-2"><button className="btn btn-sm" onClick={saveEdit}>Guardar</button><button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancelar</button></div>
              </div>
            ) : (
              <p className="m-0 leading-relaxed whitespace-pre-wrap">{task.description || <span className="text-muted">Sin descripción.</span>}</p>
            )}
          </SectionCard>

          <SectionCard
            title="Subtareas"
            actions={subtasks.length > 0 && <span className="font-mono text-sm text-muted">{doneSubtasks}/{subtasks.length}</span>}
          >
            {subtasks.length > 0 && (
              <div aria-hidden="true" className="mb-3 h-1.5 overflow-hidden rounded-sm bg-subtle">
                <div className="h-full bg-success" style={{ width: `${(doneSubtasks / subtasks.length) * 100}%` }} />
              </div>
            )}
            <ul className="m-0 list-none p-0">
              {subtasks.map((st) => (
                <li key={st.id} className="border-0 border-b border-solid border-subtle">
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[0.92rem]">
                    <input type="checkbox" className="size-4 accent-[var(--action)]" checked={st.done} onChange={() => toggleSubtask(st.id)} />
                    <span className={st.done ? 'text-muted line-through' : undefined}>{st.title}</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex gap-2">
              <input aria-label="Nueva subtarea" className="field min-w-0 flex-1" placeholder="Agregar subtarea…" value={newSubtask} onChange={(e) => setNewSubtask(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addSubtask()} />
              <button className="btn btn-ghost" onClick={addSubtask}><Plus size={16} aria-hidden="true" /> Agregar</button>
            </div>
          </SectionCard>

          <SectionCard title="Comentarios" actions={comments.length > 0 && <span className="font-mono text-sm text-muted">{comments.length}</span>}>
            {comments.length === 0 && <p className="mt-0 text-sm text-muted">Aún no hay comentarios.</p>}
            <ul className="m-0 grid list-none gap-4 p-0">
              {comments.map((c) => (
                <li key={c.id} className="flex gap-3">
                  <Avatar name={c.userName} size={32} />
                  <div className="min-w-0 flex-1 rounded-lg bg-canvas px-3.5 py-2.5 text-[0.9rem]">
                    <p className="m-0 flex flex-wrap items-baseline gap-x-2"><strong className="text-[0.85rem]">{c.userName}</strong><small className="text-xs text-muted">{timeAgo(c.createdAt)}</small></p>
                    <p className="mx-0 mt-1 mb-0 wrap-anywhere whitespace-pre-wrap">{c.text}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-start gap-3 border-0 border-t border-solid border-border pt-4">
              <Avatar name={profile.name} size={32} />
              <div className="grid min-w-0 flex-1 gap-2">
                <textarea aria-label="Nuevo comentario" className="field min-h-[72px] w-full resize-y" rows={2} placeholder="Escribe un comentario…" value={commentText} onChange={(e) => setCommentText(e.target.value)} />
                <button className="btn btn-sm justify-self-end" onClick={addComment} disabled={!commentText.trim()}><Send size={14} aria-hidden="true" /> Comentar</button>
              </div>
            </div>
          </SectionCard>
        </div>

        <aside aria-label="Ficha de la tarea" className="grid min-w-0 flex-[1_1_300px] gap-5">
          <section aria-label="Cronómetro" className="timer-card grid gap-1 text-left">
            <span className="text-[0.68rem] font-semibold tracking-[0.08em] text-info-ink uppercase">{mine ? (timer.running ? 'Tiempo en curso' : 'Cronómetro en pausa') : 'Cronómetro'}</span>
            <span className="timer-display my-1 text-[2.3rem]">{mine ? formatClock(timer.elapsed) : '00:00:00'}</span>
            <div className="flex flex-wrap gap-2">
              {mine ? (
                <>
                  {timer.running
                    ? <button className="btn btn-ghost" onClick={timer.pause}><Pause size={15} aria-hidden="true" /> Pausar</button>
                    : <button className="btn btn-ghost" onClick={timer.resume}><Play size={15} aria-hidden="true" /> Reanudar</button>}
                  <button className="btn" onClick={timer.stop}><Square size={13} aria-hidden="true" /> Detener</button>
                </>
              ) : (
                <button className="btn" onClick={handleStart} disabled={otherActive}><Play size={15} aria-hidden="true" /> Iniciar</button>
              )}
              <button className="btn btn-ghost" aria-expanded={showManual} onClick={() => { setSent(false); setShowManual(v => !v) }}>Solicitar registro</button>
            </div>
            {otherActive && <p className="mx-0 mt-2 mb-0 text-[0.82rem] text-muted">Tienes un cronómetro en curso en otra actividad. Detenlo para iniciar este.</p>}
            {timerError && <p role="alert" className="mx-0 mt-2 mb-0 text-[0.82rem] text-danger-ink">{timerError}</p>}
            {sent && <p role="status" className="mx-0 mt-2 mb-0 text-[0.82rem] text-success-ink">Solicitud enviada. Las horas se sumarán al aprobarla.</p>}
            {showManual && <div className="mt-3"><LateTimeForm activity={activity} onSent={() => { setSent(true); setShowManual(false) }} /></div>}
          </section>

          <SectionCard title="Detalles">
            {saveError && <p role="alert" className="alert alert-error">{saveError}</p>}
            <div className="mb-4 flex items-center gap-3 rounded-lg bg-canvas px-3 py-2.5">
              <ToneCell tone={tone} />
              <span className="grid gap-0.5"><strong className="text-sm">{deadlineText(task)}</strong><span className="text-xs text-muted">Semáforo de vencimiento</span></span>
            </div>
            <div className="grid gap-3.5">
              <Field label="Estado">
                <select className="field w-full" value={task.status} onChange={(e) => changeStatus(e.target.value as TaskStatus)}>
                  {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Responsable">
                <select className="field w-full" value={task.assignedUserId} disabled={isOperator} onChange={(e) => changeAssignee(e.target.value)}>
                  <option value="">Sin asignar</option>
                  {users.filter((u) => u.active || u.id === task.assignedUserId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </Field>
              <Field label="Prioridad">
                <select className="field w-full" value={task.priority} disabled={isOperator} onChange={(e) => save({ priority: e.target.value as TaskPriority })}>
                  {Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Fecha límite">
                  <input className="field w-full font-mono" type="date" value={task.dueDate} disabled={isOperator} onChange={(e) => save({ dueDate: e.target.value })} />
                </Field>
                <Field label="Horas est.">
                  <input className="field w-full font-mono" type="number" min="0" step="0.5" value={task.estimatedHours ?? 0} disabled={isOperator} onChange={(e) => save({ estimatedHours: Number(e.target.value) })} />
                </Field>
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Tiempo registrado">
            <p className="m-0 font-mono text-[1.9rem] leading-none font-medium text-ink">
              {formatHours(totalSeconds)}{!!task.estimatedHours && <span className="text-base font-normal text-muted"> / {task.estimatedHours} h</span>}
            </p>
            {estimatedSeconds > 0 && (
              <div aria-hidden="true" className="mt-3 h-1.5 overflow-hidden rounded-sm bg-subtle">
                <div className={`h-full ${totalSeconds > estimatedSeconds ? 'bg-danger' : 'bg-action'}`} style={{ width: `${Math.min(100, (totalSeconds / estimatedSeconds) * 100)}%` }} />
              </div>
            )}
            <div className="mt-4">
              {perPerson.length === 0 && <p className="m-0 text-sm text-muted">Aún no hay tiempo registrado.</p>}
              {perPerson.map((pp) => (
                <div className="bar-row grid-cols-[minmax(0,1fr)_minmax(0,1fr)_56px]" key={pp.userId}>
                  <span className="bar-label">{userName(pp.userId)}</span>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${(pp.seconds / maxSeconds) * 100}%` }} /></div>
                  <span className="bar-value">{formatHours(pp.seconds)}</span>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Historial" actions={<History size={16} aria-hidden="true" className="text-muted" />}>
            {timeline.length === 0 ? (
              <p className="m-0 text-sm text-muted">Esta tarea todavía no tiene cambios de estado registrados.</p>
            ) : (
              <ol className="m-0 list-none p-0">
                {timeline.map((item, i) => (
                  <li key={`${item.at}-${i}`} className="relative grid grid-cols-[18px_1fr] gap-3 pb-4 last:pb-0">
                    {i < timeline.length - 1 && <span aria-hidden="true" className="absolute top-5 bottom-0 left-[8px] w-px bg-border" />}
                    <span aria-hidden="true" className={`mt-0.5 grid size-[18px] place-items-center rounded-full ${item.done ? 'bg-success text-white' : 'border-2 border-solid border-control bg-surface'}`}>
                      {item.done && <CircleCheck size={12} strokeWidth={2.6} />}
                    </span>
                    <div className="grid gap-0.5 text-sm">
                      <span><strong>{item.who}</strong> <span className="text-muted">· {item.text}</span></span>
                      <time className="font-mono text-xs text-muted">{fmtDateTime(item.at)}</time>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>
        </aside>
      </div>
    </div>
  )
}
