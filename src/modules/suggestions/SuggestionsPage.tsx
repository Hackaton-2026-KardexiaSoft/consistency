import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { where } from 'firebase/firestore'
import { timeSuggestionsService } from './timeSuggestionsService'
import { approveSuggestion, rejectSuggestion } from './suggestionActions'
import { applyEdit, validateAssignment, validateEdit } from './editSuggestion'
import { activitiesService } from '../activities/activitiesService'
import { trackedAppsService } from '../activities/trackedAppsService'
import { appNameOf } from '../activities/appName'
import { fmtDur, fmtTime, todayStr } from '../activities/format'
import ActivityPicker, { PickerValue } from '../timeTracker/ActivityPicker'
import { clientsService } from '../clients/clientsService'
import { projectsService } from '../projects/projectsService'
import { tasksService } from '../tasks/tasksService'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { useConfirm } from '../../hooks/useConfirm'
import { Activity, Client, Project, SuggestionStatus, Task, TimeSuggestion, TrackedApp } from '../../models'
import { ArrowRight, Check, ChevronRight, Pencil, Sparkles, Trash2, X } from 'lucide-react'
import { EmptyState, Field, KpiCard, KpiGrid, SegmentedControl } from '../../components/ui'

const STATUS_LABEL: Record<SuggestionStatus, string> = { PENDING: 'Pendiente', APPROVED: 'Aprobada', DISCARDED: 'Rechazada' }
const STATUS_PILL: Record<SuggestionStatus, string> = { PENDING: 'warn', APPROVED: 'ok', DISCARDED: 'off' }
const TABS: SuggestionStatus[] = ['PENDING', 'APPROVED', 'DISCARDED']
const TAB_LABEL: Record<SuggestionStatus, string> = { PENDING: 'Pendientes', APPROVED: 'Aprobadas', DISCARDED: 'Rechazadas' }

const dateStr = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

interface Notice { text: string; to?: string; label?: string }
interface Lists { activities: Map<string, Activity>; apps: TrackedApp[]; clients: Client[]; projects: Project[]; tasks: Task[] }

