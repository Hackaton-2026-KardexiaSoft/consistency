import { Link } from 'react-router-dom'
import type { Client, Obligation } from '../../models'
import { MONTH_NAMES } from '../../services/period'
import type { SemaphoreSettings } from '../calendar/semaphoreSettings'
import { ToneCell } from '../../components/StatusBadge'
import { TONE_STYLE } from '../../components/statusTone'
import { obligationTone, type ObligationTone } from './obligationTone'

const URGENCY: Record<ObligationTone, number> = { late: 3, soon: 2, progress: 1, done: 0 }

function shortDue(value: string) {
  const [, m, d] = value.split('-')
  return `${d} ${(MONTH_NAMES[Number(m) - 1] ?? '').slice(0, 3).toUpperCase()}`
}

/**
 * Vista matriz: una fila por cliente y una columna por tipo de obligación.
 * Cada celda muestra el estado más urgente de esa obligación para el cliente.
 */
export function ObligationMatrix({ obligations, clients, settings, today, linkFor }: {
  obligations: Obligation[]
  clients: Client[]
  settings: SemaphoreSettings
  today: string
  linkFor: (o: Obligation) => string
}) {
  const names = new Map<string, { label: string; count: number; due: string }>()
  for (const o of obligations) {
    const key = o.name.trim().toLowerCase()
    const prev = names.get(key)
    names.set(key, {
      label: prev?.label ?? o.name.trim(),
      count: (prev?.count ?? 0) + 1,
      due: !prev || o.dueDate < prev.due ? o.dueDate : prev.due,
    })
  }
  const columns = [...names.entries()]
    .sort(([, a], [, b]) => b.count - a.count || a.due.localeCompare(b.due))
    .map(([key, v]) => ({ key, ...v }))

  const clientIds = [...new Set(obligations.map(o => o.clientId))]
  const rows = clientIds
    .map(id => {
      const client = clients.find(c => c.id === id)
      const own = obligations.filter(o => o.clientId === id)
      const cells = columns.map(col => {
        const matches = own.filter(o => o.name.trim().toLowerCase() === col.key)
        if (!matches.length) return null
        const pick = matches
          .map(o => ({ o, tone: obligationTone(o, settings, today) }))
          .sort((a, b) => URGENCY[b.tone] - URGENCY[a.tone] || a.o.dueDate.localeCompare(b.o.dueDate))[0]
        return { ...pick, total: matches.length }
      })
      const done = own.filter(o => o.status === 'DONE').length
      return {
        id,
        name: client?.name ?? 'Cliente por identificar',
        regime: client?.taxRegime,
        cells,
        pct: own.length ? Math.round((done / own.length) * 100) : 0,
      }
    })
    .sort((a, b) => a.pct - b.pct || a.name.localeCompare(b.name))

  const columnPct = columns.map(col => {
    const all = obligations.filter(o => o.name.trim().toLowerCase() === col.key)
    return all.length ? Math.round((all.filter(o => o.status === 'DONE').length / all.length) * 100) : 0
  })
  const overall = obligations.length
    ? Math.round((obligations.filter(o => o.status === 'DONE').length / obligations.length) * 100)
    : 0

  if (!obligations.length) {
    return <p className="card m-0 text-sm text-muted">No hay obligaciones fiscales con estos filtros.</p>
  }

  const th = 'border-0 border-b border-solid border-border px-3 py-2.5 text-[0.68rem] font-semibold tracking-[0.07em] text-muted uppercase'
  const td = 'border-0 border-b border-solid border-subtle px-2 py-2'

  return (
    <div className="card overflow-x-auto p-0">
      <table className="w-full border-collapse text-sm" style={{ minWidth: `${300 + columns.length * 96}px` }}>
        <caption className="sr-only">Matriz de cumplimiento por cliente y obligación fiscal</caption>
        <thead>
          <tr>
            <th scope="col" className={`${th} min-w-[240px] pl-5 text-left`}>Cliente</th>
            {columns.map(col => (
              <th key={col.key} scope="col" className={`${th} text-center normal-case tracking-normal`}>
                <span className="grid justify-items-center gap-0.5">
                  <span className="max-w-[9rem] text-[0.72rem] leading-tight">{col.label}</span>
                  <span className="font-mono text-[0.68rem] font-normal text-brass-ink">{shortDue(col.due)}</span>
                </span>
              </th>
            ))}
            <th scope="col" className={`${th} pr-5 text-right`}>Avance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id} className="hover:bg-canvas">
              <th scope="row" className={`${td} pl-5 text-left font-normal`}>
                <span className="grid gap-0.5">
                  <span className="font-semibold">{row.name}</span>
                  {row.regime && <span className="font-mono text-xs text-muted">{row.regime}</span>}
                </span>
              </th>
              {row.cells.map((cell, i) => (
                <td key={columns[i].key} className={`${td} text-center`}>
                  {cell ? (
                    <Link
                      to={linkFor(cell.o)}
                      className="inline-grid rounded-md no-underline outline-offset-2 hover:opacity-85"
                      aria-label={`${columns[i].label}, ${row.name}: ${TONE_STYLE[cell.tone].label}${cell.total > 1 ? ` (${cell.total} registros)` : ''}`}
                    >
                      <ToneCell tone={cell.tone} decorative />
                    </Link>
                  ) : <ToneCell />}
                </td>
              ))}
              <td className={`${td} pr-5`}>
                <span className="flex items-center justify-end gap-2">
                  <span aria-hidden="true" className="h-1.5 w-[70px] overflow-hidden rounded-sm bg-subtle">
                    <span className={`block h-full ${row.pct === 100 ? 'bg-success' : 'bg-action'}`} style={{ width: `${row.pct}%` }} />
                  </span>
                  <span className="w-10 text-right font-mono text-[0.8rem]">{row.pct}%</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="px-3 py-3 pl-5 text-left text-sm font-semibold">Cumplimiento por obligación</th>
            {columnPct.map((p, i) => <td key={columns[i].key} className="px-2 py-3 text-center font-mono text-[0.8rem] font-semibold">{p}%</td>)}
            <td className="px-3 py-3 pr-5 text-right font-mono font-semibold">{overall}%</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
