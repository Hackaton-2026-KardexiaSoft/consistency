import React, { useState } from 'react'
import type { Client } from '../../../models'
import type { Evidence, IdlePeriod, IdleReason, IdleResolution, ProcessKey } from '../types'
import { IDLE_REASON_LABEL, IDLE_RESOLUTION_LABEL, OUTSIDE_REASONS } from '../types'
import { ClientSelect, EvidenceView, fileToEvidence, ProcessSelect } from '../ui'
import { fmtClock, fmtHM } from '../engine/dates'
import { errorText } from './errors'

interface Props {
  period: IdlePeriod
  clients: Client[]
  locked: boolean
  hasConfirmed: boolean // el día tiene bloques confirmados: cambiar la inactividad puede reabrirlos
  onSave: (data: { reason: IdleReason; reasonNote: string; evidence: Evidence | null; resolution: Exclude<IdleResolution, 'PENDING'>; clientId: string; process: ProcessKey | '' }) => Promise<void>
}

const REASONS = Object.keys(IDLE_REASON_LABEL) as IdleReason[]

function defaultResolution(reason: IdleReason | ''): Exclude<IdleResolution, 'PENDING'> {
  if (reason === 'COMIDA' || reason === 'PERSONAL') return 'DISCARD'
  if (reason === 'SALIDA_CLIENTE' || reason === 'TRAMITE' || reason === 'JUNTA') return 'ACTIVITY'
  return 'KEEP'
}

export default function IdleCard({ period, clients, locked, hasConfirmed, onSave }: Props) {
  const done = period.resolution !== 'PENDING' && !!period.reason
  const [editing, setEditing] = useState(!done)
  const [reason, setReason] = useState<IdleReason | ''>(period.reason)
  const [note, setNote] = useState(period.reasonNote)
  const [resolution, setResolution] = useState<Exclude<IdleResolution, 'PENDING'>>(period.resolution === 'PENDING' ? defaultResolution(period.reason) : period.resolution)
  const [clientId, setClientId] = useState(period.clientId)
  const [process, setProcess] = useState<ProcessKey | ''>(period.process || '')
  const [evidence, setEvidence] = useState<Evidence | null>(period.evidence)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const outside = !!reason && OUTSIDE_REASONS.includes(reason)

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    setError('')
    try {
      setEvidence(await fileToEvidence(file))
    } catch (e) {
      setError(errorText(e, 'No se pudo leer el archivo.'))
    }
  }

  const save = async () => {
    if (!reason) return setError('Elige el motivo.')
    setBusy(true)
    setError('')
    try {
      await onSave({ reason, reasonNote: note, evidence, resolution, clientId: resolution === 'ACTIVITY' ? clientId : '', process: resolution === 'ACTIVITY' ? process : '' })
      setEditing(false)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const header = (
    <div>
      <strong>
        {fmtClock(period.start)}–{fmtClock(period.end)}
      </strong>
      <div className="muted">Inactivo {fmtHM(period.minutes)}</div>
    </div>
  )

  if (!editing) {
    return (
      <div className="tt-idle tt-done">
        <div className="tt-idle-grid">
          {header}
          <div>
            <strong>{period.reason ? IDLE_REASON_LABEL[period.reason] : '—'}</strong>
            {period.reasonNote && <div className="muted">{period.reasonNote}</div>}
          </div>
          <div>{IDLE_RESOLUTION_LABEL[period.resolution]}</div>
          <div>
            <EvidenceView evidence={period.evidence} />
            {period.needsReview && <div className="pill tt-warn">Salida sin evidencia: la revisa el coordinador</div>}
          </div>
          {!locked && (
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
              Cambiar
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="tt-idle">
      <div className="tt-idle-grid">
        {header}
        <select
          className={`field ${reason ? '' : 'tt-missing'}`}
          aria-label="Motivo de la inactividad"
          value={reason}
          disabled={locked}
          onChange={(e) => {
            const r = e.target.value as IdleReason
            setReason(r)
            setResolution(defaultResolution(r))
          }}
        >
          <option value="">— ¿Por qué saliste? —</option>
          {REASONS.map((r) => (
            <option key={r} value={r}>
              {IDLE_REASON_LABEL[r]}
            </option>
          ))}
        </select>
        <input className="field" aria-label="Nota" placeholder="Nota (opcional): cliente, lugar, asunto…" value={note} disabled={locked} onChange={(e) => setNote(e.target.value)} />
        <select className="field" aria-label="Qué hacer con este tiempo" value={resolution} disabled={locked} onChange={(e) => setResolution(e.target.value as Exclude<IdleResolution, 'PENDING'>)}>
          {(['DISCARD', 'KEEP', 'ACTIVITY'] as const).map((r) => (
            <option key={r} value={r}>
              {IDLE_RESOLUTION_LABEL[r]}
            </option>
          ))}
        </select>
        <button className="btn btn-sm" disabled={busy || locked || !reason} onClick={save}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
      </div>
      {(resolution === 'ACTIVITY' || outside) && (
        <div className="tt-idle-grid" style={{ marginTop: '.5rem' }}>
          <span className="muted">{resolution === 'ACTIVITY' ? 'Actividad fuera de pantalla' : ''}</span>
          {resolution === 'ACTIVITY' ? <ClientSelect clients={clients} value={clientId} onChange={setClientId} placeholder="— Cliente —" /> : <span />}
          {resolution === 'ACTIVITY' ? <ProcessSelect value={process} onChange={setProcess} allowEmpty /> : <span />}
          <label className="muted" style={{ display: 'grid', gap: '.2rem', fontSize: '.75rem' }}>
            {outside ? 'Evidencia (obligatoria en salidas): foto o PDF' : 'Evidencia (opcional)'}
            <input type="file" accept="image/*,application/pdf" capture="environment" onChange={(e) => pickFile(e.target.files?.[0])} />
          </label>
          <EvidenceView evidence={evidence} />
        </div>
      )}
      {outside && !evidence && <div className="muted" style={{ fontSize: '.78rem', marginTop: '.3rem' }}>Sin evidencia, la salida queda marcada para revisión del coordinador (RN-20).</div>}
      {hasConfirmed && !locked && <div className="muted" style={{ fontSize: '.78rem', marginTop: '.3rem' }}>Cambiar la inactividad regresa a Pendiente los bloques que toque.</div>}
      {error && (
        <div className="overdue" role="alert" style={{ marginTop: '.4rem' }}>
          {error}
        </div>
      )}
    </div>
  )
}
