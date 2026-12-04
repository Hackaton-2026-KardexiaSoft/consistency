import React from 'react'
import { ProfitabilityReport } from './profitability'
import { formatClock, formatHours, formatMoney } from '../../services/billing'
import { TriangleAlert } from 'lucide-react'

const pct = (n: number | null) => (n === null ? '—' : `${n.toFixed(1)} %`)

interface Props {
  report: ProfitabilityReport
  clientName: (id: string) => string
  userName: (id: string) => string
}

// HU-50 (costo operativo) y HU-51 (margen de utilidad por cliente y periodo).
export default function ProfitabilityView({ report, clientName, userName }: Props) {
  const { employees, clients, totals } = report

  if (employees.length === 0) return <p className="text-[0.85rem] text-muted">Sin registros de tiempo para estos filtros.</p>

  return (
    <>
      <dl className="m-0 mb-5 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        <div className="grid gap-1 rounded-lg bg-canvas px-4 py-3"><dt className="text-[0.66rem] font-semibold tracking-[0.07em] text-muted uppercase">Ingreso estimado</dt><dd className="m-0 font-mono text-xl font-medium">{formatMoney(totals.revenue)}</dd></div>
        <div className="grid gap-1 rounded-lg bg-canvas px-4 py-3"><dt className="text-[0.66rem] font-semibold tracking-[0.07em] text-muted uppercase">Costo operativo</dt><dd className="m-0 font-mono text-xl font-medium">{formatMoney(totals.cost)}</dd><dd className="m-0 text-xs text-muted">{formatHours(totals.seconds)} trabajadas</dd></div>
        <div className="grid gap-1 rounded-lg bg-ink px-4 py-3 text-white"><dt className="text-[0.66rem] font-semibold tracking-[0.07em] text-brass uppercase">Utilidad</dt><dd className={`m-0 font-mono text-xl font-medium ${totals.profit < 0 ? 'text-[#F3A6A0]' : ''}`}>{formatMoney(totals.profit)}</dd><dd className="m-0 text-xs text-nav-text">Margen <span className="font-mono">{pct(totals.marginPct)}</span></dd></div>
      </dl>

      {!totals.complete && (
        <p className="alert alert-warning flex items-start gap-2" role="status">
          <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>Faltan tarifas o costos por hora para algunas horas: no suman al ingreso o al costo, así que los números de las filas marcadas están incompletos.</span>
        </p>
      )}

      <h3 className="mt-0 mb-2 text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Margen de utilidad por cliente</h3>
      <div className="min-w-0 overflow-x-auto print:overflow-visible">
        <table className="report-table">
          <thead><tr><th>Cliente</th><th className="num">Horas</th><th className="num">Ingreso</th><th className="num">Costo</th><th className="num">Utilidad</th><th className="num">Margen</th></tr></thead>
          <tbody>
            {clients.map((c) => (
              <tr key={c.clientId}>
                <td>
                  {clientName(c.clientId)}
                  {c.unpricedSeconds > 0 && <><br /><small className="overdue">Sin tarifa en {formatHours(c.unpricedSeconds)}</small></>}
                  {c.uncostedSeconds > 0 && <><br /><small className="overdue">Sin costo por hora en {formatHours(c.uncostedSeconds)}</small></>}
                </td>
                <td className="num">{formatClock(c.seconds)}</td>
                <td className="num">{formatMoney(c.revenue)}</td>
                <td className="num">{formatMoney(c.cost)}</td>
                <td className={'num' + (c.profit < 0 ? ' overdue' : '')}>{formatMoney(c.profit)}</td>
                <td className={'num' + (c.marginPct !== null && c.marginPct < 0 ? ' overdue' : '')}>{pct(c.marginPct)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="[&>th]:border-0 [&>th]:border-t-[3px] [&>th]:border-double [&>th]:border-ink [&>th]:text-[0.85rem] [&>th]:tracking-normal [&>th]:text-ink [&>th]:normal-case"><th>Total</th><th className="num">{formatClock(totals.seconds)}</th><th className="num">{formatMoney(totals.revenue)}</th><th className="num">{formatMoney(totals.cost)}</th><th className="num">{formatMoney(totals.profit)}</th><th className="num">{pct(totals.marginPct)}</th></tr>
          </tfoot>
        </table>
      </div>

      <h3 className="mt-6 mb-2 text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Costo operativo por colaborador</h3>
      <div className="min-w-0 overflow-x-auto print:overflow-visible">
        <table className="report-table">
          <thead><tr><th>Colaborador</th><th className="num">Horas</th><th className="num">Costo por hora</th><th className="num">Costo operativo</th></tr></thead>
          <tbody>
            {employees.map((e) => (
              <tr key={e.userId}>
                <td>{userName(e.userId)}</td>
                <td className="num">{formatClock(e.seconds)}</td>
                <td className="num">{e.hourlyCost === null ? <span className="overdue">Sin definir</span> : formatMoney(e.hourlyCost)}</td>
                <td className="num">{formatMoney(e.operatingCost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-xs text-muted">
        Ingreso = horas × tarifa vigente del cliente en la fecha trabajada. Costo = horas × costo por hora del colaborador.
        Margen = utilidad ÷ ingreso.
      </p>
    </>
  )
}
