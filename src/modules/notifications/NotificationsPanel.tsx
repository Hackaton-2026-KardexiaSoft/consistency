import { Link } from 'react-router-dom'
import { BellOff, CheckCheck } from 'lucide-react'
import type { AppNotification } from '../../models'
import { Drawer } from '../../components/ui'
import { notificationsService } from './notificationsService'
import { NotificationRow } from './NotificationRow'

/** Panel deslizable que abre la campana: las notificaciones recientes sin salir de la página. */
export function NotificationsPanel({ items, base, onClose }: { items: AppNotification[]; base: string; onClose: () => void }) {
  const sorted = [...items].sort((a, b) => b.createdAt - a.createdAt)
  const unread = sorted.filter(n => !n.read)
  const recent = sorted.slice(0, 15)
  const markRead = (n: AppNotification) => { if (!n.read) void notificationsService.update(n.id, { read: true }); onClose() }
  const markAll = () => Promise.all(unread.map(n => notificationsService.update(n.id, { read: true })))

  return (
    <Drawer
      title="Notificaciones"
      description={unread.length ? `${unread.length} sin leer` : 'Estás al día.'}
      onClose={onClose}
      width={440}
      footer={<>
        {unread.length > 0 && <button type="button" className="btn btn-ghost mr-auto" onClick={markAll}><CheckCheck size={16} aria-hidden="true" /> Marcar todas</button>}
        <Link to={`${base}/notifications`} className="btn no-underline" onClick={onClose}>Ver todas</Link>
      </>}
    >
      {recent.length === 0 ? (
        <div className="grid justify-items-center gap-2 py-10 text-center text-sm text-muted">
          <BellOff size={22} aria-hidden="true" />No tienes notificaciones.
        </div>
      ) : (
        <ul className="-mx-6 -my-5 list-none p-0">
          {recent.map(n => <NotificationRow key={n.id} n={n} base={base} onRead={markRead} />)}
        </ul>
      )}
    </Drawer>
  )
}
