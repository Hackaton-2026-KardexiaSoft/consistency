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
import { ArrowLeft, CircleCheck, Pause, Pencil, Play, Plus, Send, Square } from 'lucide-react'
import { Avatar, Field, Modal, ToneCell } from '../../components/ui'
import { TaskStatusBadge } from './PriorityTag'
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
  const [tab, setTab] = useState<'work' | 'comments' | 'time' | 'history'>('work')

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

  const tabs = [
    { id: 'work', label: 'Trabajo', count: subtasks.length ? `${doneSubtasks}/${subtasks.length}` : undefined },
    { id: 'comments', label: 'Comentarios', count: comments.length || undefined },
    { id: 'time', label: 'Tiempo', count: formatHours(totalSeconds) },
    { id: 'history', label: 'Historial', count: timeline.length || undefined },
  ] as const
  const propCell = 'grid min-w-0 content-start gap-1.5 border-0 border-solid border-border px-4 py-3 [&:not(:first-child)]:border-l max-md:[&:not(:first-child)]:border-l-0 max-md:border-t max-md:first:border-t-0'

  return (
    <div className="mx-auto min-w-0 max-w-[1100px]">
      {back}
      <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 flex-[1_1_420px] gap-2">
          <p className="eyebrow">{client?.name ?? 'Sin cliente'} · {project?.name ?? 'Sin proyecto'}</p>
          {editing
            ? <input aria-label="Título de la tarea" className="field w-full font-display text-[1.4rem] font-semibold" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            : <h1 className="m-0">{task.title}</h1>}
          <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <TaskStatusBadge status={task.status} overdue={isOverdue(task)} />
            {task.assignedBy && task.assignedBy !== task.assignedUserId && <span>Asignada por {userName(task.assignedBy)}</span>}
          </p>
        </div>

        <section aria-label="Cronómetro de la tarea" className="flex flex-wrap items-center gap-2 rounded-[10px] bg-ink py-2 pr-2 pl-4 text-white">
          <span className="grid leading-tight">
            <span className="text-[0.62rem] font-semibold tracking-[0.1em] text-nav-label uppercase">{mine ? (timer.running ? 'En curso' : 'En pausa') : 'Cronómetro'}</span>
            <span className="font-mono text-[1.3rem] font-medium tabular-nums">{mine ? formatClock(timer.elapsed) : '00:00:00'}</span>
          </span>
          {mine ? (
            <>
              {timer.running
                ? <button className="inline-grid size-10 cursor-pointer place-items-center rounded-md border-0 bg-white/10 text-white hover:bg-white/20" onClick={timer.pause} aria-label="Pausar"><Pause size={16} aria-hidden="true" /></button>
                : <button className="inline-grid size-10 cursor-pointer place-items-center rounded-md border-0 bg-white/10 text-white hover:bg-white/20" onClick={timer.resume} aria-label="Reanudar"><Play size={16} aria-hidden="true" /></button>}
              <button className="inline-grid size-10 cursor-pointer place-items-center rounded-md border-0 bg-brass text-ink hover:bg-brass-hover" onClick={timer.stop} aria-label="Detener"><Square size={14} aria-hidden="true" /></button>
            </>
          ) : (
            <button className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-brass px-3 text-sm font-semibold text-ink hover:bg-brass-hover disabled:opacity-50" onClick={handleStart} disabled={otherActive} title={otherActive ? 'Tienes un cronómetro en curso en otra actividad' : undefined}><Play size={15} aria-hidden="true" /> Iniciar</button>
          )}
          <button className="inline-flex min-h-10 cursor-pointer items-center rounded-md border-0 bg-transparent px-2.5 text-sm font-semibold text-nav-text hover:bg-white/10 hover:text-white" onClick={() => { setSent(false); setShowManual(true) }}>Solicitar registro</button>
        </section>
      </header>

      {otherActive && <p className="alert alert-info">Tienes un cronómetro en curso en otra actividad. Detenlo para iniciar este.</p>}
      {timerError && <p role="alert" className="alert alert-error">{timerError}</p>}
      {sent && <p role="status" className="alert alert-success">Solicitud enviada. Las horas se sumarán al aprobarla.</p>}
      {saveError && <p role="alert" className="alert alert-error">{saveError}</p>}
      {showManual && (
        <Modal title="Solicitar registro de tiempo" description={task.title} onClose={() => setShowManual(false)} width={520}>
          <LateTimeForm embedded activity={activity} onCancel={() => setShowManual(false)} onSent={() => { setSent(true); setShowManual(false) }} />
        </Modal>
      )}

      <section aria-label="Propiedades de la tarea" className="mb-6 grid overflow-hidden rounded-[10px] border border-solid border-border bg-surface md:grid-cols-[1.1fr_1.3fr_1fr_1.1fr_0.8fr]">
        <div className={propCell}>
          <span className="text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">Plazo</span>
          <span className="flex items-center gap-2"><ToneCell tone={tone} size="sm" /><strong className="text-sm">{deadlineText(task)}</strong></span>
        </div>
        <Field label="Estado" className={propCell}>
          <select className="field w-full" value={task.status} onChange={(e) => changeStatus(e.target.value as TaskStatus)}>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Responsable" className={propCell}>
          <select className="field w-full" value={task.assignedUserId} disabled={isOperator} onChange={(e) => changeAssignee(e.target.value)}>
            <option value="">Sin asignar</option>
            {users.filter((u) => u.active || u.id === task.assignedUserId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="Prioridad" className={propCell}>
          <select className="field w-full" value={task.priority} disabled={isOperator} onChange={(e) => save({ priority: e.target.value as TaskPriority })}>
            {Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Fecha límite" className={propCell}>
          <input className="field w-full font-mono" type="date" value={task.dueDate} disabled={isOperator} onChange={(e) => save({ dueDate: e.target.value })} />
        </Field>
      </section>

      <div role="tablist" aria-label="Secciones de la tarea" className="mb-5 flex gap-1 overflow-x-auto border-0 border-b border-solid border-border">
        {tabs.map(t => (
          <button key={t.id} type="button" role="tab" id={`tarea-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`tarea-panel-${t.id}`} onClick={() => setTab(t.id)}
            className={`-mb-px inline-flex min-h-11 cursor-pointer items-center gap-2 border-0 border-b-2 border-solid bg-transparent px-4 text-sm font-semibold whitespace-nowrap ${tab === t.id ? 'border-brass text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
            {t.label}{t.count !== undefined && <span className="rounded-full bg-subtle px-2 font-mono text-xs">{t.count}</span>}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`tarea-panel-${tab}`} aria-labelledby={`tarea-tab-${tab}`} className="min-w-0">
        {tab === 'work' && (
          <div className="grid gap-8">
            <section aria-labelledby="titulo-descripcion" className="grid gap-3">
              <div className="flex items-center justify-between gap-3">
                <h2 id="titulo-descripcion" className="m-0 text-[1.1rem]">Descripción</h2>
                {!isOperator && !editing && <button className="btn btn-ghost btn-sm" onClick={startEdit}><Pencil size={14} aria-hidden="true" /> Editar</button>}
              </div>
              {editing ? (
                <div className="grid gap-3">
                  <textarea aria-label="Descripción" className="field min-h-[140px] w-full resize-y leading-relaxed" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                  <div className="flex gap-2"><button className="btn btn-sm" onClick={saveEdit}>Guardar</button><button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancelar</button></div>
                </div>
              ) : (
                <p className="m-0 max-w-[75ch] leading-relaxed whitespace-pre-wrap">{task.description || <span className="text-muted">Sin descripción.</span>}</p>
              )}
            </section>

            <section aria-labelledby="titulo-subtareas" className="grid gap-3">
              <div className="flex items-center justify-between gap-3">
                <h2 id="titulo-subtareas" className="m-0 text-[1.1rem]">Subtareas</h2>
                {subtasks.length > 0 && <span className="font-mono text-sm text-muted">{doneSubtasks}/{subtasks.length}</span>}
              </div>
              {subtasks.length > 0 && <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-sm bg-subtle"><div className="h-full bg-success" style={{ width: `${(doneSubtasks / subtasks.length) * 100}%` }} /></div>}
              <ul className="m-0 list-none overflow-hidden rounded-[10px] border border-solid border-border bg-surface p-0">
                {subtasks.map((st) => (
                  <li key={st.id} className="border-0 border-b border-solid border-subtle">
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-4 text-[0.92rem]">
                      <input type="checkbox" className="size-4 accent-[var(--action)]" checked={st.done} onChange={() => toggleSubtask(st.id)} />
                      <span className={st.done ? 'text-muted line-through' : undefined}>{st.title}</span>
                    </label>
                  </li>
                ))}
                <li className="flex gap-2 bg-canvas px-3 py-2.5">
                  <input aria-label="Nueva subtarea" className="field min-w-0 flex-1" placeholder="Agregar subtarea…" value={newSubtask} onChange={(e) => setNewSubtask(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addSubtask()} />
                  <button className="btn btn-ghost" onClick={addSubtask}><Plus size={16} aria-hidden="true" /> Agregar</button>
                </li>
              </ul>
            </section>
          </div>
        )}

        {tab === 'comments' && (
          <section aria-label="Comentarios" className="grid max-w-[760px] gap-5">
            <div className="flex items-start gap-3">
              <Avatar name={profile.name} size={32} />
              <div className="grid min-w-0 flex-1 gap-2">
                <textarea aria-label="Nuevo comentario" className="field min-h-[80px] w-full resize-y" rows={2} placeholder="Escribe un comentario…" value={commentText} onChange={(e) => setCommentText(e.target.value)} />
                <button className="btn btn-sm justify-self-end" onClick={addComment} disabled={!commentText.trim()}><Send size={14} aria-hidden="true" /> Comentar</button>
              </div>
            </div>
            {comments.length === 0 ? <p className="m-0 text-sm text-muted">Aún no hay comentarios.</p> : (
              <ul className="m-0 grid list-none gap-4 p-0">
                {[...comments].reverse().map((c) => (
                  <li key={c.id} className="flex gap-3">
                    <Avatar name={c.userName} size={32} />
                    <div className="min-w-0 flex-1 rounded-lg border border-solid border-border bg-surface px-4 py-3 text-[0.9rem]">
                      <p className="m-0 flex flex-wrap items-baseline gap-x-2"><strong className="text-[0.85rem]">{c.userName}</strong><small className="text-xs text-muted">{timeAgo(c.createdAt)}</small></p>
                      <p className="mx-0 mt-1 mb-0 wrap-anywhere whitespace-pre-wrap">{c.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {tab === 'time' && (
          <section aria-label="Tiempo registrado" className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <div className="grid content-start gap-3 rounded-[10px] border border-solid border-border bg-surface p-5">
              <span className="text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">Total registrado</span>
              <p className="m-0 font-mono text-[2rem] leading-none font-medium text-ink">{formatHours(totalSeconds)}</p>
              {estimatedSeconds > 0 ? (
                <>
                  <div aria-hidden="true" className="h-2 overflow-hidden rounded-sm bg-subtle"><div className={`h-full ${totalSeconds > estimatedSeconds ? 'bg-danger' : 'bg-action'}`} style={{ width: `${Math.min(100, (totalSeconds / estimatedSeconds) * 100)}%` }} /></div>
                  <span className="text-sm text-muted">de <span className="font-mono">{task.estimatedHours} h</span> estimadas</span>
                </>
              ) : <span className="text-sm text-muted">Sin horas estimadas</span>}
              <Field label="Horas estimadas">
                <input className="field w-32 font-mono" type="number" min="0" step="0.5" value={task.estimatedHours ?? 0} disabled={isOperator} onChange={(e) => save({ estimatedHours: Number(e.target.value) })} />
              </Field>
            </div>
            <div className="rounded-[10px] border border-solid border-border bg-surface p-5">
              <h2 className="mt-0 mb-4 text-[1.05rem]">Por persona</h2>
              {perPerson.length === 0 && <p className="m-0 text-sm text-muted">Aún no hay tiempo registrado.</p>}
              {perPerson.map((pp) => (
                <div className="bar-row grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_64px]" key={pp.userId}>
                  <span className="bar-label">{userName(pp.userId)}</span>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${(pp.seconds / maxSeconds) * 100}%` }} /></div>
                  <span className="bar-value">{formatHours(pp.seconds)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === 'history' && (
          <section aria-label="Historial de la tarea" className="max-w-[640px]">
            {timeline.length === 0 ? (
              <p className="m-0 text-sm text-muted">Esta tarea todavía no tiene cambios de estado registrados.</p>
            ) : (
              <ol className="m-0 list-none p-0">
                {timeline.map((item, i) => (
                  <li key={`${item.at}-${i}`} className="relative grid grid-cols-[18px_1fr] gap-3 pb-5 last:pb-0">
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
          </section>
        )}
      </div>
    </div>
  )
}
