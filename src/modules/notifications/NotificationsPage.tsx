import { PageHeader } from '../../components/PageHeader'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { where } from 'firebase/firestore'
import {
  Bell, BellOff, CalendarClock, CheckCheck, CircleAlert, CircleCheck, ClipboardList, MessageSquare, type LucideIcon,
} from 'lucide-react'
import { notificationsService } from './notificationsService'
import { homeRouteForRole, useAuth } from '../../hooks/useAuth'
import { timeAgo } from '../../services/period'
import { AppNotification, NotificationKind } from '../../models'
import { EmptyState, SegmentedControl } from '../../components/ui'

const KIND_ICON: Partial<Record<NotificationKind, LucideIcon>> = {
  TASK_ASSIGNED: ClipboardList,
  TASK_COMMENT: MessageSquare,
  TASK_COMPLETED: CircleCheck,
  TASK_DEADLINE: CalendarClock,
  TASK_DUE_SOON: CalendarClock,
  TASK_OVERDUE: CircleAlert,
  OBLIGATION_DEADLINE: CalendarClock,
  OBLIGATION_DUE_SOON: CalendarClock,
  OBLIGATION_OVERDUE: CircleAlert,
}

const LEVEL_STYLE = {
  URGENT: 'bg-danger-soft text-danger-ink',
  WARNING: 'bg-warning-soft text-warning-ink',
  INFO: 'bg-info-soft text-info-ink',
} as const

const DAY = 86400000

function groupOf(ms: number): string {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (ms >= start.getTime()) return 'Hoy'
  if (ms >= start.getTime() - DAY) return 'Ayer'
  if (ms >= start.getTime() - 7 * DAY) return 'Esta semana'
  return 'Anteriores'
}

export default function NotificationsPage() {
  const { profile } = useAuth()
  const [items, setItems] = useState<AppNotification[]>([])
  const [filter, setFilter] = useState<'all' | 'unread'>('all')

  useEffect(() => {
    if (!profile) return
    return notificationsService.subscribe(setItems, [where('userId', '==', profile.id)])
  }, [profile])

  const sorted = useMemo(() => [...items].sort((a, b) => b.createdAt - a.createdAt), [items])
  const unread = sorted.filter((n) => !n.read)
  const visible = filter === 'unread' ? unread : sorted
  const groups = visible.reduce<{ label: string; items: AppNotification[] }[]>((acc, n) => {
    const label = groupOf(n.createdAt)
    const last = acc[acc.length - 1]
    if (last?.label === label) last.items.push(n)
    else acc.push({ label, items: [n] })
    return acc
  }, [])

  const markRead = (n: AppNotification) => !n.read && notificationsService.update(n.id, { read: true })
  const markAll = () => Promise.all(unread.map((n) => notificationsService.update(n.id, { read: true })))

  const base = profile ? homeRouteForRole(profile.role) : ''
  const linkFor = (n: AppNotification) => {
    if (!n.sourceId) return null
    if (n.kind?.startsWith('TASK')) return `${base}/tasks/${n.sourceId}`
    if (n.kind?.startsWith('OBLIGATION')) return `${base}/obligations?vista=lista&obligacion=${encodeURIComponent(n.sourceId)}`
    return null
  }

  return (
    <div className="mx-auto min-w-0 max-w-[860px]">
      <PageHeader
        eyebrow="Cuenta"
        title="Notificaciones"
        description={unread.length ? <>Tienes <span className="font-mono font-semibold text-ink">{unread.length}</span> sin leer.</> : 'Estás al día.'}
        actions={<>
          <SegmentedControl
            label="Mostrar"
            value={filter}
            onChange={setFilter}
            options={[{ value: 'all', label: 'Todas' }, { value: 'unread', label: `Sin leer (${unread.length})` }]}
          />
          {unread.length > 0 && <button className="btn btn-ghost" onClick={markAll}><CheckCheck size={16} aria-hidden="true" /> Marcar todas como leídas</button>}
        </>}
      />

      {visible.length === 0 ? (
        <EmptyState icon={filter === 'unread' ? CheckCheck : BellOff} title={filter === 'unread' ? 'No tienes notificaciones sin leer' : 'No tienes notificaciones'}>
          Aquí aparecerán las asignaciones, comentarios, finalizaciones y alertas de vencimiento.
        </EmptyState>
      ) : groups.map((group) => (
        <section key={group.label} aria-label={group.label} className="mb-5">
          <h2 className="mb-2 font-sans text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">{group.label}</h2>
          <ul className="m-0 list-none overflow-hidden rounded-[10px] border border-solid border-border bg-surface p-0">
            {group.items.map((n) => {
              const Icon = KIND_ICON[n.kind as NotificationKind] ?? Bell
              const to = linkFor(n)
              const body = (
                <>
                  <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-lg ${n.read ? 'bg-subtle text-muted' : LEVEL_STYLE[n.level] ?? LEVEL_STYLE.INFO}`}>
                    <Icon size={17} strokeWidth={1.8} />
                  </span>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className={`text-[0.92rem] ${n.read ? 'text-muted' : 'font-semibold text-ink'}`}>{n.title}</span>
                    {n.message && <span className="text-[0.82rem] text-muted">{n.message}</span>}
                    <span className="font-mono text-[0.72rem] text-muted">{timeAgo(n.createdAt)}</span>
                  </span>
                  {n.level === 'URGENT' && !n.read && <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[0.7rem] font-semibold text-danger-ink">Urgente</span>}
                  {!n.read && <span aria-label="Sin leer" className="mt-1.5 size-2 shrink-0 rounded-full bg-unread" />}
                </>
              )
              const cls = `flex w-full items-start gap-3 border-0 border-b border-solid border-subtle px-4 py-3.5 text-left text-foreground no-underline last:border-b-0 hover:bg-canvas ${n.read ? 'bg-transparent' : 'bg-[#F8F9FD]'}`
              return (
                <li key={n.id}>
                  {to
                    ? <Link to={to} className={cls} onClick={() => markRead(n)}>{body}</Link>
                    : <button type="button" className={`${cls} cursor-pointer font-[inherit]`} onClick={() => markRead(n)}>{body}</button>}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