export default function SuggestionsPage() {
  const { profile } = useAuth()
  const [suggestions, setSuggestions] = useState<TimeSuggestion[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [apps, setApps] = useState<TrackedApp[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<SuggestionStatus>('PENDING')
  const [notice, setNotice] = useState<Notice | null>(null)

  useEffect(() => {
    const u1 = trackedAppsService.subscribe(setApps)
    const u2 = clientsService.subscribe(setClients)
    const u3 = projectsService.subscribe(setProjects)
    const u4 = tasksService.subscribe(setTasks)
    return () => { u1(); u2(); u3(); u4() }
  }, [])
  useEffect(() => {
    if (!profile) return
    const u1 = timeSuggestionsService.subscribe((items) => { setSuggestions(items); setLoading(false) }, [where('userId', '==', profile.id)])
    const u2 = activitiesService.subscribe(setActivities, [where('userId', '==', profile.id)])
    return () => { u1(); u2() }
  }, [profile])

  const lists: Lists = useMemo(() => ({ activities: new Map(activities.map((a) => [a.id, a])), apps, clients, projects, tasks }), [activities, apps, clients, projects, tasks])
  const base = profile ? homeRouteForRole(profile.role) : ''
  const byStatus = (st: SuggestionStatus) => suggestions.filter((s) => s.status === st)
  const visible = useMemo(() => byStatus(tab).sort((a, b) => b.startTime - a.startTime), [suggestions, tab]) // eslint-disable-line react-hooks/exhaustive-deps
  const sumSeconds = (st: SuggestionStatus) => byStatus(st).reduce((n, s) => n + s.duration, 0)

  return (
    <div className="mx-auto min-w-0 max-w-[1000px]">
      <PageHeader
        eyebrow="Captura automática"
        title="Sugerencias de horas"
        description="Bloques de trabajo armados con lo que capturó la extensión. Solo tú ves las tuyas."
        actions={<Link to={`${base}/activities`} className="btn btn-ghost no-underline">Historial de actividades <ArrowRight size={15} aria-hidden="true" /></Link>}
      />

      {notice && (
        <div role="status" className="alert alert-success flex flex-wrap items-center gap-2">
          {notice.text} {notice.to && <Link to={notice.to} className="font-semibold">{notice.label}</Link>}
        </div>
      )}

      <KpiGrid min={200}>
        <KpiCard size="md" label="Pendientes de revisar" value={byStatus('PENDING').length} detail={fmtDur(sumSeconds('PENDING'))} />
        <KpiCard size="md" label="Aprobadas" value={byStatus('APPROVED').length} detail={`${fmtDur(sumSeconds('APPROVED'))} registradas`} />
        <KpiCard size="md" label="Rechazadas" value={byStatus('DISCARDED').length} />
      </KpiGrid>

      <div className="mb-4">
        <SegmentedControl
          label="Estado de las sugerencias"
          value={tab}
          onChange={(t) => { setTab(t); setNotice(null) }}
          options={TABS.map((t) => ({ value: t, label: `${TAB_LABEL[t]} (${byStatus(t).length})` }))}
        />
      </div>

      {loading ? <p role="status" className="text-muted">Cargando…</p> : visible.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title={tab === 'PENDING' ? 'No tienes sugerencias pendientes' : tab === 'APPROVED' ? 'Todavía no has aprobado ninguna sugerencia' : 'No has rechazado ninguna sugerencia'}
          action={tab === 'PENDING' ? <Link to={`${base}/activities`} className="btn no-underline">Ir al historial de actividades</Link> : undefined}
        >
          {tab === 'PENDING' && 'En el historial usa «Sugerir horas del día» o selecciona actividades.'}
        </EmptyState>
      ) : (
        <ul className="m-0 grid list-none gap-4 p-0">
          {visible.map((s) => <li key={s.id}><SuggestionCard s={s} lists={lists} base={base} onNotice={setNotice} /></li>)}
        </ul>
      )}
    </div>
  )
}

function SuggestionCard({ s, lists, base, onNotice }: { s: TimeSuggestion; lists: Lists; base: string; onNotice: (n: Notice | null) => void }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'reject'>('view')
  const { confirm, dialog } = useConfirm()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const acts = s.activityIds.map((id) => lists.activities.get(id)).filter((a): a is Activity => !!a).sort((a, b) => a.startTime - b.startTime)
  const names = [...new Set(acts.map((a) => appNameOf(a.domain, lists.apps)))]
  const client = lists.clients.find((c) => c.id === s.clientId)
  const project = lists.projects.find((p) => p.id === s.projectId)
  const task = lists.tasks.find((t) => t.id === s.taskId)
  const pending = s.status === 'PENDING'

  // ---------- editar (HU-62) ----------
  const [pick, setPick] = useState<PickerValue>({ clientId: s.clientId, projectId: s.projectId, taskId: s.taskId })
  const [description, setDescription] = useState(s.description)
  const [date, setDate] = useState(dateStr(s.startTime))
  const [hours, setHours] = useState(Math.floor(s.duration / 3600))
  const [minutes, setMinutes] = useState(Math.round((s.duration % 3600) / 60))

  const openEdit = () => {
    setPick({ clientId: s.clientId, projectId: s.projectId, taskId: s.taskId }); setDescription(s.description)
    setDate(dateStr(s.startTime)); setHours(Math.floor(s.duration / 3600)); setMinutes(Math.round((s.duration % 3600) / 60))
    setError(null); setMode('edit')
  }

  const save = async () => {
    const values = { ...pick, description, date, hours, minutes }
    const problem = validateEdit(values, todayStr()) ?? validateAssignment(pick, lists.projects, lists.tasks)
    if (problem) return setError(problem)
    setBusy(true); setError(null)
    try {
      await timeSuggestionsService.update(s.id, applyEdit(s, values))   // no toca las actividades de origen
      setMode('view')
    } catch { setError('No se pudieron guardar los cambios.') } finally { setBusy(false) }
  }

  // ---------- aprobar y rechazar (HU-65) ----------
  const approve = async () => {
    if (!s.clientId && !(await confirm({ title: '¿Aprobar sin cliente?', message: 'Esta sugerencia no tiene cliente. Se registrará como trabajo interno.', confirmLabel: 'Aprobar' }))) return
    setBusy(true); setError(null)
    try {
      await approveSuggestion(s.id)
      onNotice({ text: `Aprobada: se registraron ${fmtDur(s.duration)} en «Registro de tiempos».`, to: `${base}/time-tracker`, label: 'Ver registro de tiempos' })
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo aprobar.') } finally { setBusy(false) }
  }

  const [reason, setReason] = useState('')
  const reject = async () => {
    setBusy(true); setError(null)
    try {
      await rejectSuggestion(s.id, reason)
      onNotice({ text: 'Sugerencia rechazada. Sus actividades no se volverán a sugerir solas.' })
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo rechazar.') } finally { setBusy(false) }
  }

  // Eliminar deshace la sugerencia: sus actividades vuelven a estar disponibles en el historial.
  const remove = async () => {
    if (await confirm({ title: '¿Eliminar esta sugerencia?', message: 'Sus actividades volverán a estar disponibles en el historial.', confirmLabel: 'Eliminar', danger: true })) {
      await timeSuggestionsService.remove(s.id)
    }
  }

  return (
    <article className="overflow-hidden rounded-[10px] border border-solid border-border bg-surface">
      {dialog}
      <header className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5">
        <div className="grid gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <strong className="first-letter:uppercase">{new Date(s.startTime).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}</strong>
            <span className={'pill ' + STATUS_PILL[s.status]}>{STATUS_LABEL[s.status]}</span>
          </span>
          <span className="font-mono text-[0.82rem] text-muted">{fmtTime(s.startTime)} – {fmtTime(s.endTime)} · {s.activityIds.length} actividad(es)</span>
        </div>
        <span className="font-mono text-[1.8rem] leading-none font-medium whitespace-nowrap text-ink">{fmtDur(s.duration)}</span>
      </header>
      {names.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-5 pt-3">
          {names.map((n) => <span key={n} className="rounded-full bg-subtle px-2.5 py-0.5 text-xs font-semibold text-muted">{n}</span>)}
        </div>
      )}

      <div className="px-5 py-4">
        {mode === 'edit' ? (
          <div className="grid gap-3 rounded-lg bg-canvas p-4">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] gap-2.5 [&_select]:w-full">
              <ActivityPicker clients={lists.clients} projects={lists.projects} tasks={lists.tasks} value={pick} onChange={setPick} />
            </div>
            <Field label="Descripción"><input className="field w-full" value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,140px),1fr))] gap-3">
              <Field label="Fecha"><input className="field w-full font-mono" type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
              <Field label="Horas"><input className="field w-full font-mono" type="number" min={0} max={24} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></Field>
              <Field label="Minutos"><input className="field w-full font-mono" type="number" min={0} max={59} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /></Field>
            </div>
            {error && <div role="alert" className="alert alert-error m-0">{error}</div>}
            <div className="flex flex-wrap justify-end gap-2">
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMode('view')}>Cancelar</button>
              <button className="btn btn-sm" disabled={busy} onClick={save}>Guardar cambios</button>
            </div>
          </div>
        ) : (
          <div className="grid gap-1.5 text-sm">
            <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(min(100%,160px),1fr))] gap-3">
              <div className="grid gap-0.5"><dt className="text-[0.66rem] font-semibold tracking-[0.07em] text-muted uppercase">Cliente</dt><dd className={`m-0 ${client ? 'font-semibold' : 'text-warning-ink'}`}>{client?.name ?? 'Por asignar'}</dd></div>
              <div className="grid gap-0.5"><dt className="text-[0.66rem] font-semibold tracking-[0.07em] text-muted uppercase">Proyecto</dt><dd className="m-0">{project?.name ?? '—'}</dd></div>
              <div className="grid gap-0.5"><dt className="text-[0.66rem] font-semibold tracking-[0.07em] text-muted uppercase">Tarea</dt><dd className="m-0">{task?.title ?? '—'}</dd></div>
            </dl>
            {s.description && <p className="mx-0 mt-2 mb-0">{s.description}</p>}
            {s.status === 'DISCARDED' && <p className="mx-0 mt-2 mb-0 rounded-md bg-danger-soft px-3 py-2 text-danger-ink">Motivo del rechazo: <em>{s.rejectReason}</em></p>}
            {s.status === 'APPROVED' && <p className="mx-0 mt-2 mb-0 text-muted">Ya forma parte de tu <Link to={`${base}/time-tracker`}>registro de tiempos</Link>.</p>}
          </div>
        )}

        {mode === 'reject' && (
          <div className="mt-3 grid gap-3 rounded-lg bg-danger-soft/50 p-4">
            <Field label="Motivo del rechazo"><input className="field w-full" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej. fue trabajo personal" /></Field>
            {error && <div role="alert" className="alert alert-error m-0">{error}</div>}
            <div className="flex flex-wrap justify-end gap-2">
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setMode('view'); setError(null) }}>Cancelar</button>
              <button className="btn btn-danger btn-sm" disabled={busy} onClick={reject}>Rechazar sugerencia</button>
            </div>
          </div>
        )}

        <details className="group mt-3">
          <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-action [&::-webkit-details-marker]:hidden">
            <ChevronRight size={15} aria-hidden="true" className="transition-transform group-open:rotate-90" />Ver actividades
          </summary>
          <div className="min-w-0 overflow-x-auto print:overflow-visible">
            <table className="report-table mt-2">
              <tbody>
                {acts.map((a) => (
                  <tr key={a.id}>
                    <td className="font-mono text-[0.8rem] whitespace-nowrap">{fmtTime(a.startTime)}</td>
                    <td className="font-semibold">{appNameOf(a.domain, lists.apps)}</td>
                    <td>{a.title}</td>
                    <td className="num">{fmtDur(a.duration)}</td>
                  </tr>
                ))}
                {acts.length < s.activityIds.length && <tr><td colSpan={4} className="text-muted">Hay actividades de esta sugerencia que ya no existen.</td></tr>}
              </tbody>
            </table>
          </div>
        </details>
      </div>

      {pending && mode === 'view' && (
        <footer className="flex flex-wrap items-center gap-2 border-0 border-t border-solid border-border bg-canvas px-5 py-3">
          {error && <div role="alert" className="alert alert-error m-0 w-full">{error}</div>}
          <button className="btn btn-sm" disabled={busy} onClick={approve}><Check size={14} aria-hidden="true" /> Aprobar</button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={openEdit}><Pencil size={13} aria-hidden="true" /> Editar</button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setError(null); setMode('reject') }}><X size={14} aria-hidden="true" /> Rechazar</button>
          <button className="btn btn-ghost btn-sm ml-auto text-muted" disabled={busy} onClick={remove} title="Deshace la sugerencia y libera sus actividades"><Trash2 size={13} aria-hidden="true" /> Eliminar</button>
        </footer>
      )}
    </article>
  )
}
