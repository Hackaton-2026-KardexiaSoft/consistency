import React, { useState } from 'react'
import type { Client } from '../../../models'
import type { ProcessKey, RuleKind, TrackerBlock, WorkOrder } from '../types'
import { ClientSelect, Modal, ProcessSelect } from '../ui'
import { fmtHM } from '../engine/dates'
import { errorText } from './errors'

function useRun(onClose: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

const Err = ({ text }: { text: string }) => (text ? <p className="overdue" role="alert">{text}</p> : null)

export function AdjustModal({ block, onClose, onSave }: { block: TrackerBlock; onClose: () => void; onSave: (minutes: number, reason: string) => Promise<void> }) {
  const [hours, setHours] = useState(String(Math.floor(block.minutes / 60)))
  const [mins, setMins] = useState(String(block.minutes % 60))
  const [reason, setReason] = useState(block.adjustReason)
  const { busy, error, run } = useRun(onClose)
  const total = Number(hours || 0) * 60 + Number(mins || 0)
  return (
    <Modal title="Ajustar duración" onClose={onClose}>
      <p className="muted">Medido: {fmtHM(block.minutesMeasured)}. El tiempo medido se conserva; el ajuste exige motivo (RF-CON-08).</p>
      <div className="tt-form">
        <div className="tt-row">
          <label>
            Horas
            <input type="number" min="0" max="24" value={hours} onChange={(e) => setHours(e.target.value)} />
          </label>
          <label>
            Minutos
            <input type="number" min="0" max="59" value={mins} onChange={(e) => setMins(e.target.value)} />
          </label>
        </div>
        <label>
          Motivo del ajuste
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej. revisé el archivo impreso, sin la PC" />
        </label>
      </div>
      <Err text={error} />
      <div className="modal-actions">
        <button className="btn" disabled={busy} onClick={() => run(() => onSave(total, reason))}>
          Guardar {fmtHM(total)}
        </button>
        <button className="btn btn-ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Modal>
  )
}

export function SplitModal({
  block,
  clients,
  onClose,
  onSave,
}: {
  block: TrackerBlock
  clients: Client[]
  onClose: () => void
  onSave: (part: number, clientId: string, process: ProcessKey) => Promise<void>
}) {
  const [part, setPart] = useState(String(Math.floor(block.minutes / 2)))
  const [clientId, setClientId] = useState('')
  const [process, setProcess] = useState<ProcessKey>(block.process)
  const { busy, error, run } = useRun(onClose)
  const n = Number(part)
  return (
    <Modal title="Dividir bloque" onClose={onClose}>
      <p className="muted">
        El bloque dura {fmtHM(block.minutes)}. Separa una parte y asígnala a otro cliente; la suma se conserva.
      </p>
      <div className="tt-form">
        <label>
          Minutos a separar (menos de {block.minutes})
          <input type="number" min="1" max={block.minutes - 1} value={part} onChange={(e) => setPart(e.target.value)} />
        </label>
        <label>
          Cliente de la parte separada
          <ClientSelect clients={clients} value={clientId} onChange={setClientId} />
        </label>
        <label>
          Proceso
          <ProcessSelect value={process} onChange={setProcess} />
        </label>
        <p className="muted">
          Quedan {fmtHM(Math.max(0, block.minutes - (n || 0)))} en el bloque original y {fmtHM(n || 0)} en el nuevo.
        </p>
      </div>
      <Err text={error} />
      <div className="modal-actions">
        <button className="btn" disabled={busy || !(n > 0 && n < block.minutes)} onClick={() => run(() => onSave(n, clientId, process))}>
          Dividir
        </button>
        <button className="btn btn-ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Modal>
  )
}

export function FlagsModal({ block, onClose, onSave }: { block: TrackerBlock; onClose: () => void; onSave: (d: { isRework: boolean; reworkCause: string; isExtra: boolean; note: string }) => Promise<void> }) {
  const [isRework, setIsRework] = useState(block.isRework)
  const [reworkCause, setReworkCause] = useState(block.reworkCause)
  const [isExtra, setIsExtra] = useState(block.isExtra)
  const [note, setNote] = useState(block.note)
  const { busy, error, run } = useRun(onClose)
  return (
    <Modal title="Retrabajo, extra y nota" onClose={onClose}>
      <div className="tt-form">
        <label style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}>
          <input type="checkbox" checked={isRework} onChange={(e) => setIsRework(e.target.checked)} style={{ width: 'auto' }} /> Es retrabajo (RF-CON-06)
        </label>
        {isRework && (
          <label>
            Causa del retrabajo
            <select value={reworkCause} onChange={(e) => setReworkCause(e.target.value)}>
              <option value="">— Elige —</option>
              <option>Información del cliente fuera de plazo</option>
              <option>Información del cliente incorrecta</option>
              <option>Error interno</option>
              <option>Cambio de criterio del cliente</option>
              <option>Requerimiento de autoridad</option>
            </select>
          </label>
        )}
        <label style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}>
          <input type="checkbox" checked={isExtra} onChange={(e) => setIsExtra(e.target.checked)} style={{ width: 'auto' }} /> Servicio extraordinario cobrable (RF-COB-02, RN-21)
        </label>
        <label>
          Nota
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      <Err text={error} />
      <div className="modal-actions">
        <button className="btn" disabled={busy || (isRework && !reworkCause)} onClick={() => run(() => onSave({ isRework, reworkCause: isRework ? reworkCause : '', isExtra, note }))}>
          Guardar
        </button>
        <button className="btn btn-ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Modal>
  )
}

