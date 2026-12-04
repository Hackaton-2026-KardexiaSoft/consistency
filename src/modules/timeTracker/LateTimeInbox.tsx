import { Check, X } from 'lucide-react'
import { Avatar, SectionCard } from '../../components/ui'
import React, { useEffect, useState } from 'react'
import { collection, doc, getDoc, onSnapshot, query, runTransaction, serverTimestamp, Timestamp, where } from 'firebase/firestore'
import { auth, db } from '../../firebase/config'
import type { AppUser, Task, TimeEntry } from '../../models'

import { addTimeNotice } from './timeRequestNotices'

function ReviewerName({ uid, knownName }: { uid: string; knownName?: string }) {
  const [name, setName] = useState('')
  useEffect(() => {
    let active = true
    if (!knownName) {
      getDoc(doc(db, 'users', uid)).then(snapshot => {
        if (active) setName(snapshot.data()?.name || 'Perfil no disponible')
      }).catch(() => { if (active) setName('Nombre no disponible') })
    }
    return () => { active = false }
  }, [uid, knownName])
  return <>{knownName || name || 'Cargando nombre…'}</>
}

interface RequestRow {
  id: string
  entry: Omit<TimeEntry, 'id'>
  kind?: 'STANDARD'
  reason?: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  requestedAt: Timestamp | null
  reviewedBy?: string
  reviewedAt?: Timestamp
}

const labels = { PENDING: 'Pendiente', APPROVED: 'Aprobada', REJECTED: 'Rechazada' }

export default function LateTimeInbox({ profile, users, tasks }: { profile: AppUser; users: AppUser[]; tasks: Task[] }) {
  const [rows, setRows] = useState<RequestRow[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const review = ['SUPERVISOR', 'ADMIN', 'SUPERUSER'].includes(profile.role)
  useEffect(() => {
    setRows([])
    const requests = collection(db, 'lateTimeRequests')
    return onSnapshot(review ? requests : query(requests, where('entry.userId', '==', profile.id)),
      snapshot => setRows(snapshot.docs.map(d => ({ ...d.data(), id: d.id } as RequestRow))
        .sort((a,b) => (b.requestedAt?.toMillis() ?? 0) - (a.requestedAt?.toMillis() ?? 0))),
      () => setError('No se pudieron cargar las solicitudes.'))
  }, [profile.id, review])

  async function decide(id: string, approve: boolean) {
    setBusy(id)
    setError('')
    try {
      await runTransaction(db, async tx => {
        const ref = doc(db, 'lateTimeRequests', id)
        const request = (await tx.get(ref)).data() as RequestRow | undefined
        if (request?.status !== 'PENDING') throw new Error()
        tx.update(ref, { status: approve ? 'APPROVED' : 'REJECTED', reviewedBy: auth.currentUser!.uid, reviewedAt: serverTimestamp() })
        if (request.kind !== 'STANDARD') {
          addTimeNotice(tx, id, request.entry.userId, 'decision',
            approve ? 'Registro extemporáneo aprobado' : 'Registro extemporáneo rechazado',
            request.entry.description + ' · ' + request.entry.duration / 60 + ' min · Revisó ' + profile.name)
        }
        if (approve) tx.set(doc(db, 'timeEntries', id), { ...request.entry, authorizationId: id })
      })
    } catch { setError('No se pudo guardar la decisión. Revisa el estado y tus permisos.') }
    finally { setBusy('') }
  }

  const name = (id: string) => users.find(u => u.id === id)?.name ?? id
  const pending = rows.filter(r => r.status === 'PENDING').length
  const fmt = (ms: number | null | undefined) => ms ? new Date(ms).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'
  const statusCls = { PENDING: 'bg-warning-soft text-warning-ink', APPROVED: 'bg-success-soft text-success-ink', REJECTED: 'bg-danger-soft text-danger-ink' }
  return <SectionCard
    title={review ? 'Solicitudes de tiempo' : 'Mis solicitudes de tiempo'}
    description={review ? 'Registros manuales y extemporáneos por aprobar.' : 'Registros que enviaste a revisión.'}
    actions={pending > 0 && <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning-ink"><span className="font-mono">{pending}</span> pendientes</span>}
    className="mb-5"
  >
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    {!rows.length && !error && <p className="m-0 text-sm text-muted">Sin solicitudes.</p>}
    <ul className="m-0 list-none p-0">
      {rows.map(r => <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 border-0 border-t border-solid border-subtle py-3.5 first:border-t-0 first:pt-0">
        <Avatar name={name(r.entry.userId)} size={32} />
        <div className="grid min-w-0 flex-[1_1_260px] gap-1 text-sm">
          <p className="m-0 flex flex-wrap items-center gap-2">
            <strong>{r.entry.description || 'Registro de tiempo'}</strong>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusCls[r.status]}`}>{labels[r.status]}</span>
            <span className="text-xs text-muted">{r.kind === 'STANDARD' ? 'Solicitud de registro' : 'Extemporáneo'}</span>
          </p>
          <p className="m-0 text-muted">{name(r.entry.userId)} · <span className="font-mono">{fmt(r.entry.startTime)}</span> a <span className="font-mono">{r.entry.endTime ? new Date(r.entry.endTime).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '—'}</span> · <span className="font-mono">{Math.round(r.entry.duration / 60)} min</span></p>
          {r.entry.taskId && <p className="m-0 text-muted">Tarea: {tasks.find(t => t.id === r.entry.taskId)?.title ?? r.entry.taskId}</p>}
          {r.kind !== 'STANDARD' && r.reason && <p className="m-0 rounded-md bg-canvas px-3 py-2 text-[0.85rem]"><span className="font-semibold">Motivo:</span> {r.reason}</p>}
          {r.reviewedBy && <p className="m-0 text-xs text-muted">Revisó <ReviewerName key={r.reviewedBy} uid={r.reviewedBy} knownName={users.find(u => u.id === r.reviewedBy)?.name} /> · {r.reviewedAt?.toDate().toLocaleString('es-MX')}</p>}
        </div>
        {review && r.entry.userId !== profile.id && r.status === 'PENDING' && <div className="flex flex-wrap gap-2">
          <button className="btn btn-sm" disabled={Boolean(busy)} onClick={() => decide(r.id, true)}><Check size={14} aria-hidden="true" /> Aprobar</button>
          <button className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => decide(r.id, false)}><X size={14} aria-hidden="true" /> Rechazar</button>
        </div>}
      </li>)}
    </ul>
  </SectionCard>
}
