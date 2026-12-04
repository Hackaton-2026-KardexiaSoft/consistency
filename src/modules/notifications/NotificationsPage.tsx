import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { where } from 'firebase/firestore'
import { notificationsService } from './notificationsService'
import { useAuth } from '../../hooks/useAuth'
import { timeAgo } from '../../services/period'
import { AppNotification } from '../../models'

export default function NotificationsPage() {
  const { profile } = useAuth()
  const [items, setItems] = useState<AppNotification[]>([])

  useEffect(() => {
    if (!profile) return
    return notificationsService.subscribe(setItems, [where('userId', '==', profile.id)])
  }, [profile])

  const sorted = useMemo(() => [...items].sort((a, b) => b.createdAt - a.createdAt), [items])
  const unread = sorted.filter((n) => !n.read)

  const markRead = (n: AppNotification) => !n.read && notificationsService.update(n.id, { read: true })
  const markAll = () => Promise.all(unread.map((n) => notificationsService.update(n.id, { read: true })))

  return (
    <div className="min-w-0">
      <PageHeader title="Notificaciones" description="Avisos del sistema" />

      {unread.length > 0 && (
        <div className="toolbar">
          <button className="btn btn-ghost btn-sm ml-auto" onClick={markAll}>Marcar todas como leídas ({unread.length})</button>
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-surface p-6 text-center text-muted">No tienes notificaciones.</div>
      ) : (
        <ul className="m-0 list-none overflow-hidden rounded-xl border border-solid border-border bg-surface p-0">
          {sorted.map((n) => (
            <li key={n.id} className="flex cursor-pointer items-start gap-[0.8rem] border-0 border-b border-solid border-border px-[1.1rem] py-[0.9rem] last:border-b-0 hover:bg-[#fafbfe]" onClick={() => markRead(n)}>
              <span aria-hidden="true" className={`mt-[0.4rem] size-[9px] shrink-0 rounded-full ${n.level === 'URGENT' ? 'bg-danger' : n.read ? 'bg-[#d4d8e3]' : 'bg-unread'}`} />
              <div>
                <div className={`text-[0.92rem] ${n.read ? 'text-muted' : ''}`}>{n.title}</div>
                {n.message && <div className="mt-[0.15rem] text-[0.76rem] text-muted">{n.message}</div>}
                <div className="mt-[0.15rem] text-[0.76rem] text-muted">{timeAgo(n.createdAt)}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-[0.8rem] text-[0.78rem] text-muted">
  Las notificaciones se generan automáticamente al asignar,
  reasignar, completar o comentar tareas.
  Las alertas de vencimiento están implementadas y probadas
  localmente; su activación en producción está pendiente
  del despliegue de Cloud Functions.
  El envío por correo electrónico aún no está habilitado.
      </p>
    </div>
  )
}