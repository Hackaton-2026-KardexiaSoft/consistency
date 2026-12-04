import { Link } from 'react-router-dom'
import { PageHeader } from '../../components/PageHeader'
import { groupHours, historyRows, localDay, originLabel } from './timeHistory'
import { can } from '../../services/permissions'
import LateTimeInbox from './LateTimeInbox'
import LateTimeForm from './LateTimeForm'
import React, { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, FileClock, FolderOpen, Pause, Play, Plus, Square } from 'lucide-react'
import { Avatar, Drawer, EmptyState, Field, Modal, SectionCard } from '../../components/ui'
import { auth, db } from '../../firebase/config'
import { addDoc, collection, serverTimestamp, where } from 'firebase/firestore'
import { timeEntriesService, startOfWeek, WEEKLY_GOAL_SECONDS } from './timeTrackerService'
import { useTimer, isUnassigned } from './useTimer'
import StopTimerModal from './StopTimerModal'
import ActivityPicker, { PickerValue } from './ActivityPicker'
import { clientsService } from '../clients/clientsService'
import { projectsService } from '../projects/projectsService'
import { tasksService } from '../tasks/tasksService'
import { useUsers } from '../users/useUsers'
import { useAuth } from '../../hooks/useAuth'
import { LEVEL_LABEL, entryLevel, formatClock } from '../../services/billing'
import { entryDate } from '../../services/period'
import { Client, Project, Task, TimeEntry } from '../../models'

const DAY = 86400000
const emptyPick: PickerValue = { clientId: '', projectId: '', taskId: '' }

function weekLabel(start: number): string {
  const a = new Date(start)
  const b = new Date(start + 6 * DAY)
  const mon = b.toLocaleDateString('es-MX', { month: 'short' }).replace('.', '')
  return `Semana del ${a.getDate()}–${b.getDate()} ${mon}`
}

