import { Link } from 'react-router-dom'
import {
  Bell, CalendarClock, CircleAlert, CircleCheck, ClipboardList, MessageSquare, type LucideIcon,
} from 'lucide-react'
import type { AppNotification, NotificationKind } from '../../models'
import { timeAgo } from '../../services/period'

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

/** Una notificación: icono por tipo, nivel, tiempo y enlace a la tarea u obligación. */
export function NotificationRow({ n, base, onRead }: { n: AppNotification; base: string; onRead: (n: AppNotification) => void }) {
  const Icon = KIND_ICON[n.kind as NotificationKind] ?? Bell
  const to = !n.sourceId ? null
    : n.kind?.startsWith('TASK') ? `${base}/tasks/${n.sourceId}`
    : n.kind?.startsWith('OBLIGATION') ? `${base}/obligations?vista=lista&obligacion=${encodeURIComponent(n.sourceId)}`
    : null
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
    <li>
      {to
        ? <Link to={to} className={cls} onClick={() => onRead(n)}>{body}</Link>
        : <button type="button" className={`${cls} cursor-pointer font-[inherit]`} onClick={() => onRead(n)}>{body}</button>}
    </li>
  )
}