export function ManualModal({
  date,
  clients,
  orders,
  onClose,
  onSave,
}: {
  date: string
  clients: Client[]
  orders: WorkOrder[]
  onClose: () => void
  onSave: (d: { start: number; minutes: number; clientId: string; process: ProcessKey; orderId: string; note: string; isRework: boolean; reworkCause: string; isExtra: boolean }) => Promise<void>
}) {
  const [time, setTime] = useState('10:00')
  const [minutes, setMinutes] = useState('30')
  const [clientId, setClientId] = useState('')
  const [process, setProcess] = useState<ProcessKey>('ATENCION_CLIENTE')
  const [orderId, setOrderId] = useState('')
  const [note, setNote] = useState('')
  const [isRework, setIsRework] = useState(false)
  const [reworkCause, setReworkCause] = useState('')
  const [isExtra, setIsExtra] = useState(false)
  const { busy, error, run } = useRun(onClose)
  const [h, m] = time.split(':').map(Number)
  const [y, mo, d] = date.split('-').map(Number)
  const start = new Date(y, mo - 1, d, h || 0, m || 0).getTime()
  return (
    <Modal title="Registrar actividad manual" onClose={onClose}>
      <p className="muted">Para trabajo fuera de pantalla: llamadas, juntas, revisión en papel (RF-CON-05, RF-INA-04).</p>
      <div className="tt-form">
        <div className="tt-row">
          <label>
            Hora de inicio
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <label>
            Duración (minutos)
            <input type="number" min="1" max="1440" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </label>
        </div>
        <label>
          Cliente
          <ClientSelect clients={clients} value={clientId} onChange={(v) => { setClientId(v); setOrderId('') }} placeholder="— Elige el cliente —" />
        </label>
        <div className="tt-row">
          <label>
            Proceso
            <ProcessSelect value={process} onChange={setProcess} />
          </label>
          <label>
            Orden
            <select value={orderId} onChange={(e) => setOrderId(e.target.value)} disabled={!clientId}>
              <option value="">— Sin orden —</option>
              {orders
                .filter((o) => o.clientId === clientId && o.status !== 'DONE')
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <label>
          Nota
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej. llamada con el cliente por incidencias de nómina" />
        </label>
        <label style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}>
          <input type="checkbox" checked={isRework} onChange={(e) => setIsRework(e.target.checked)} style={{ width: 'auto' }} /> Retrabajo
        </label>
        {isRework && <input placeholder="Causa del retrabajo" value={reworkCause} onChange={(e) => setReworkCause(e.target.value)} />}
        <label style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}>
          <input type="checkbox" checked={isExtra} onChange={(e) => setIsExtra(e.target.checked)} style={{ width: 'auto' }} /> Extra cobrable
        </label>
      </div>
      <Err text={error} />
      <div className="modal-actions">
        <button className="btn" disabled={busy} onClick={() => run(() => onSave({ start, minutes: Number(minutes), clientId, process, orderId, note, isRework, reworkCause, isExtra }))}>
          Registrar
        </button>
        <button className="btn btn-ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Modal>
  )
}

export function RuleModal({
  block,
  clientName,
  initialPattern,
  onClose,
  onSave,
}: {
  block: TrackerBlock
  clientName: string
  initialPattern: string
  onClose: () => void
  onSave: (kind: RuleKind, pattern: string) => Promise<void>
}) {
  const [pattern, setPattern] = useState(initialPattern)
  const [kind, setKind] = useState<RuleKind>('KEYWORD')
  const { busy, error, run } = useRun(onClose)
  return (
    <Modal title="¿Guardar una regla?" onClose={onClose}>
      <p className="muted">
        Si guardas la regla, lo que contenga este texto se asignará a <strong>{clientName}</strong> en adelante (RF-CLA-07). Nunca contradice una ruta de cliente.
      </p>
      <p className="muted">
        <strong>La regla se aplica a todo el despacho.</strong>
      </p>
      <div className="tt-form">
        <label>
          Buscar en
          <select value={kind} onChange={(e) => setKind(e.target.value as RuleKind)}>
            <option value="KEYWORD">Título de ventana o archivo</option>
            <option value="URL">URL</option>
            <option value="APP">Aplicación</option>
            <option value="PATH">Ruta del archivo</option>
          </select>
        </label>
        <label>
          Texto
          <input value={pattern} maxLength={200} placeholder="Nombre del archivo, RFC o razón social" onChange={(e) => setPattern(e.target.value)} />
        </label>
        {block.tools[0] && <p className="muted">Herramienta principal: {block.tools[0].app} · {block.tools[0].title}</p>}
      </div>
      <Err text={error} />
      <div className="modal-actions">
        <button className="btn" disabled={busy || pattern.trim().length < 3} onClick={() => run(() => onSave(kind, pattern))}>
          Guardar regla
        </button>
        <button className="btn btn-ghost" onClick={onClose}>
          No, solo este bloque
        </button>
      </div>
    </Modal>
  )
}
