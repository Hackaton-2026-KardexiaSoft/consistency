import LateTimeForm from '../timeTracker/LateTimeForm'
import React, { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { where } from 'firebase/firestore'
import { tasksService } from './tasksService'
import { STATUS_LABEL, PRIORITY_LABEL, isOverdue } from './TasksPage'
import { buildStatusPatch } from './statusHistory'
import { projectsService } from '../projects/projectsService'
import { clientsService } from '../clients/clientsService'
import { timeEntriesService } from '../timeTracker/timeTrackerService'
import { useTimer } from '../timeTracker/useTimer'
import { useUsers } from '../users/useUsers'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { notifyUser } from '../../services/notify'
import { formatClock, formatHours } from '../../services/billing'
import { initials, timeAgo } from '../../services/period'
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
  const back = <Link className="mb-[0.6rem] inline-block text-[0.82rem] text-muted no-underline print:hidden" to={`${base}/tasks`}>← Volver al tablero</Link>

  if (task === undefined) return <div className="mx-auto min-w-0 max-w-[1450px]">{back}<p>Cargando…</p></div>
  if (task === null) return <div className="min-w-0">{back}<p>La tarea no existe o no tienes acceso a ella.</p></div>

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
      alert('No se pudo actualizar el estado de la tarea.')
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

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const deadline = task.dueDate
    ? new Date(task.dueDate + 'T00:00:00')
    : null

  const daysLeft = deadline
    ? Math.round((deadline.getTime() - today.getTime()) / 86400000)
    : null

  const deadlineLevel =
    task.status === 'COMPLETED' ? 'completed'
    : daysLeft === null ? 'neutral'
    : daysLeft < 0 ? 'overdue'
    : daysLeft <= 3 ? 'danger'
    : daysLeft <= 7 ? 'warning'
    : 'safe'

  const deadlineTone = {
    safe: 'border-green-200 bg-green-50 text-green-800',
    completed: 'border-green-200 bg-green-50 text-green-800',
    warning: 'border-amber-200 bg-amber-50 text-amber-800',
    danger: 'border-red-200 bg-red-50 text-red-800',
    overdue: 'border-red-200 bg-red-50 text-red-800',
    neutral: 'border-border bg-slate-50 text-slate-600',
  }
  const statCard = 'flex min-w-0 flex-col items-start justify-center gap-2.5 rounded-xl border border-solid p-[18px] [&>strong]:text-[15px]'
  const historyItem = 'ml-[5px] border-0 border-l-2 border-solid border-border pb-[18px] pl-[18px] last:border-transparent [&_strong]:mb-[5px] [&_strong]:block [&_small]:text-[12px] [&_small]:text-muted'
  const deadlineLabel =
    task.status === 'COMPLETED' ? 'Completada'
    : daysLeft === null ? 'Sin fecha límite'
    : daysLeft < 0 ? 'Vencida'
    : daysLeft === 0 ? 'Vence hoy'
    : daysLeft <= 3 ? 'Urgente'
    : daysLeft <= 7 ? 'Próxima a vencer'
    : 'En tiempo'

  return (
    <div className="min-w-0">
      {back}
      <div className="flex flex-wrap items-center gap-[0.7rem] [&_h1]:m-0">
        {editing
          ? <input className="field text-[1.2rem] font-bold min-w-[280px]" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          : <h1>{task.title}</h1>}
        <span className={'priority-pill priority-' + task.priority.toLowerCase()}>Prioridad {PRIORITY_LABEL[task.priority].toLowerCase()}</span>
      </div>
      <p className="mx-0 mt-0 mb-[1.1rem] text-[0.88rem] text-muted">
        {client?.name ?? '—'} · Asignada a {userName(task.assignedUserId)} · <span className={isOverdue(task) ? 'overdue' : ''}>Vence {due}</span>
        {task.assignedBy && task.assignedBy !== task.assignedUserId && <> · Asignada por {userName(task.assignedBy)}</>}
      </p>

      <div className="my-6 grid grid-cols-4 gap-3.5 max-[1100px]:grid-cols-2 max-[650px]:grid-cols-1">
        <div className={`${statCard} border-border bg-surface`}>
          <span className="text-[12px] font-semibold text-muted">Estado</span>
          <strong>{STATUS_LABEL[task.status]}</strong>
        </div>

        <div className={`${statCard} border-border bg-surface`}>
          <span className="text-[12px] font-semibold text-muted">Prioridad</span>
          <span className={'priority-pill priority-' + task.priority.toLowerCase()}>
            {PRIORITY_LABEL[task.priority]}
          </span>
        </div>

        <div className={`${statCard} ${deadlineTone[deadlineLevel]}`}>
          <span className="text-[12px] font-semibold">Semáforo de vencimiento</span>
          <strong>{deadlineLabel}</strong>
        </div>

        <div className={`${statCard} border-border bg-surface`}>
          <span className="text-[12px] font-semibold text-muted">Horas estimadas</span>
          <strong>{task.estimatedHours ?? 0} h</strong>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1.9fr)_minmax(260px,1fr)] gap-[1.1rem] max-[860px]:grid-cols-1">
        <div className="flex flex-col gap-[1.1rem]">
          <div className="timer-card">
            <div className="text-[0.68rem] tracking-[0.08em] text-muted uppercase">{mine ? (timer.running ? 'Tiempo en curso' : 'Cronómetro en pausa') : 'Cronómetro'}</div>
            <div className="timer-display">{mine ? formatClock(timer.elapsed) : '00:00:00'}</div>
            <div className="flex flex-wrap justify-center gap-[0.6rem]">
              {mine ? (
                <>
                  {timer.running
                    ? <button className="btn btn-ghost" onClick={timer.pause}>⏸ Pausar</button>
                    : <button className="btn btn-ghost" onClick={timer.resume}>▶ Reanudar</button>}
                  <button className="btn" onClick={timer.stop}>⏹ Detener</button>
                </>
              ) : (
                <button className="btn" onClick={handleStart} disabled={otherActive}>▶ Iniciar</button>
              )}
              <button className="btn btn-ghost" onClick={() => { setSent(false); setShowManual(v => !v) }}>Solicitar registro</button>
            </div>
            {otherActive && <p className="mx-0 mt-[0.6rem] mb-0 text-[0.82rem] text-muted">Tienes un cronómetro en curso en otra actividad. Detenlo para iniciar este.</p>}
            {timerError && <p className="mx-0 mt-[0.6rem] mb-0 text-[0.82rem] text-muted text-danger">{timerError}</p>}
            {sent && <p role="status">Solicitud enviada. Las horas se sumarán al aprobarla.</p>}
            {showManual && (
              <LateTimeForm activity={activity} onSent={() => { setSent(true); setShowManual(false) }} />
            )}
          </div>

          <div className="card">
            <h2>Descripción {!isOperator && !editing && <button className="btn btn-ghost btn-sm" onClick={startEdit}>Editar</button>}</h2>
            {editing ? (
              <>
                <textarea className="field w-full min-h-[80px]" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                <div className="add-row"><button className="btn btn-sm" onClick={saveEdit}>Guardar</button><button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancelar</button></div>
              </>
            ) : (
              <p className="m-0 whitespace-pre-wrap">{task.description || <span className="text-muted">Sin descripción.</span>}</p>
            )}

            <h2 className="mt-[1.3rem]">Subtareas {subtasks.length > 0 && <small>{subtasks.filter((s) => s.done).length}/{subtasks.length}</small>}</h2>
            {subtasks.map((s) => (
              <label key={s.id} className="flex items-center gap-[0.55rem] border-0 border-b border-solid border-border py-[0.45rem] text-[0.9rem]">
                <input type="checkbox" checked={s.done} onChange={() => toggleSubtask(s.id)} />
                <span className={s.done ? 'text-muted line-through' : undefined}>{s.title}</span>
              </label>
            ))}
            <div className="add-row">
              <input placeholder="Agregar subtarea…" value={newSubtask} onChange={(e) => setNewSubtask(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addSubtask()} />
              <button className="btn btn-sm" onClick={addSubtask}>Agregar</button>
            </div>
          </div>

          <div className="card">
            <h2>Comentarios</h2>
            {comments.length === 0 && <p className="text-[0.85rem] text-muted">Aún no hay comentarios.</p>}
            {comments.map((c) => (
              <div className="mb-[0.9rem] flex gap-[0.7rem]" key={c.id}>
                <div className="avatar avatar-sm">{initials(c.userName)}</div>
                <div className="min-w-0 text-[0.88rem]"><strong className="text-[0.85rem]">{c.userName}</strong><small className="ml-[0.4rem] text-muted">{timeAgo(c.createdAt)}</small><p className="mx-0 mt-[0.2rem] mb-0 wrap-anywhere whitespace-pre-wrap">{c.text}</p></div>
              </div>
            ))}
            <div className="add-row">
              <textarea rows={2} placeholder="Escribe un comentario…" value={commentText} onChange={(e) => setCommentText(e.target.value)} />
              <button className="btn btn-sm self-end" onClick={addComment}>Comentar</button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-[1.1rem]">
          <div className="card">
            <h2>Detalles</h2>
            <div className="detail-row">
              <label>Estado</label>
              <select value={task.status} onChange={(e) => changeStatus(e.target.value as TaskStatus)}>
                {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="detail-row">
              <label>Responsable</label>
              <select value={task.assignedUserId} disabled={isOperator} onChange={(e) => changeAssignee(e.target.value)}>
                <option value="">Sin asignar</option>
                {users.filter((u) => u.active || u.id === task.assignedUserId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </div>
            <div className="detail-row"><label>Cliente</label><input value={client?.name ?? '—'} disabled /></div>
            <div className="detail-row">
              <label>Prioridad</label>
              <select value={task.priority} disabled={isOperator} onChange={(e) => save({ priority: e.target.value as TaskPriority })}>
                {Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="detail-row">
              <label>Fecha límite</label>
              <input type="date" value={task.dueDate} disabled={isOperator} onChange={(e) => save({ dueDate: e.target.value })} />
            </div>
            <div className="detail-row mb-0">
              <label>Horas estimadas</label>
              <input type="number" min="0" step="0.5" value={task.estimatedHours ?? 0} disabled={isOperator} onChange={(e) => save({ estimatedHours: Number(e.target.value) })} />
            </div>
          </div>

          <div className="card">
            <h2>Historial de cambios de estado {!!task.statusHistory?.length && <small>{task.statusHistory.length}</small>}</h2>

            {!task.statusHistory?.length ? (
              <p className="text-[0.85rem] text-muted">
                Esta tarea todavía no tiene cambios de estado registrados.
              </p>
            ) : (
              <div className="flex flex-col">
                {[...task.statusHistory]
                  .sort((a, b) => b.changedAt - a.changedAt)
                  .map((change, index) => (
                    <div className={historyItem} key={`${change.changedAt}-${index}`}>
                      <div>
                        <strong>{change.userName}</strong>
                        <p className="text-[0.85rem] text-muted">
                          {STATUS_LABEL[change.from] ?? change.from} → {STATUS_LABEL[change.to] ?? change.to}
                        </p>
                      </div>
                      <small>
                        {new Date(change.changedAt).toLocaleString('es-MX')}
                      </small>
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="card">
            <h2>Historial de finalización</h2>

            {!task.completionHistory?.length ? (
              <p className="text-[0.85rem] text-muted">
                Esta tarea todavía no tiene finalizaciones registradas.
              </p>
            ) : (
              <div className="flex flex-col">
                {[...task.completionHistory]
                  .sort((a, b) => b.completedAt - a.completedAt)
                  .map((entry, index) => (
                    <div className={historyItem} key={`${entry.completedAt}-${index}`}>
                      <div>
                        <strong>{entry.userName}</strong>
                        <p className="text-[0.85rem] text-muted">
                          Marcó la tarea como completada
                        </p>
                      </div>
                      <small>
                        {new Date(entry.completedAt).toLocaleString('es-MX')}
                      </small>
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="card">
            <h2>Tiempo registrado</h2>
            <div className="text-[1.9rem] font-bold [&>small]:text-[0.85rem] [&>small]:font-normal [&>small]:text-muted">{formatHours(totalSeconds)} {!!task.estimatedHours && <small>/ {task.estimatedHours} h est.</small>}</div>
            <div className="mt-[0.8rem]">
              {perPerson.length === 0 && <p className="text-[0.85rem] text-muted">Aún no hay tiempo registrado.</p>}
              {perPerson.map((p) => (
                <div className="bar-row grid-cols-[80px_1fr_48px]" key={p.userId}>
                  <span className="bar-label">{userName(p.userId)}</span>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${(p.seconds / maxSeconds) * 100}%` }} /></div>
                  <span className="bar-value">{formatHours(p.seconds)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
