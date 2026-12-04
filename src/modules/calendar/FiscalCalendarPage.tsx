import { PageHeader } from '../../components/PageHeader'
import { Field, SegmentedControl } from '../../components/ui'

import React, { useEffect, useMemo, useState } from 'react'
import { Calendar, dateFnsLocalizer, Views } from 'react-big-calendar'
import type { EventProps, ToolbarProps, View } from 'react-big-calendar'
import { addDays, addMonths, endOfMonth, format, isSameDay, isWeekend, parse, startOfMonth, startOfWeek, getDay } from 'date-fns'
import { es } from 'date-fns/locale'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  collection,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { TaskViewLinks } from '../tasks/TaskViewLinks'
import { db } from '../../firebase/config'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import type { Task, Obligation, Project } from '../../models'
import 'react-big-calendar/lib/css/react-big-calendar.css'

import { obligationTone, localDateKey, type ObligationTone } from '../obligations/obligationTone'
import {
  useSemaphoreSettings,
  saveSemaphoreSettings,
  semaphoreForDate,
  type SemaphoreSettings,
} from './semaphoreSettings'


const locales = { es }

const localizer = dateFnsLocalizer({
  format,
  parse,
  startOfWeek: (date: Date) =>
    startOfWeek(date, { weekStartsOn: 1 }),
  getDay,
  locales,
})

type EventType = 'task' | 'obligation' | 'project'
type EventTone = ObligationTone | 'project'

const TONE_CHIP: Record<EventTone, string> = {
  done: 'bg-success-soft text-success-ink',
  progress: 'bg-info-soft text-info-ink',
  soon: 'bg-warning-soft text-warning-ink',
  late: 'bg-danger-soft text-danger-ink font-semibold',
  project: 'bg-segment text-ink',
}
const TONE_DOT: Record<EventTone, string> = {
  done: 'bg-success', progress: 'bg-action', soon: 'bg-warning', late: 'bg-danger', project: 'bg-muted',
}
const TONE_LABEL: Record<EventTone, string> = {
  done: 'Cumplido', progress: 'En plazo', soon: 'Por vencer', late: 'Vencido', project: 'Proyecto',
}
const TYPE_LABEL: Record<EventType, string> = { task: 'Tarea', obligation: 'Obligación', project: 'Proyecto' }

interface FiscalEvent {
  id: string
  title: string
  name: string
  start: Date
  end: Date
  allDay: boolean
  type: EventType
  sourceId: string
  status: string
  tone: EventTone
}

function CalendarToolbar({ label, onNavigate, onView, view }: ToolbarProps<FiscalEvent, object>) {
  const views: [View, string][] = [[Views.MONTH, 'Mes'], [Views.WEEK, 'Semana'], [Views.DAY, 'Día']]
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-1">
      <h2 className="m-0 font-display text-[1.6rem] capitalize" aria-live="polite">{label}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost size-10 p-0" aria-label="Anterior" onClick={() => onNavigate('PREV')}><ChevronLeft size={17} aria-hidden="true" /></button>
        <button type="button" className="btn btn-ghost" onClick={() => onNavigate('TODAY')}>Hoy</button>
        <button type="button" className="btn btn-ghost size-10 p-0" aria-label="Siguiente" onClick={() => onNavigate('NEXT')}><ChevronRight size={17} aria-hidden="true" /></button>
        <span className="ml-1"><SegmentedControl label="Vista" value={view} onChange={onView} options={views.map(([value, text]) => ({ value, label: text }))} /></span>
      </div>
    </div>
  )
}

function CalendarEvent({ event }: EventProps<FiscalEvent>) {
  return <span title={`${TYPE_LABEL[event.type]}: ${event.name} · ${TONE_LABEL[event.tone]}`}>{event.name}</span>
}

const messages = {
  allDay: 'Todo el día',
  previous: 'Anterior',
  next: 'Siguiente',
  today: 'Hoy',
  month: 'Mes',
  week: 'Semana',
  day: 'Día',
  agenda: 'Agenda',
  date: 'Fecha',
  time: 'Hora',
  event: 'Evento',
  noEventsInRange: 'No hay eventos en este periodo',
  showMore: (total: number) => `+${total} más`,
}

