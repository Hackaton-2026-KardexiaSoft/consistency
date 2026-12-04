import { PageHeader } from '../../components/PageHeader'

import React, { useEffect, useMemo, useState } from 'react'
import { Calendar, dateFnsLocalizer, Views } from 'react-big-calendar'
import type { EventProps, View } from 'react-big-calendar'
import { addMonths, format, parse, startOfMonth, startOfWeek, getDay } from 'date-fns'
import { es } from 'date-fns/locale'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  collection,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore'
import { Link, useNavigate } from 'react-router-dom'
import { db } from '../../firebase/config'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import type { Task, Obligation, Project } from '../../models'
import 'react-big-calendar/lib/css/react-big-calendar.css'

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

const eventColors = { green: '#166534', yellow: '#854d0e', red: '#991b1b', blue: '#1e40af' }
const eventLabels = { green: 'En plazo o completado', yellow: 'Próximo', red: 'Urgente o vencido', blue: 'Proyecto activo' }

interface FiscalEvent {
  id: string
  title: string
  start: Date
  end: Date
  allDay: boolean
  type: EventType
  sourceId: string
  status: string
  tone: keyof typeof eventColors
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
  const [filter, setFilter] = useState('all')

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

  const events = useMemo<FiscalEvent[]>(() => {
    const result: FiscalEvent[] = []

    tasks.forEach((task) => {
      const due = parseLocalDate(task.dueDate)
      if (!due) return

      result.push({
        id: `task-${task.id}`,
        title: `Tarea: ${task.title}`,
        start: due,
        end: nextDay(due),
        allDay: true,
        type: 'task',
        sourceId: task.id,
        status: task.status,
        tone: semaphoreForDate(
          task.dueDate,
          task.status === 'COMPLETED',
          settings
        ),
      })
    })

    obligations.forEach((obligation) => {
      const due = parseLocalDate(obligation.dueDate)
      if (!due) return

      result.push({
        id: `obligation-${obligation.id}`,
        title: `Obligación: ${obligation.name}`,
        start: due,
        end: nextDay(due),
        allDay: true,
        type: 'obligation',
        sourceId: obligation.id,
        status: obligation.status,
        tone: semaphoreForDate(
          obligation.dueDate,
          obligation.status === 'DONE',
          settings
        ),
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
        start: rangeStart,
        end: nextDay(rangeEnd),
        allDay: true,
        type: 'project',
        sourceId: project.id,
        status: project.status,
        tone: project.status === 'COMPLETED' ? 'green' : 'blue',
      })
    })

    return result
  }, [tasks, obligations, projects, settings])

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

  const eventStyle = (
    event: FiscalEvent
  ): React.HTMLAttributes<HTMLDivElement> => ({
    style: {
      backgroundColor: eventColors[event.tone],
      borderColor: eventColors[event.tone],
      color: '#fff',
      borderRadius: '4px',
      fontSize: '12px',
      padding: '2px 4px',
    },
  })

  return (
    <div className="min-w-0">
      <PageHeader title="Calendario fiscal" description="Consulta las fechas de tareas, obligaciones y proyectos." />

      {settingsError && <p role="alert">{settingsError}</p>}

      {canConfigure && (
        <details className="mb-4 rounded-xl border border-solid border-border bg-surface px-4">
          <summary className="cursor-pointer py-3 text-sm font-semibold">Configurar semáforo</summary>
          <form
          className="toolbar items-end"
          onSubmit={handleSaveSettings}
        >
          <label className="form-field">
            Rojo: hasta cuántos días antes
            <input
              type="number"
              min={0}
              max={364}
              required
              value={currentDraft.redDays}
              onChange={(e) => setDraft({
                ...currentDraft,
                redDays: Number(e.target.value),
              })}
            />
          </label>
          <label className="form-field">
            Amarillo: hasta cuántos días antes
            <input
              type="number"
              min={1}
              max={365}
              required
              value={currentDraft.yellowDays}
              onChange={(e) => setDraft({
                ...currentDraft,
                yellowDays: Number(e.target.value),
              })}
            />
          </label>
          <button type="submit" className="btn" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar configuración'}
          </button>
          {saveMessage && <p role="status">{saveMessage}</p>}
          </form>
        </details>
      )}

      <div
        className="toolbar text-sm"
      >
        <label htmlFor="calendar-filter">
          Mostrar:
        </label>

        <select
          id="calendar-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">Todos los eventos</option>
          <option value="task">Tareas</option>
          <option value="obligation">Obligaciones</option>
          {!isOperator && (
            <option value="project">Proyectos</option>
          )}
        </select>
      </div>

      <p className="mb-4 text-sm">
        <strong>Semáforo:</strong>{' '}
        <span className="text-success-ink">● En plazo o completado</span>
        {' · '}
        <span className="text-amber-800">● Próximo</span>
        {' · '}
        <span className="text-red-800">● Urgente o vencido</span>
        {' · '}
        <span className="text-focus">● Proyecto activo</span>
      </p>

      {loading && <p role="status">Cargando eventos…</p>}
      {error && <p role="alert">{error}</p>}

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
              <Link to={eventPath(event)} className="flex items-center gap-3 px-3 py-3 text-foreground no-underline hover:bg-accent-soft">
                <span className="min-w-12 shrink-0 rounded-md bg-brand-soft px-2 py-1 text-center text-xs font-semibold text-brand tabular-nums">
                  {event.start < monthStart ? 'En curso' : <time dateTime={format(event.start, 'yyyy-MM-dd')}>{format(event.start, 'd MMM', { locale: es })}</time>}
                </span>
                <span className="min-w-0 grow break-words text-sm font-semibold">{event.title}<small className="block font-normal" style={{ color: eventColors[event.tone] }}>{eventLabels[event.tone]}</small></span>
                <ChevronRight size={16} className="shrink-0 text-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="hidden min-h-[650px] overflow-x-auto rounded-xl border border-solid border-border bg-surface p-4 md:block">
        <div className="h-155 min-w-[560px]">
          <Calendar<FiscalEvent>
            localizer={localizer}
            events={visibleEvents}
            startAccessor="start"
            endAccessor="end"
            date={date}
            onNavigate={setDate}
            view={view}
            onView={setView}
            views={[Views.MONTH, Views.WEEK, Views.DAY]}
            messages={messages}
            culture="es"
            popup
            selectable={false}
            eventPropGetter={eventStyle}
            onSelectEvent={event => navigate(eventPath(event))}
            tooltipAccessor={(event) =>
              `${event.title} — ${event.status}`
            }
          />
        </div>
      </div>

    </div>
  )
}
