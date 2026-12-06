import React, { useState } from 'react'
import type { Client } from '../../../models'
import type { TrackerBlock, TrackerEvent, WorkOrder } from '../types'
import { ORIGIN_LABEL, PROCESS_LABEL } from '../types'
import { ClientSelect, DetectionPill, ProcessSelect, StatusPill } from '../ui'
import { fmtClock, fmtHM } from '../engine/dates'

interface Props {
  block: TrackerBlock
  clients: Client[]
  orders: WorkOrder[]
  events: Map<string, TrackerEvent>
  locked: boolean
  selected: boolean
  onSelect: (v: boolean) => void
  onReassign: (data: { clientId?: string; process?: TrackerBlock['process']; orderId?: string }) => void
  onConfirm: () => void
  onUnconfirm: () => void
  onSplit: () => void
  onAdjust: () => void
  onDiscard: () => void
  onFlags: () => void
}

const CLASS: Record<string, string> = {
  UNCLASSIFIED: 'tt-unclassified',
  CONFIRMED: 'tt-confirmed',
  APPROVED: 'tt-approved',
  DISCARDED: 'tt-discarded',
}

export default function BlockCard(p: Props) {
  const { block: b } = p
  const [open, setOpen] = useState(false)
  const editable = !p.locked && ['SUGGESTED', 'UNCLASSIFIED', 'PENDING'].includes(b.status)
  const clientOrders = p.orders.filter((o) => o.clientId === b.clientId && o.status !== 'DONE')
  const timeline = b.eventIds.map((id) => p.events.get(id)).filter(Boolean) as TrackerEvent[]

  return (
    <div className={`tt-block ${CLASS[b.status] ?? ''} ${b.returnComment && b.status === 'PENDING' ? 'tt-returned' : ''}`}>
      <div className="tt-block-head">
        <input type="checkbox" checked={p.selected} disabled={!editable} onChange={(e) => p.onSelect(e.target.checked)} aria-label="Seleccionar bloque" />
        <span className="tt-time">
          {fmtClock(b.start)}–{fmtClock(b.end)}
        </span>
        <ClientSelect clients={p.clients} value={b.clientId} disabled={!editable} onChange={(clientId) => p.onReassign({ clientId, orderId: '' })} />
        <ProcessSelect value={b.process} disabled={!editable} onChange={(process) => p.onReassign({ process })} />
        <select className="field" aria-label="Orden" value={b.orderId} disabled={!editable || !b.clientId} onChange={(e) => p.onReassign({ orderId: e.target.value })}>
          <option value="">— Sin orden —</option>
          {clientOrders.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <div className="tt-minutes" title={b.origin === 'ADJUSTED' ? `Medido ${fmtHM(b.minutesMeasured)} · ${b.adjustReason}` : ''}>
          {fmtHM(b.minutes)}
          {b.origin !== 'AUTO' && b.minutesMeasured !== b.minutes && <small>medido {fmtHM(b.minutesMeasured)}</small>}
        </div>
        <div className="tt-block-actions">
          {editable && (
            <button className="btn btn-sm" disabled={!b.clientId} onClick={p.onConfirm} title={b.clientId ? 'Confirmar este bloque' : 'Asigna un cliente para confirmar'}>
              Confirmar
            </button>
          )}
          {!p.locked && b.status === 'CONFIRMED' && (
            <button className="btn btn-ghost btn-sm" onClick={p.onUnconfirm}>
              Reabrir
            </button>
          )}
        </div>
      </div>

      <div className="tt-block-meta">
        <StatusPill status={b.status} />
        <span className="pill neutral">{ORIGIN_LABEL[b.origin]}</span>
        <DetectionPill detection={b.detection} />
        {b.isRework && <span className="pill tt-warn">Retrabajo: {b.reworkCause || 'sin causa'}</span>}
        {b.isExtra && <span className="pill tt-info">Extra cobrable</span>}
        {b.adjustReason && <span title="Motivo del ajuste">✎ {b.adjustReason}</span>}
        {b.note && <span>· {b.note}</span>}
        <span style={{ flex: 1 }} />
        {(b.tools.length > 0 || timeline.length > 0) && (
          <button className="chip-btn" onClick={() => setOpen(!open)}>
            {open ? 'Ocultar detalle' : `Detalle (${b.tools.length} herramientas)`}
          </button>
        )}
        {editable && (
          <>
            <button className="chip-btn" onClick={p.onSplit} disabled={b.minutes < 2}>
              Dividir
            </button>
            <button className="chip-btn" onClick={p.onAdjust}>
              Ajustar duración
            </button>
            <button className="chip-btn" onClick={p.onFlags}>
              Retrabajo / extra
            </button>
            <button className="chip-btn" onClick={p.onDiscard}>
              Descartar
            </button>
          </>
        )}
      </div>

      {b.returnComment && b.status !== 'APPROVED' && <div className="tt-return">Devuelto por el coordinador: {b.returnComment}</div>}

      {open && (
        <div className="tt-tools">
          {timeline.length > 0 ? (
            <table>
              <tbody>
                {timeline
                  .sort((x, y) => x.start - y.start)
                  .map((e) => (
                    <tr key={e.id}>
                      <td className="tt-time">
                        {fmtClock(e.start)}–{fmtClock(e.end)}
                      </td>
                      <td>{e.app}</td>
                      <td>
                        {e.title}
                        {e.url && <div className="muted">{e.url}</div>}
                        {e.path && <div className="muted">{e.path}</div>}
                      </td>
                      <td>{fmtHM(e.durationSec / 60)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <table>
              <tbody>
                {b.tools.map((t, i) => (
                  <tr key={i}>
                    <td>{t.app}</td>
                    <td>{t.title}</td>
                    <td>{fmtHM(t.minutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="muted" style={{ fontSize: '.75rem', marginTop: '.3rem' }}>
            Proceso: {PROCESS_LABEL[b.process]} · {b.eventIds.length} evento(s) capturado(s)
          </div>
        </div>
      )}
    </div>
  )
}