function parseLocalDate(value?: string): Date | null {
  if (!value) return null

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day)

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null
  }

  return date
}

function nextDay(date: Date): Date {
  const result = new Date(date)
  result.setDate(result.getDate() + 1)
  return result
}

export default function FiscalCalendarPage() {
  const { profile } = useAuth()
  const { settings, error: settingsError } = useSemaphoreSettings()
  const [draft, setDraft] = useState<SemaphoreSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const canConfigure = profile?.role === 'ADMIN' ||
    profile?.role === 'SUPERUSER'

  const currentDraft = draft ?? settings

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault()
    if (!canConfigure) return
    setSaving(true)
    setSaveMessage('')
    try {
      await saveSemaphoreSettings(currentDraft)
      setDraft(null)
      setSaveMessage('Configuración guardada correctamente.')
    } catch (err) {
      setSaveMessage(
        err instanceof Error ? err.message : 'No se pudo guardar.'
      )
    } finally {
      setSaving(false)
    }
  }
  const navigate = useNavigate()

  const [tasks, setTasks] = useState<Task[]>([])
  const [obligations, setObligations] = useState<Obligation[]>([])
  const [projects, setProjects] = useState<Project[]>([])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [view, setView] = useState<View>(Views.MONTH)
  const [date, setDate] = useState(new Date())
  const [params] = useSearchParams()
  const fromTasks = params.get('mostrar') === 'task'
  const [filter, setFilter] = useState(() => ['task', 'obligation', 'project'].includes(params.get('mostrar') ?? '') ? params.get('mostrar')! : 'all')
  const [selected, setSelected] = useState(new Date())

  const isOperator = profile?.role === 'OPERATOR'
  const base = profile ? homeRouteForRole(profile.role) : ''

  useEffect(() => {
    if (!profile) return

    let received = 0
    const expected = isOperator ? 2 : 3

    setLoading(true)
    setError('')
    setTasks([])
    setObligations([])
    setProjects([])

    const markReceived = () => {
      received += 1
      if (received >= expected) setLoading(false)
    }

    const handleError = (err: Error) => {
      console.error('Error al consultar calendario:', err)
      setError('No se pudieron cargar algunos eventos. Revisa los permisos de Firestore.')
      setLoading(false)
    }

    const taskQuery = isOperator
      ? query(
          collection(db, 'tasks'),
          where('assignedUserId', '==', profile.id)
        )
      : collection(db, 'tasks')

    const obligationQuery = isOperator
      ? query(
          collection(db, 'obligations'),
          where('assignedUserId', '==', profile.id)
        )
      : collection(db, 'obligations')

    const unsubTasks = onSnapshot(
      taskQuery,
      (snapshot) => {
        setTasks(snapshot.docs.map((d) => ({
          ...d.data(),
          id: d.id,
        } as Task)))
        markReceived()
      },
      handleError
    )

    const unsubObligations = onSnapshot(
      obligationQuery,
      (snapshot) => {
        setObligations(snapshot.docs.map((d) => ({
          ...d.data(),
          id: d.id,
        } as Obligation)))
        markReceived()
      },
      handleError
    )

    const unsubProjects = isOperator
      ? () => {}
      : onSnapshot(
          collection(db, 'projects'),
          (snapshot) => {
            setProjects(snapshot.docs.map((d) => ({
              ...d.data(),
              id: d.id,
            } as Project)))
            markReceived()
          },
          handleError
        )

    return () => {
      unsubTasks()
      unsubObligations()
      unsubProjects()
    }
  }, [profile?.id, isOperator])

  const todayKey = localDateKey()

  const events = useMemo<FiscalEvent[]>(() => {
    const result: FiscalEvent[] = []

    tasks.forEach((task) => {
      const due = parseLocalDate(task.dueDate)
      if (!due) return

      result.push({
        id: `task-${task.id}`,
        title: `Tarea: ${task.title}`,
        name: task.title,
        start: due,
        end: nextDay(due),
        allDay: true,
        type: 'task',
        sourceId: task.id,
        status: task.status,
        tone: task.status === 'COMPLETED'
          ? 'done'
          : task.dueDate < todayKey
            ? 'late'
            : semaphoreForDate(task.dueDate, false, settings) === 'green' ? 'progress' : 'soon',
      })
    })

    obligations.forEach((obligation) => {
      const due = parseLocalDate(obligation.dueDate)
      if (!due) return

      result.push({
        id: `obligation-${obligation.id}`,
        title: `Obligación: ${obligation.name}`,
        name: obligation.name,
        start: due,
        end: nextDay(due),
        allDay: true,
        type: 'obligation',
        sourceId: obligation.id,
        status: obligation.status,
        tone: obligationTone(obligation, settings, todayKey),
      })
    })

    projects.forEach((project) => {
      const start = parseLocalDate(project.startDate)
      const end = parseLocalDate(project.endDate)

      if (!start && !end) return

      const first = start || end!
      const last = end || start!

      const rangeStart =
        first.getTime() <= last.getTime() ? first : last

      const rangeEnd =
        first.getTime() <= last.getTime() ? last : first

      result.push({
        id: `project-${project.id}`,
        title: `Proyecto: ${project.name}`,
        name: project.name,
        start: rangeStart,
        end: nextDay(rangeEnd),
        allDay: true,
        type: 'project',
        sourceId: project.id,
        status: project.status,
        tone: project.status === 'COMPLETED' ? 'done' : 'project',
      })
    })

    return result
  }, [tasks, obligations, projects, settings, todayKey])

  const visibleEvents = useMemo(
    () => filter === 'all'
      ? events
      : events.filter((event) => event.type === filter),
    [events, filter]
  )
  const monthStart = startOfMonth(date)
  const nextMonth = addMonths(monthStart, 1)
  const monthEvents = visibleEvents
    .filter(event => event.start < nextMonth && event.end > monthStart)
    .sort((first, second) => {
      const carryoverOrder = Number(first.start < monthStart) - Number(second.start < monthStart)
      return carryoverOrder || first.start.getTime() - second.start.getTime()
    })

  const eventPath = (event: FiscalEvent) => {
    if (event.type === 'task') return `${base}/tasks/${event.sourceId}`
    if (event.type === 'obligation') return `${base}/obligations`
    return `${base}/projects`
  }

  const eventStyle = (event: FiscalEvent): React.HTMLAttributes<HTMLDivElement> => ({
    className: `siscount-event ${TONE_CHIP[event.tone]}`,
  })

  const dayStyle = (day: Date): React.HTMLAttributes<HTMLDivElement> => ({
    className: isSameDay(day, selected) ? 'siscount-day-selected' : isWeekend(day) ? 'siscount-day-weekend' : '',
  })

  // Panel lateral: detalle del día seleccionado y carga semanal del mes.
  const dayEvents = visibleEvents
    .filter(event => event.type !== 'project' && isSameDay(event.start, selected))
    .sort((a, b) => Number(b.tone === 'late') - Number(a.tone === 'late') || a.name.localeCompare(b.name))
  const weekLoad: { label: string; count: number }[] = []
  for (let cursor = startOfWeek(monthStart, { weekStartsOn: 1 }); cursor <= endOfMonth(monthStart); cursor = addDays(cursor, 7)) {
    const weekEnd = addDays(cursor, 7)
    weekLoad.push({
      label: `${format(cursor, 'dd')}–${format(addDays(cursor, 6), 'dd')}`,
      count: visibleEvents.filter(e => e.type !== 'project' && e.start >= cursor && e.start < weekEnd).length,
    })
  }
  const maxLoad = Math.max(1, ...weekLoad.map(w => w.count))

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow={fromTasks ? 'Trabajo' : 'Calendario fiscal · SAT, IMSS y estatales'}
        title={fromTasks ? 'Tareas' : 'Calendario fiscal'}
        description={fromTasks ? 'Fechas límite de tus tareas en el calendario.' : 'Fechas límite de obligaciones, tareas y proyectos del despacho.'}
        actions={
          <label className="flex items-center gap-2 text-sm text-muted">
            Mostrar
            <select id="calendar-filter" className="field" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">Todos los eventos</option>
              <option value="obligation">Obligaciones</option>
              <option value="task">Tareas</option>
              {!isOperator && <option value="project">Proyectos</option>}
            </select>
          </label>
        }
      />

      {fromTasks && profile && <TaskViewLinks base={base} />}

      {settingsError && <p role="alert" className="alert alert-error">{settingsError}</p>}

      {canConfigure && (
        <details className="group mb-4 rounded-[10px] border border-solid border-border bg-surface">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            <ChevronRight size={15} aria-hidden="true" className="text-muted transition-transform group-open:rotate-90" />
            Configurar semáforo
            <span className="ml-auto font-normal text-muted">Rojo ≤ <span className="font-mono">{settings.redDays}</span> días · Amarillo ≤ <span className="font-mono">{settings.yellowDays}</span> días</span>
          </summary>
          <form className="flex flex-wrap items-end gap-3 border-0 border-t border-solid border-border px-4 py-4" onSubmit={handleSaveSettings}>
            <Field label="Rojo: días antes o menos">
              <input className="field w-40 font-mono" type="number" min={0} max={364} required value={currentDraft.redDays} onChange={(e) => setDraft({ ...currentDraft, redDays: Number(e.target.value) })} />
            </Field>
            <Field label="Amarillo: días antes o menos">
              <input className="field w-40 font-mono" type="number" min={1} max={365} required value={currentDraft.yellowDays} onChange={(e) => setDraft({ ...currentDraft, yellowDays: Number(e.target.value) })} />
            </Field>
            <button type="submit" className="btn" disabled={saving}>{saving ? 'Guardando…' : 'Guardar configuración'}</button>
            {saveMessage && <p role="status" className="m-0 text-sm text-muted">{saveMessage}</p>}
          </form>
        </details>
      )}

      {loading && <p role="status" className="text-sm text-muted">Cargando eventos…</p>}
      {error && <p role="alert" className="alert alert-error">{error}</p>}

      <section className="rounded-xl border border-solid border-border bg-surface md:hidden" aria-label="Agenda del mes">
        <div className="flex flex-wrap items-center justify-between gap-2 p-3">
          <h2 className="m-0 text-base capitalize" aria-live="polite">{format(date, 'LLLL yyyy', { locale: es })}</h2>
          <div className="flex items-center gap-1">
            <button type="button" className="btn btn-ghost grid w-10 place-items-center p-0" aria-label="Mes anterior" onClick={() => setDate(addMonths(monthStart, -1))}><ChevronLeft size={17} aria-hidden="true" /></button>
            <button type="button" className="btn btn-ghost px-2" onClick={() => setDate(new Date())}>Hoy</button>
            <button type="button" className="btn btn-ghost grid w-10 place-items-center p-0" aria-label="Mes siguiente" onClick={() => setDate(nextMonth)}><ChevronRight size={17} aria-hidden="true" /></button>
          </div>
        </div>
        {!loading && monthEvents.length === 0 && <p className="m-0 px-3 pb-4 text-sm text-muted">No hay eventos en este mes.</p>}
        <ul className="m-0 list-none p-0">
          {monthEvents.map(event => (
            <li key={event.id} className="border-0 border-t border-solid border-border">
              <Link to={eventPath(event)} className="flex items-center gap-3 px-3 py-3 text-foreground no-underline hover:bg-canvas">
                <span className="min-w-12 shrink-0 rounded-md border border-solid border-border px-2 py-1 text-center font-mono text-xs font-semibold text-ink tabular-nums">
                  {event.start < monthStart ? 'En curso' : <time dateTime={format(event.start, 'yyyy-MM-dd')}>{format(event.start, 'd MMM', { locale: es })}</time>}
                </span>
                <span className="min-w-0 grow break-words text-sm font-semibold">{event.title}<small className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[0.7rem] ${TONE_CHIP[event.tone]}`}>{TONE_LABEL[event.tone]}</small></span>
                <ChevronRight size={16} className="shrink-0 text-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="hidden items-start gap-5 md:flex md:flex-wrap">
        <div className="card min-w-0 flex-[3_1_640px] overflow-x-auto p-4">
          <div className="siscount-calendar h-[720px] min-w-[620px]">
            <Calendar<FiscalEvent>
              localizer={localizer}
              events={visibleEvents}
              startAccessor="start"
              endAccessor="end"
              date={date}
              onNavigate={(next) => { setDate(next); setSelected(next) }}
              view={view}
              onView={setView}
              views={[Views.MONTH, Views.WEEK, Views.DAY]}
              messages={messages}
              culture="es"
              popup
              selectable
              onSelectSlot={(slot) => setSelected(slot.start)}
              onDrillDown={(day) => setSelected(day)}
              drilldownView={null}
              components={{ toolbar: CalendarToolbar, event: CalendarEvent }}
              eventPropGetter={eventStyle}
              dayPropGetter={dayStyle}
              onSelectEvent={event => navigate(eventPath(event))}
              tooltipAccessor={(event) => `${TYPE_LABEL[event.type]}: ${event.name} · ${TONE_LABEL[event.tone]}`}
            />
          </div>
        </div>

        <aside aria-label="Detalle del calendario" className="grid min-w-0 flex-[1_1_280px] gap-4">
          <section className="card grid gap-3.5">
            <div className="flex items-center gap-3.5">
              <span className="grid h-16 w-[58px] shrink-0 place-items-center content-center rounded-lg bg-ink font-mono text-white">
                <span className="text-2xl leading-none font-semibold">{format(selected, 'd')}</span>
                <span className="text-[0.62rem] tracking-[0.1em] text-brass uppercase">{format(selected, 'EEE', { locale: es })}</span>
              </span>
              <div className="grid gap-0.5">
                <strong className="font-display text-lg capitalize">{format(selected, "EEEE d 'de' MMMM", { locale: es })}</strong>
                <span className="text-sm text-muted">{dayEvents.length} {dayEvents.length === 1 ? 'vencimiento' : 'vencimientos'}</span>
              </div>
            </div>
            {dayEvents.length ? (
              <ul className="m-0 list-none p-0">
                {dayEvents.slice(0, 8).map(event => (
                  <li key={event.id} className="border-0 border-t border-solid border-subtle">
                    <Link to={eventPath(event)} className="flex items-center gap-2.5 py-2.5 text-sm text-foreground no-underline hover:underline">
                      <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${TONE_DOT[event.tone]}`} />
                      <span className="min-w-0 flex-1 truncate">{event.name}</span>
                      <span className="text-xs text-muted">{TYPE_LABEL[event.type]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="m-0 text-sm text-muted">Sin vencimientos este día. Elige otro día en el calendario.</p>}
            {dayEvents.length > 8 && <p className="m-0 text-xs text-muted">y {dayEvents.length - 8} más</p>}
            <Link to={`${base}/obligations?vista=lista`} className="btn no-underline">Ver obligaciones</Link>
          </section>

          <section className="card grid gap-3">
            <p className="m-0 text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Carga del mes por semana</p>
            <ul className="m-0 grid list-none gap-2.5 p-0">
              {weekLoad.map(w => (
                <li key={w.label} className="flex items-center gap-2.5 text-[0.82rem]">
                  <span className="w-16 font-mono text-muted">{w.label}</span>
                  <span aria-hidden="true" className="h-2.5 flex-1 overflow-hidden rounded-sm bg-subtle">
                    <span className={`block h-full ${w.count === maxLoad && w.count > 2 ? 'bg-brass' : 'bg-info-mid'}`} style={{ width: `${(w.count / maxLoad) * 100}%` }} />
                  </span>
                  <span className="w-6 text-right font-mono font-semibold">{w.count}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Leyenda" className="card flex flex-wrap gap-x-4 gap-y-2 py-4 text-[0.82rem]">
            {(['progress', 'soon', 'late', 'done', 'project'] as EventTone[]).filter(t => t !== 'project' || !isOperator).map(t => (
              <span key={t} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`size-3 rounded-[3px] ${TONE_CHIP[t]} border border-solid border-current`} />{TONE_LABEL[t]}</span>
            ))}
          </section>
        </aside>
      </div>

    </div>
  )
}
