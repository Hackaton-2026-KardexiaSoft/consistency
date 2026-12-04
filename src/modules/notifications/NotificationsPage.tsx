import { PageHeader } from '../../components/PageHeader'
import { useEffect, useMemo, useState } from 'react'
import { where } from 'firebase/firestore'
import { BellOff, CheckCheck } from 'lucide-react'
import { NotificationRow } from './NotificationRow'
import { notificationsService } from './notificationsService'
import { homeRouteForRole, useAuth } from '../../hooks/useAuth'
import { AppNotification } from '../../models'
import { EmptyState, SegmentedControl } from '../../components/ui'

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
            {group.items.map((n) => <NotificationRow key={n.id} n={n} base={base} onRead={markRead} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}
