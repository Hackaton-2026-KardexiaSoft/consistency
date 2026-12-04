// CU-10 Consultar costeo y margen (RF-COS-01 a 06, RF-COB-01 a 04, HU-32) y CU-11 reporte de evidencia.
import React, { useMemo, useState } from 'react'
import { where } from 'firebase/firestore'
import { useAuth } from '../../../hooks/useAuth'
import { useUsers } from '../../users/useUsers'
import type { ClientRate } from '../../../models'
import type { LevelCost, TrackerBlock, WorkOrder } from '../types'
import { PROCESS_LABEL } from '../types'
import { COL, useClientFees, useLive, withFees } from '../data'
import { fmtDay, fmtHM, fmtMonth, monthOf, shiftMonth, todayKey } from '../engine/dates'
import { clientMargins, orderProgress, processBreakdown, suggestedFee } from '../engine/costing'
import { ErrorNote, money, Stat, useClients } from '../ui'

type Tab = 'clients' | 'process' | 'orders' | 'extras'

function download(name: string, content: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob(['﻿' + content], { type: mime })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}

const csv = (rows: (string | number | null)[][]) => rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')

export default function MarginPage() {
  const { profile } = useAuth()
  const users = useUsers()
  const { clients: plainClients, byId } = useClients()
  const [month, setMonth] = useState(monthOf(todayKey()))
  const [tab, setTab] = useState<Tab>('clients')
  const [evidenceClient, setEvidenceClient] = useState('')
  const allowed = profile?.role === 'ADMIN' || profile?.role === 'SUPERUSER'

  const blocksQ = useLive<TrackerBlock>(COL.blocks, allowed ? [where('month', '==', month)] : null, [allowed, month])
  const ordersQ = useLive<WorkOrder>(COL.orders, allowed ? [] : null, [allowed])
  const costsQ = useLive<LevelCost>(COL.levelCosts, allowed ? [] : null, [allowed])
  const ratesQ = useLive<ClientRate>('clientRates', allowed ? [] : null, [allowed])
  // PRIV-05: la iguala vive en clientFees, que solo lee la administradora. Se usa la que rigió en el mes elegido.
  const { fees, error: feesError } = useClientFees(allowed)
  const clients = useMemo(() => withFees(plainClients, fees, month), [plainClients, fees, month])

  const rows = useMemo(() => clientMargins(blocksQ.items, clients, ratesQ.items), [blocksQ.items, clients, ratesQ.items])
  const monthOrders = useMemo(() => ordersQ.items.filter((o) => o.period.startsWith(month)), [ordersQ.items, month])
  const progress = useMemo(() => orderProgress(monthOrders, blocksQ.items), [monthOrders, blocksQ.items])
  const byProcess = useMemo(() => processBreakdown(blocksQ.items), [blocksQ.items])
  // RF-COB-03: sale de las plantillas del paquete del cliente en el mes, no de las órdenes guardadas.
  const suggested = useMemo(() => new Map(clients.map((c) => [c.id, suggestedFee(c, month, costsQ.items)])), [clients, month, costsQ.items])

  if (!profile) return null
  if (!allowed) return <div className="module-page"><h1>Margen por cliente</h1><p>Solo la administradora ve costos y márgenes (RN-13).</p></div>

  const approved = blocksQ.items.filter((b) => b.status === 'APPROVED')
  const notApproved = blocksQ.items.filter((b) => b.status === 'CONFIRMED' || b.status === 'PENDING' || b.status === 'SUGGESTED').reduce((s, b) => s + b.minutes, 0)
  const income = rows.reduce((s, r) => s + (r.fee ?? 0) + r.extras, 0)
  const cost = rows.reduce((s, r) => s + r.cost, 0)
  const negative = rows.filter((r) => r.margin < 0)
  const noFee = rows.filter((r) => r.fee === null && r.minutes > 0)
  const missingCost = rows.reduce((s, r) => s + r.missingCostMinutes, 0)
  const extras = approved.filter((b) => b.isExtra)
  // Planeado vs real: órdenes asignadas o con horas, de mayor a menor desviación.
  const planned = progress.filter((p) => p.realHours > 0 || p.order.status !== 'GENERATED').sort((a, b) => (b.deviationPct ?? -999) - (a.deviationPct ?? -999))

  const exportCsv = () =>
    download(
      `margen-${month}.csv`,
      csv([
        ['Cliente', 'RFC', 'Iguala', 'Extras', 'Costo', 'Margen', 'Margen %', 'Horas aprobadas', 'Avisos'],
        ...rows.map((r) => [
          r.clientName,
          byId.get(r.clientId)?.rfc ?? '',
          r.fee,
          r.extras,
          r.cost,
          r.margin,
          r.marginPct,
          (r.minutes / 60).toFixed(2),
          [r.fee === null ? 'Sin iguala' : '', r.missingCostMinutes ? 'Horas sin costo' : '', r.missingExtraRate ? 'Extras sin tarifa' : ''].filter(Boolean).join('; '),
        ]),
      ])
    )

  const exportExcel = async () => {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet(`Margen ${month}`)
    ws.columns = [
      { header: 'Cliente', key: 'c', width: 36 },
      { header: 'Iguala', key: 'f', width: 14 },
      { header: 'Extras', key: 'e', width: 14 },
      { header: 'Costo', key: 'k', width: 14 },
      { header: 'Margen', key: 'm', width: 14 },
      { header: 'Margen %', key: 'p', width: 10 },
      { header: 'Horas', key: 'h', width: 10 },
    ]
    rows.forEach((r) => ws.addRow({ c: r.clientName, f: r.fee ?? 0, e: r.extras, k: r.cost, m: r.margin, p: r.marginPct, h: Math.round((r.minutes / 60) * 100) / 100 }))
    ws.getRow(1).font = { bold: true }
    ;['f', 'e', 'k', 'm'].forEach((k) => (ws.getColumn(k).numFmt = '"$"#,##0.00'))
    const buf = await wb.xlsx.writeBuffer()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    a.download = `margen-${month}.xlsx`
    a.click()
  }

  // RF-COB-04: resumen mensual para facturar (iguala + extras); el sistema no timbra.
  const exportBilling = () =>
    download(
      `facturacion-${month}.csv`,
      csv([
        ['Cliente', 'RFC', 'Concepto', 'Importe sin IVA', 'IVA 16%', 'Total'],
        ...rows.flatMap((r) => {
          const rfc = byId.get(r.clientId)?.rfc ?? ''
          const out: (string | number)[][] = []
          if (r.fee) out.push([r.clientName, rfc, `Iguala ${fmtMonth(month)}`, r.fee, +(r.fee * 0.16).toFixed(2), +(r.fee * 1.16).toFixed(2)])
          if (r.extras) out.push([r.clientName, rfc, `Servicios extraordinarios ${fmtMonth(month)}`, r.extras, +(r.extras * 0.16).toFixed(2), +(r.extras * 1.16).toFixed(2)])
          return out
        }),
      ])
    )

  if (evidenceClient) {
    const c = byId.get(evidenceClient)
    const list = approved.filter((b) => b.clientId === evidenceClient).sort((a, b) => a.start - b.start)
    const total = list.reduce((s, b) => s + b.minutes, 0)
    return (
      <div className="module-page">
        <div className="tt-toolbar no-print">
          <button className="btn btn-ghost btn-sm" onClick={() => setEvidenceClient('')}>
            ← Volver
          </button>
          <button className="btn btn-sm" onClick={() => window.print()}>
            Imprimir o guardar PDF
          </button>
        </div>
        <div className="card">
          <h1>Reporte de evidencia de servicios</h1>
          <p>
            <strong>{c?.name}</strong> {c?.rfc && `· RFC ${c.rfc}`}
            <br />
            Periodo: {fmtMonth(month)} · Horas aprobadas: <strong>{fmtHM(total)}</strong>
          </p>
          <table className="data-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Proceso</th>
                <th>Responsable</th>
                <th>Trabajo realizado</th>
                <th className="num">Horas</th>
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id}>
                  <td>{fmtDay(b.date)}</td>
                  <td>{PROCESS_LABEL[b.process]}</td>
                  <td>{users.find((u) => u.id === b.userId)?.name ?? ''}</td>
                  <td>{b.note || b.tools.slice(0, 2).map((t) => t.title).join('; ')}</td>
                  <td className="num">{fmtHM(b.minutes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted" style={{ marginTop: '1rem' }}>
            Solo incluye horas aprobadas por el coordinador. Generado el {new Date().toLocaleString('es-MX')}.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="module-page">
      <h1>Margen por cliente</h1>
      <p className="page-subtitle">Iguala + extras cobrados − costo de las horas aprobadas del mes (RN-12). Solo cuentan bloques aprobados.</p>

      <div className="tt-toolbar">
        <div className="tt-date">
          <button className="btn btn-ghost btn-sm" onClick={() => setMonth(shiftMonth(month, -1))}>
            ◀
          </button>
          <strong>{fmtMonth(month)}</strong>
          <button className="btn btn-ghost btn-sm" onClick={() => setMonth(shiftMonth(month, 1))}>
            ▶
          </button>
        </div>
        <div className="push-right">
          <button className="btn btn-ghost btn-sm" onClick={exportCsv}>
            CSV
          </button>
          <button className="btn btn-ghost btn-sm" onClick={exportExcel}>
            Excel
          </button>
          <button className="btn btn-ghost btn-sm" onClick={exportBilling} title="Resumen para emitir el CFDI (el sistema no timbra)">
            Resumen para facturar
          </button>
        </div>
      </div>
      <ErrorNote text={blocksQ.error || feesError} />

      <div className="tt-stats">
        <Stat label="Ingreso del mes" value={money(income)} sub="igualas + extras" />
        <Stat label="Costo de horas aprobadas" value={money(cost)} sub={`${fmtHM(approved.reduce((s, b) => s + b.minutes, 0))} aprobadas`} />
        <Stat label="Margen" value={money(income - cost)} tone={income - cost < 0 ? 'bad' : 'ok'} sub={income ? `${Math.round(((income - cost) / income) * 100)}%` : ''} />
        <Stat label="Clientes con margen negativo" value={negative.length} tone={negative.length ? 'bad' : undefined} />
      </div>

      {(noFee.length > 0 || missingCost > 0 || notApproved > 0) && (
        <div className="alert alert-info">
          {noFee.length > 0 && <div>⚠ {noFee.length} cliente(s) con horas y sin iguala registrada: {noFee.map((r) => r.clientName).join(', ')}.</div>}
          {missingCost > 0 && <div>⚠ {fmtHM(missingCost)} aprobadas sin costo: falta el costo por hora del nivel o el nivel del colaborador.</div>}
          {notApproved > 0 && <div>ℹ {fmtHM(notApproved)} del mes todavía no están aprobadas y no cuentan en el margen.</div>}
        </div>
      )}

      <div className="tabs">
        {(
          [
            ['clients', 'Por cliente'],
            ['process', 'Por servicio'],
            ['orders', 'Planeado vs real'],
            ['extras', `Extras por cobrar (${extras.length})`],
          ] as [Tab, string][]
        ).map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>

      {tab === 'clients' && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th className="num">Iguala</th>
              <th className="num">Extras</th>
              <th className="num">Costo</th>
              <th className="num">Margen</th>
              <th className="num">%</th>
              <th className="num">Horas</th>
              <th className="num">Iguala sugerida</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const sug = suggested.get(r.clientId) ?? null
              return (
                <tr key={r.clientId}>
                  <td>
                    <strong>{r.clientName}</strong>
                    <div>
                      {r.fee === null && <span className="pill tt-warn">Sin iguala</span>} {r.missingCostMinutes > 0 && <span className="pill tt-warn">Horas sin costo</span>}{' '}
                      {r.missingExtraRate && <span className="pill tt-warn">Extras sin tarifa</span>}
                    </div>
                  </td>
                  <td className="num">{r.fee === null ? '—' : money(r.fee)}</td>
                  <td className="num">{money(r.extras)}</td>
                  <td className="num">{money(r.cost)}</td>
                  <td className={`num ${r.margin < 0 ? 'tt-neg' : 'tt-pos'}`}>{money(r.margin)}</td>
                  <td className="num">{r.marginPct === null ? '—' : `${r.marginPct}%`}</td>
                  <td className="num">{fmtHM(r.minutes)}</td>
                  <td className="num" title="Costo estándar de las obligaciones del paquete en el mes × (1 + 35%) (RF-COB-03). No incluye órdenes ad hoc ni extras.">
                    {sug === null ? '—' : <span className={r.fee !== null && sug > r.fee ? 'tt-neg' : ''}>{money(sug)}</span>}
                  </td>
                  <td>
                    <button className="chip-btn" disabled={!r.minutes} onClick={() => setEvidenceClient(r.clientId)}>
                      Evidencia
                    </button>
                  </td>
                </tr>
              )
            })}
            {!rows.length && (
              <tr>
                <td colSpan={9} className="muted">
                  Sin horas aprobadas ni igualas registradas en {fmtMonth(month)}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}

      {tab === 'process' && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Servicio</th>
              <th className="num">Horas aprobadas</th>
              <th className="num">Costo</th>
              <th style={{ width: '40%' }} />
            </tr>
          </thead>
          <tbody>
            {byProcess.map((p) => (
              <tr key={p.process}>
                <td>{PROCESS_LABEL[p.process]}</td>
                <td className="num">{fmtHM(p.minutes)}</td>
                <td className="num">{money(p.cost)}</td>
                <td>
                  <div className="tt-bar">
                    <span style={{ width: `${Math.round((p.minutes / Math.max(...byProcess.map((x) => x.minutes))) * 100)}%` }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {tab === 'orders' && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Orden</th>
              <th>Cliente</th>
              <th>Responsable</th>
              <th className="num">Estándar</th>
              <th className="num">Real</th>
              <th className="num">Desviación</th>
            </tr>
          </thead>
          <tbody>
            {planned.map(({ order, realHours, deviationPct }) => (
              <tr key={order.id}>
                <td>{order.name}</td>
                <td>{byId.get(order.clientId)?.name}</td>
                <td>{users.find((u) => u.id === order.assignedUserId)?.name ?? '—'}</td>
                <td className="num">{order.standardHours} h</td>
                <td className="num">{realHours} h</td>
                <td className={`num ${deviationPct !== null && deviationPct > 0 ? 'tt-neg' : ''}`}>{deviationPct === null ? '—' : `${deviationPct > 0 ? '+' : ''}${deviationPct}%`}</td>
              </tr>
            ))}
            {!planned.length && (
              <tr>
                <td colSpan={6} className="muted">
                  {monthOrders.length
                    ? `Ninguna orden de ${fmtMonth(month)} está asignada ni tiene horas confirmadas o aprobadas.`
                    : `No hay órdenes en ${fmtMonth(month)}. Se generan en Planeación con «Generar órdenes».`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}

      {tab === 'extras' && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Cliente</th>
              <th>Proceso</th>
              <th>Detalle</th>
              <th className="num">Horas</th>
            </tr>
          </thead>
          <tbody>
            {extras.map((b) => (
              <tr key={b.id}>
                <td>{fmtDay(b.date)}</td>
                <td>{byId.get(b.clientId)?.name}</td>
                <td>{PROCESS_LABEL[b.process]}</td>
                <td>
                  {b.note || b.tools[0]?.title}
                  {b.isRework && <div className="muted">Retrabajo: {b.reworkCause}</div>}
                </td>
                <td className="num">{fmtHM(b.minutes)}</td>
              </tr>
            ))}
            {!extras.length && (
              <tr>
                <td colSpan={5} className="muted">
                  No hay servicios extraordinarios aprobados este mes. El contador los marca en su bandeja con «Retrabajo / extra».
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  )
}