export default function TimeTrackerPage() {
  const { profile } = useAuth()
  const timer = useTimer()
  const users = useUsers()
  const [all, setAll] = useState<TimeEntry[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [tasks, setTasks] = useState<Task[]>([])

  const [week, setWeek] = useState(String(startOfWeek()))
  const weekEnd = (start: number) => {
    const end = new Date(start)
    end.setDate(end.getDate() + 6)
    return localDay(end.getTime())
  }
  const [from, setFrom] = useState(() => localDay(Number(week)))
  const [to, setTo] = useState(() => weekEnd(Number(week)))
  const invalidPeriod = !from || !to || from > to
  const [employee, setEmployee] = useState('')
  const [showManual, setShowManual] = useState(false)
  const [stopOpen, setStopOpen] = useState(false)

  const [latePick, setLatePick] = useState<PickerValue>(emptyPick)
  const [lateOpen, setLateOpen] = useState(false)

  const [pick, setPick] = useState<PickerValue>(emptyPick)
  const [description, setDescription] = useState('')
  const [sent, setSent] = useState(false)
  const [manualPick, setManualPick] = useState<PickerValue>(emptyPick)
  const [error, setError] = useState<string | null>(null)

  const [manual, setManual] = useState({ date: '', from: '', to: '' })
  const [manualDescription, setManualDescription] = useState('')
  const [manualError, setManualError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function handleManual(event: React.FormEvent) {
    event.preventDefault()
    if (submitting) return
    const userId = auth.currentUser?.uid
    if (!userId) return setManualError('Inicia sesión para solicitar el registro.')
    const startTime = new Date(manual.date + 'T' + manual.from).getTime()
    const endTime = new Date(manual.date + 'T' + manual.to).getTime()
    if (!(endTime > startTime) || endTime > Date.now()) return setManualError('Elige un intervalo válido que ya haya terminado.')
    setSubmitting(true)
    setManualError('')
    try {
      await addDoc(collection(db, 'lateTimeRequests'), {
        kind: 'STANDARD', requestedAt: serverTimestamp(), status: 'PENDING',
        entry: { ...manualPick, description: manualDescription.trim(), userId, startTime, endTime,
          duration: (endTime - startTime) / 1000, type: 'MANUAL', status: 'STOPPED' },
      })
      setManual({ date: '', from: '', to: '' })
      setManualPick(emptyPick)
      setManualDescription('')
      setShowManual(false)
      setSent(true)
    } catch {
      setManualError('No se pudo enviar la solicitud. Comprueba la conexión y los permisos.')
    } finally { setSubmitting(false) }
  }

  const isOperator = profile?.role === 'OPERATOR'

  useEffect(() => {
    const u1 = clientsService.subscribe(setClients)
    const u2 = projectsService.subscribe(setProjects)
    const u3 = tasksService.subscribe(setTasks)
    return () => { u1(); u2(); u3() }
  }, [])

  // El Operador solo puede leer sus propios registros (reglas de Firestore).
  useEffect(() => {
    if (!profile) return
    return timeEntriesService.subscribe(setAll, isOperator ? [where('userId', '==', profile.id)] : [])
  }, [profile, isOperator])

  const team = can(profile?.role, 'team.view')
  const rows = useMemo(() => profile ? historyRows(all, from, to, team ? employee : profile.id) : [],
    [all, from, to, team, employee, profile])
  const groups = useMemo(() => groupHours(team ? rows : []), [team, rows])
  const userName = (id: string) => users.find(u => u.id === id)?.name || id
  const clientName = (id: string) => clients.find(c => c.id === id)?.name || (id ? 'Cliente ' + id : 'Sin cliente')
  const projectName = (id: string) => projects.find(p => p.id === id)?.name || (id ? 'Proyecto ' + id : 'Sin proyecto')
  const taskTitle = (id: string) => tasks.find(t => t.id === id)?.title || (id ? 'Tarea ' + id : 'Sin tarea')
  const ref = () => ({ ...pick, description })

  const handleStart = async () => {
    setError(null)
    setError(await timer.start(ref()))
    setDescription('')
  }



  const remaining = Math.max(0, WEEKLY_GOAL_SECONDS - timer.weekSeconds)
  const hm = (s: number) => `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
  const activeTask = timer.active ? tasks.find((t) => t.id === timer.active!.taskId) : null

  const weekPct = Math.min(100, (timer.weekSeconds / WEEKLY_GOAL_SECONDS) * 100)
  const periodSeconds = rows.reduce((sum, e) => sum + e.duration, 0)
  const openLate = () => { setSent(false); setLatePick(emptyPick); setLateOpen(true) }
  const collaborators = Array.from(new Set([...users.filter(u => !employee || u.id === employee).map(u => u.id), ...groups.keys()]))
    .sort((a, b) => userName(a).localeCompare(userName(b), 'es'))
  const maxCollaborator = Math.max(1, ...collaborators.map(id => groups.get(id)?.seconds ?? 0))

  // ----- Semana en 7 columnas (lunes de la fecha "Desde") -----
  const fromDate = new Date((from || localDay(Date.now())) + 'T00:00:00')
  const monday = startOfWeek(fromDate)
  const goToWeek = (start: number) => {
    setWeek(String(start))
    setFrom(localDay(start))
    setTo(weekEnd(start))
  }
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = monday + i * DAY
    const key = localDay(start)
    const items = rows.filter(e => localDay(entryDate(e)) === key).sort((x, y) => entryDate(x) - entryDate(y))
    return { key, start, items, seconds: items.reduce((sum, e) => sum + e.duration, 0) }
  })
  const dayMax = Math.max(8 * 3600, ...days.map(d => d.seconds))
  const todayKey = localDay(Date.now())
  const hourLabel = (ms: number | null) => ms ? new Date(ms).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '—'
  const byDay = Array.from(new Set(rows.map(e => localDay(entryDate(e))))).sort().reverse()
    .map(key => ({ key, items: rows.filter(e => localDay(entryDate(e)) === key).sort((x, y) => entryDate(y) - entryDate(x)) }))

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Trabajo"
        title="Registro de tiempos"
        description={isOperator ? 'Tu semana de trabajo día por día, tus solicitudes y tu historial.' : 'La semana del equipo día por día, solicitudes por revisar e historial.'}
        actions={<>
          {isOperator && <Link to="../expedientes" className="btn btn-ghost no-underline"><FolderOpen size={16} aria-hidden="true" /> Expedientes</Link>}
          <button className="btn btn-ghost" type="button" aria-haspopup="dialog" onClick={openLate}><FileClock size={16} aria-hidden="true" /> Extemporáneo</button>
          <button className="btn" type="button" onClick={() => { setSent(false); setShowManual(true) }}><Plus size={16} aria-hidden="true" /> Solicitar registro</button>
        </>}
      />

      {lateOpen && (
        <Modal title="Registro extemporáneo" description="Para tiempo que no se registró con el cronómetro. Lo revisa un supervisor." onClose={() => setLateOpen(false)} width={520}>
          <LateTimeForm embedded onCancel={() => setLateOpen(false)} activity={{ ...latePick, description: '' }} onSent={() => { setLateOpen(false); setSent(true) }}>
            <ActivityPicker clients={clients} projects={projects} tasks={tasks} value={latePick} onChange={setLatePick} />
          </LateTimeForm>
        </Modal>
      )}
      {sent && <p role="status" className="alert alert-success">Solicitud enviada a revisión. Las horas se sumarán al aprobarla.</p>}

      <section aria-label="Cronómetro" className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-4 rounded-[10px] bg-ink px-5 py-4 text-white">
        <div className="flex items-center gap-4">
          <span className="grid leading-tight">
            <span className="inline-flex items-center gap-2 text-[0.62rem] font-semibold tracking-[0.1em] text-nav-label uppercase">
              {timer.active && <span aria-hidden="true" className={`size-2 rounded-full ${timer.running ? 'bg-[#6FCF97] motion-safe:animate-[qt-pulse_1.4s_ease-in-out_infinite]' : 'bg-white/40'}`} />}
              {timer.active ? (timer.running ? 'En curso' : 'En pausa') : 'Cronómetro'}
            </span>
            <span className={`font-mono text-[2rem] font-medium tabular-nums ${timer.active ? '' : 'text-white/35'}`}>{timer.active ? formatClock(timer.elapsed) : '00:00:00'}</span>
          </span>
          {timer.active && (
            <span className="flex gap-2">
              {timer.running
                ? <button className="inline-grid size-10 cursor-pointer place-items-center rounded-md border-0 bg-white/10 text-white hover:bg-white/20" onClick={timer.pause} aria-label="Pausar"><Pause size={16} aria-hidden="true" /></button>
                : <button className="inline-grid size-10 cursor-pointer place-items-center rounded-md border-0 bg-white text-ink hover:bg-white/90" onClick={timer.resume} aria-label="Reanudar"><Play size={16} aria-hidden="true" /></button>}
              <button className="inline-grid size-10 cursor-pointer place-items-center rounded-md border-0 bg-brass text-ink hover:bg-brass-hover" onClick={() => (isUnassigned(timer.active) ? setStopOpen(true) : timer.stop())} aria-label="Detener"><Square size={14} aria-hidden="true" /></button>
            </span>
          )}
        </div>
        {timer.active ? (
          <span className="min-w-0 flex-1 truncate text-sm text-nav-text">{activeTask?.title ?? (timer.active.description || 'Sin descripción')}</span>
        ) : (
          <div className="grid min-w-0 flex-[1_1_480px] grid-cols-[repeat(auto-fit,minmax(min(100%,140px),1fr))] gap-2 [&_.field]:border-white/20 [&_.field]:bg-white/8 [&_.field]:text-white [&_option]:text-ink">
            <ActivityPicker clients={clients} projects={projects} tasks={tasks} value={pick} onChange={setPick} />
            <input aria-label="Descripción" className="field placeholder:text-white/50" placeholder="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} />
            <button type="button" className="btn bg-brass text-ink hover:bg-brass-hover" onClick={handleStart}><Play size={15} aria-hidden="true" /> Iniciar</button>
          </div>
        )}
        <div className="grid w-full gap-1.5 sm:w-56 sm:ml-auto">
          <span className="flex items-baseline justify-between text-xs text-nav-text"><span>Mi semana</span><span className="font-mono text-white">{hm(timer.weekSeconds)} / {WEEKLY_GOAL_SECONDS / 3600} h</span></span>
          <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-sm bg-white/10"><span className="block h-full bg-brass" style={{ width: `${weekPct}%` }} /></span>
          <span className="text-[0.7rem] text-nav-label">Restan <span className="font-mono">{hm(remaining)}</span></span>
        </div>
        {error && <p role="alert" className="m-0 w-full rounded-md bg-danger-soft px-3 py-2 text-[0.85rem] text-danger-ink">{error}</p>}
      </section>

      {stopOpen && <StopTimerModal timer={timer} onClose={() => setStopOpen(false)} />}

      {showManual && (
        <Drawer
          title="Solicitar registro de tiempo"
          description="Registra un intervalo ya trabajado. Se sumará a tus horas cuando se apruebe."
          onClose={() => setShowManual(false)}
          busy={submitting}
          onSubmit={handleManual}
          footer={<>
            <button type="button" className="btn btn-ghost" disabled={submitting} onClick={() => setShowManual(false)}>Cancelar</button>
            <button className="btn" disabled={submitting} type="submit">{submitting ? 'Enviando…' : 'Solicitar registro'}</button>
          </>}
        >
          <div className="grid gap-2.5 [&_select]:w-full">
            <ActivityPicker clients={clients} projects={projects} tasks={tasks} value={manualPick} onChange={setManualPick} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Fecha" required><input className="field w-full font-mono" type="date" value={manual.date} onChange={(e) => setManual({ ...manual, date: e.target.value })} required /></Field>
            <Field label="Inicio" required><input className="field w-full font-mono" type="time" value={manual.from} onChange={(e) => setManual({ ...manual, from: e.target.value })} required /></Field>
            <Field label="Término" required><input className="field w-full font-mono" type="time" value={manual.to} onChange={(e) => setManual({ ...manual, to: e.target.value })} required /></Field>
          </div>
          <Field label="Descripción"><input className="field w-full" maxLength={1000} placeholder="Opcional" value={manualDescription} onChange={(e) => setManualDescription(e.target.value)} /></Field>
          {manualError && <p role="alert" className="alert alert-error m-0">{manualError}</p>}
        </Drawer>
      )}

      <section aria-labelledby="semana-titulo" className="mb-6">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 id="semana-titulo" className="m-0 text-[1.2rem]">{weekLabel(monday)}</h2>
          <span className="flex gap-1">
            <button type="button" className="btn btn-ghost size-9 p-0" aria-label="Semana anterior" onClick={() => goToWeek(monday - 7 * DAY)}><ChevronLeft size={16} aria-hidden="true" /></button>
            <button type="button" className="btn btn-ghost btn-sm min-h-9" onClick={() => goToWeek(startOfWeek())}>Esta semana</button>
            <button type="button" className="btn btn-ghost size-9 p-0" aria-label="Semana siguiente" onClick={() => goToWeek(monday + 7 * DAY)}><ChevronRight size={16} aria-hidden="true" /></button>
          </span>
          {team && (
            <label className="flex items-center gap-2 text-sm text-muted">
              Colaborador
              <select className="field max-w-56" value={employee} onChange={(e) => setEmployee(e.target.value)}>
                <option value="">Todo el equipo</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </label>
          )}
          <details className="relative ml-auto">
            <summary className="btn btn-ghost btn-sm min-h-9 list-none [&::-webkit-details-marker]:hidden">Rango personalizado</summary>
            <div className="absolute right-0 z-20 mt-2 flex gap-3 rounded-[10px] border border-solid border-border bg-surface p-4 shadow-[0_12px_32px_rgba(20,28,46,0.14)]">
              <Field label="Desde"><input className="field font-mono" type="date" value={from} onChange={e => { setWeek(''); setFrom(e.target.value) }} /></Field>
              <Field label="Hasta"><input className="field font-mono" type="date" value={to} onChange={e => { setWeek(''); setTo(e.target.value) }} /></Field>
            </div>
          </details>
        </div>
        {invalidPeriod ? <p role="alert" className="alert alert-warning">Selecciona ambas fechas. La fecha final debe ser igual o posterior a la inicial.</p> : (
          <div className="overflow-x-auto">
            <ol className="m-0 grid min-w-[840px] list-none grid-cols-7 gap-2 p-0">
              {days.map(d => {
                const date = new Date(d.start)
                const isToday = d.key === todayKey
                const weekend = date.getDay() === 0 || date.getDay() === 6
                return (
                  <li key={d.key} className={`grid min-h-[220px] content-start gap-2 rounded-[10px] border border-solid p-2.5 ${isToday ? 'border-action bg-surface shadow-[inset_0_3px_0_var(--action)]' : weekend ? 'border-border bg-canvas' : 'border-border bg-surface'}`}>
                    <header className="grid gap-1 px-0.5">
                      <span className="flex items-baseline justify-between">
                        <span className="text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">{date.toLocaleDateString('es-MX', { weekday: 'short' })}</span>
                        <span className={`font-mono text-sm font-semibold ${isToday ? 'text-action' : 'text-ink'}`}>{date.getDate()}</span>
                      </span>
                      <span className="font-mono text-[0.95rem] font-medium">{d.seconds ? formatClock(d.seconds).slice(0, 5) : '—'}</span>
                      <span aria-hidden="true" className="block h-1 overflow-hidden rounded-sm bg-subtle"><span className="block h-full bg-action" style={{ width: `${(d.seconds / dayMax) * 100}%` }} /></span>
                    </header>
                    <ul className="m-0 grid list-none gap-1.5 p-0">
                      {d.items.slice(0, 5).map(e => (
                        <li key={e.id} className="grid gap-0.5 rounded-md bg-info-soft px-2 py-1.5 text-[0.72rem] leading-snug text-info-ink" title={`${clientName(e.clientId)} · ${taskTitle(e.taskId)}`}>
                          <span className="font-mono">{hourLabel(e.startTime)} · {formatClock(e.duration).slice(0, 5)}</span>
                          <span className="truncate font-semibold">{e.taskId ? taskTitle(e.taskId) : (e.description || clientName(e.clientId))}</span>
                          {team && !employee && <span className="truncate text-[0.68rem] opacity-80">{userName(e.userId)}</span>}
                        </li>
                      ))}
                      {d.items.length > 5 && <li className="px-1 text-[0.7rem] text-muted">y {d.items.length - 5} más</li>}
                    </ul>
                  </li>
                )
              })}
            </ol>
          </div>
        )}
      </section>

      {profile && <LateTimeInbox key={profile.id} profile={profile} users={users} tasks={tasks} />}

      {team && !invalidPeriod && (
        <SectionCard title="Horas por colaborador" description="Abre un colaborador para ver su desglose por cliente, proyecto y tarea." className="mb-5">
          <ul className="m-0 list-none p-0">
            {collaborators.map(id => {
              const total = groups.get(id)
              const seconds = total?.seconds ?? 0
              const row = (
                <span className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)_auto] items-center gap-3">
                  <span className="inline-flex min-w-0 items-center gap-2"><Avatar name={userName(id)} size={26} muted={!seconds} /><span className="truncate text-sm font-semibold">{userName(id)}</span></span>
                  <span aria-hidden="true" className="h-2 overflow-hidden rounded-sm bg-subtle"><span className="block h-full bg-action" style={{ width: `${(seconds / maxCollaborator) * 100}%` }} /></span>
                  <span className={`font-mono text-[0.82rem] ${seconds ? 'text-ink' : 'text-muted'}`}>{formatClock(seconds)}</span>
                </span>
              )
              return (
                <li key={id} className="border-0 border-t border-solid border-subtle first:border-t-0">
                  {!total ? <div className="py-2.5 pl-6">{row}</div> : (
                    <details className="group">
                      <summary className="flex cursor-pointer list-none items-center gap-2 py-2.5 [&::-webkit-details-marker]:hidden">
                        <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-muted transition-transform group-open:rotate-90" />
                        <span className="min-w-0 flex-1">{row}</span>
                      </summary>
                      <ul className="mt-1 mb-3 ml-6 list-none rounded-lg bg-canvas p-3 text-sm">
                        {Array.from(total.children, ([client, c]) => <li key={client} className="py-1">
                          <span className="flex justify-between gap-3 font-semibold"><span>{clientName(client)}</span><span className="font-mono">{formatClock(c.seconds)}</span></span>
                          <ul className="ml-4 list-none p-0">{Array.from(c.children, ([project, pr]) => <li key={project} className="py-0.5">
                            <span className="flex justify-between gap-3 text-muted"><span>{projectName(project)}</span><span className="font-mono">{formatClock(pr.seconds)}</span></span>
                            <ul className="ml-4 list-none p-0">{Array.from(pr.children, ([task, tk]) => <li key={task} className="flex justify-between gap-3 py-0.5 text-[0.82rem] text-muted"><span>{taskTitle(task)}</span><span className="font-mono">{formatClock(tk.seconds)}</span></li>)}</ul>
                          </li>)}</ul>
                        </li>)}
                      </ul>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        </SectionCard>
      )}

      <section aria-labelledby="historial-titulo">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="historial-titulo" className="m-0 text-[1.2rem]">{team ? 'Historial del equipo' : 'Mi historial'}</h2>
          <span className="text-sm text-muted"><span className="font-mono">{from}</span> a <span className="font-mono">{to}</span> · Total <span className="font-mono font-semibold text-ink">{formatClock(periodSeconds)}</span></span>
        </div>
        {byDay.length === 0 ? (
          <EmptyState compact title="Sin registros finalizados en el periodo">Cambia de semana o de rango para consultar otro periodo.</EmptyState>
        ) : (
          <div className="grid gap-4">
            {byDay.map(({ key, items }) => (
              <section key={key} aria-label={key} className="overflow-hidden rounded-[10px] border border-solid border-border bg-surface">
                <header className="flex items-baseline justify-between gap-3 border-0 border-b border-solid border-border bg-subtle px-4 py-2">
                  <span className="text-sm font-semibold first-letter:uppercase">{new Date(key + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
                  <span className="font-mono text-sm font-semibold">{formatClock(items.reduce((sum, e) => sum + e.duration, 0))}</span>
                </header>
                <ul className="m-0 list-none p-0">
                  {items.map(e => (
                    <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-0 border-b border-solid border-subtle px-4 py-2.5 text-sm last:border-b-0">
                      <span className="w-14 font-mono text-xs text-muted">{hourLabel(e.startTime)}</span>
                      <span className="grid min-w-0 flex-[1_1_240px] gap-0.5">
                        <span className="truncate font-semibold">{e.taskId ? taskTitle(e.taskId) : (e.description || 'Sin descripción')}</span>
                        <span className="truncate text-xs text-muted">{clientName(e.clientId)} · {projectName(e.projectId)}{team && ` · ${userName(e.userId)}`}</span>
                      </span>
                      <span className="text-xs text-muted">{originLabel[e.type] || 'Sin clasificar'}</span>
                      <span className="pill neutral">{LEVEL_LABEL[entryLevel(e, users)]}</span>
                      <span className="w-20 text-right font-mono font-semibold">{formatClock(e.duration)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-muted">Cada registro toma el nivel del empleado (Junior, Senior o Administrador) para el cálculo del cobro estimado.</p>
      </section>
    </div>
  )
}
