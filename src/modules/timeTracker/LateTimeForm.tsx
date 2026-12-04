import React, { useState } from 'react'
import { collection, doc, getDocs, query, serverTimestamp, where, writeBatch } from 'firebase/firestore'
import { auth, db } from '../../firebase/config'
import { addTimeNotice } from './timeRequestNotices'
import { useAuth } from '../../hooks/useAuth'
import type { ActivityRef } from './useTimer'
import { Field } from '../../components/ui'

export default function LateTimeForm({ activity, children, onSent, title = 'Solicitar registro de tiempo', onCancel, embedded = false }: {
  title?: string
  /** Sin marco ni título: para usarlo dentro de un Modal. */
  embedded?: boolean
  onCancel?: () => void
  activity: ActivityRef
  children?: React.ReactNode
  onSent: () => void
}) {
  const { profile } = useAuth()
  const [date, setDate] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [description, setDescription] = useState(activity.description)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const startTime = new Date(date + 'T' + from).getTime()
  const endTime = new Date(date + 'T' + to).getTime()
  const minutes = (endTime - startTime) / 60000

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    const userId = auth.currentUser?.uid
    if (!userId) return setError('Inicia sesión para enviar la solicitud.')
    if (!(minutes > 0) || endTime > Date.now()) return setError('Elige un intervalo ya trabajado. La hora final debe ser posterior a la inicial.')
    if (!description.trim() || !reason.trim()) return setError('Describe la actividad y explica por qué faltó el registro en tiempo real.')
    setBusy(true)
    setError('')
    try {
      const entry = { ...activity, description: description.trim(), userId, startTime, endTime,
        duration: minutes * 60, type: 'MANUAL', status: 'STOPPED' }
      const supervisors = await getDocs(query(collection(db, 'users'), where('role', '==', 'SUPERVISOR')))
      const requestRef = doc(collection(db, 'lateTimeRequests'))
      const batch = writeBatch(db)
      batch.set(requestRef, {
        entry, reason: reason.trim(), status: 'PENDING', requestedAt: serverTimestamp(),
      })
      const detail = description.trim() + ' · ' + minutes + ' min'
      addTimeNotice(batch, requestRef.id, userId, 'pending', 'Registro extemporáneo pendiente', detail)
      for (const supervisor of supervisors.docs) {
        if (supervisor.data().active === true && supervisor.id !== userId) {
          addTimeNotice(batch, requestRef.id, supervisor.id, 'pending', 'Solicitud extemporánea por revisar',
            (profile?.name || 'Un colaborador') + ' · ' + detail)
        }
      }
      await batch.commit()
      onSent()
    } catch {
      setError('No se pudo enviar. Comprueba la conexión y tus permisos.')
    } finally { setBusy(false) }
  }

  const duration = minutes > 0 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min` : '0 h 00 min'
  return <form className={embedded ? 'grid gap-4' : 'grid gap-4 rounded-[10px] border border-solid border-border bg-surface p-5'} onSubmit={submit}>
    {!embedded && <h2 className="m-0 text-[1.1rem]">{title}</h2>}
    <div className="flex items-baseline justify-between gap-3 rounded-lg bg-canvas px-4 py-3">
      <span className="text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Duración</span>
      <strong className="font-mono text-[1.4rem] font-medium text-ink">{duration}</strong>
    </div>
    {children && <div className="grid gap-2 [&_select]:w-full">{children}</div>}
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,130px),1fr))] gap-3">
      <Field label="Fecha" required><input className="field w-full font-mono" required type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="Inicio" required><input className="field w-full font-mono" required type="time" value={from} onChange={e => setFrom(e.target.value)} /></Field>
      <Field label="Término" required><input className="field w-full font-mono" required type="time" value={to} onChange={e => setTo(e.target.value)} /></Field>
    </div>
    <Field label="Actividad realizada" required><textarea className="field min-h-[72px] w-full resize-y" required maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} /></Field>
    <Field label="¿Por qué faltó el registro en tiempo real?" required><textarea className="field min-h-[72px] w-full resize-y" required maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
    {error && <p role="alert" className="alert alert-error m-0">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {onCancel && <button className="btn btn-ghost" type="button" disabled={busy} onClick={onCancel}>Cancelar</button>}
      <button type="submit" className="btn" disabled={busy}>{busy ? 'Enviando…' : 'Enviar solicitud'}</button>
    </div>
  </form>
}
