import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { timeEntriesService } from '../timeTracker/timeTrackerService'
import { projectsService } from '../projects/projectsService'
import { tasksService } from '../tasks/tasksService'
import { groupHours } from '../timeTracker/timeHistory'
import { clientsService } from '../clients/clientsService'
import { obligationsService } from '../obligations/obligationsService'
import { clientRatesService, userCostsService } from '../billing/ratesService'
import ProfitabilityView from './ProfitabilityView'
import { buildProfitability } from './profitability'
import { useAuth } from '../../hooks/useAuth'
import { can } from '../../services/permissions'
import { Cell, FMT_HOURS, FMT_MONEY, FMT_PCT, ReportData, downloadCsv, downloadXlsx } from '../../services/exportReport'
import { usersService } from '../users/usersService'
import type { createFirestoreService } from '../../services/firestoreService'
import { estimatedCharge, unpricedSeconds, formatClock, formatMoney } from '../../services/billing'
import { currentMonthValue, monthLabel, monthOptions, monthRange } from '../../services/period'
import { AppUser, Client, ClientRate, UserCost, Obligation, ObligationStatus, Project, Task, TimeEntry } from '../../models'
import { activitySection, indexById, missingFields, obligationActivity, obligationStatus as OBLIGATION_STATUS, reportedTime, selectActivities, timeActivity } from './activityDetail'
import ReportActivities from './ReportActivities'
import ReportPrintout from './ReportPrintout'
import { BarChart3, ChevronRight, FileSpreadsheet, FileText, ListChecks, Printer, RotateCw, UsersRound, type LucideIcon } from 'lucide-react'
import { Field } from '../../components/ui'

type ReportType = 'CLIENT_HOURS' | 'EMPLOYEE_HOURS' | 'OBLIGATIONS' | 'PROFITABILITY'

const TYPE_LABEL: Record<ReportType, string> = {
  CLIENT_HOURS: 'Horas por cliente',
  EMPLOYEE_HOURS: 'Horas por empleado',
  OBLIGATIONS: 'Obligaciones',
  PROFITABILITY: 'Rentabilidad',
}
const TYPE_ICON: Record<ReportType, LucideIcon> = {
  CLIENT_HOURS: UsersRound,
  EMPLOYEE_HOURS: BarChart3,
  OBLIGATIONS: ListChecks,
  PROFITABILITY: FileSpreadsheet,
}
type Source = 'entries' | 'clients' | 'users' | 'projects' | 'tasks' | 'obligations' | 'rates' | 'costs'

const round2 = (n: number) => Math.round(n * 100) / 100

export default function ReportsPage() {
  const { profile } = useAuth()
  const canProfit = can(profile?.role, 'profitability.view') // depende del costo por hora: solo Admin/Superusuario
  const [users, setUsers] = useState<AppUser[]>([])
  const [sources, setSources] = useState<Partial<Record<Source, 'ready' | 'error'>>>({})
  const [retry, setRetry] = useState(0)
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [obligations, setObligations] = useState<Obligation[]>([])
  const [rates, setRates] = useState<ClientRate[]>([])
  const [costs, setCosts] = useState<UserCost[]>([])
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const printLogo = useRef<HTMLImageElement>(null)

  const [type, setType] = useState<ReportType>('CLIENT_HOURS')
  const [period, setPeriod] = useState(currentMonthValue())
  const [clientId, setClientId] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [withCharge, setWithCharge] = useState(false)
  const [obligationStatusFilter, setObligationStatusFilter] =
    useState<ObligationStatus | ''>('')

  useEffect(() => {
    setSources({})
    if (!can(profile?.role, 'reports.view')) return
    let active = true
    function callbacks<T>(key: Source, set: (values: T[]) => void) {
      const mark = (state: 'ready' | 'error') => setSources(old => old[key] === state ? old : { ...old, [key]: state })
      return [(values: T[]) => { if (active) { set(values); mark('ready') } }, () => { if (active) mark('error') }] as const
    }
    function watch<T extends { id: string }>(key: Source, service: ReturnType<typeof createFirestoreService<T>>, set: (values: T[]) => void) {
      const [next, failed] = callbacks(key, set)
      return service.subscribe(next, [], failed)
    }
    const stops = [watch('entries', timeEntriesService, setEntries), watch('clients', clientsService, setClients),
      watch('users', usersService, setUsers), watch('obligations', obligationsService, setObligations),
      watch('projects', projectsService, setProjects), watch('tasks', tasksService, setTasks), watch('rates', clientRatesService, setRates)]
    if (canProfit) stops.push(userCostsService.subscribe(...callbacks('costs', setCosts)))
    return () => { active = false; stops.forEach(stop => stop()) }
  }, [profile?.id, profile?.role, canProfit, retry])

  const directory = useMemo(() => ({ clients: indexById(clients), users: indexById(users),
    projects: indexById(projects), tasks: indexById(tasks) }), [clients, users, projects, tasks])
  const times = useMemo(() => entries.filter(e => e.status === 'STOPPED').map(entry => {
    const record = timeActivity(entry, directory)
    return { record, entry: reportedTime(entry, record) }
  }), [entries, directory])
  const duties = useMemo(() => obligations.map(obligation => ({ obligation, record: obligationActivity(obligation, directory) })),
    [obligations, directory])
  const selectedTimes = useMemo(() => selectActivities(times, clientId, employeeId, monthRange(period)),
    [times, clientId, employeeId, period])
  const selectedDuties = useMemo(() => selectActivities(
    duties.filter(({ obligation }) => !obligationStatusFilter || obligation.status === obligationStatusFilter),
    clientId, employeeId, monthRange(period)), [duties, obligationStatusFilter, clientId, employeeId, period])
  const filtered = useMemo(() => selectedTimes.dated.map(({ entry }) => entry), [selectedTimes])
  const isObligations = type === 'OBLIGATIONS'
  const selected = isObligations ? selectedDuties : selectedTimes
  const { undated } = selected
  const records = useMemo(() => selected.dated.map(item => item.record), [selected])
  const obligationRows = selectedDuties.dated.map(({ obligation, record }) => ({ ...obligation, clientId: record.detail.clientId, dueDate: record.detail.date }))
  const statusCounts = { PENDING: 0, IN_PROGRESS: 0, DONE: 0, OVERDUE: 0 }
  for (const row of obligationRows) statusCounts[row.status]++
  const { clientNames, userNames } = useMemo(() => {
    const clientNames = new Map(clients.map(c => [c.id, c.name]))
    const userNames = new Map(users.map(u => [u.id, u.name]))
    for (const { record: { detail } } of [...times, ...duties]) {
      if (!clientNames.get(detail.clientId) && detail.clientName) clientNames.set(detail.clientId, detail.clientName)
      if (!userNames.get(detail.userId) && detail.responsibleName) userNames.set(detail.userId, detail.responsibleName)
    }
    return { clientNames, userNames }
  }, [clients, users, times, duties])
  const clientName = (id: string) => clientNames.get(id) || 'Sin nombre de cliente'
  const userName = (id: string) => userNames.get(id) || 'Sin nombre de responsable'

  const rows = useMemo(() => {
    if (type !== 'CLIENT_HOURS' && type !== 'EMPLOYEE_HOURS') return []
    const keyOf = (e: TimeEntry) => (type === 'CLIENT_HOURS' ? e.clientId : e.userId)
    const groups = new Map<string, TimeEntry[]>()
    for (const entry of filtered) {
      const key = keyOf(entry)
      const list = groups.get(key)
      if (list) list.push(entry)
      else groups.set(key, [entry])
    }
    return [...groups.entries()]
      .map(([key, list]) => ({
        key,
        name: type === 'CLIENT_HOURS' ? clientName(key) : userName(key),
        seconds: list.reduce((s, e) => s + e.duration, 0),
        charge: withCharge ? estimatedCharge(list, rates) : 0,
        detail: groupHours(list, [type === 'CLIENT_HOURS' ? 'userId' : 'clientId', 'projectId', 'taskId', 'description']),
      }))
      .sort((a, b) => b.seconds - a.seconds)
  }, [filtered, type, clientNames, userNames, rates, withCharge]) // eslint-disable-line react-hooks/exhaustive-deps

  const maxSeconds = Math.max(1, ...rows.map((r) => r.seconds))
  const totalSeconds = rows.reduce((s, r) => s + r.seconds, 0)
  const totalCharge = rows.reduce((s, r) => s + r.charge, 0)
  const unpriced = withCharge ? unpricedSeconds(filtered, rates) : 0
  const isProfit = type === 'PROFITABILITY'
  const isHours = type === 'CLIENT_HOURS' || type === 'EMPLOYEE_HOURS'
  const profitability = useMemo(() => (isProfit ? buildProfitability(filtered, rates, costs) : null), [isProfit, filtered, rates, costs])
  const required: Source[] = isObligations ? ['clients', 'users', 'obligations'] : ['clients', 'users', 'entries', 'tasks', 'projects']
  if (isProfit || (isHours && withCharge)) required.push('rates')
  if (isProfit) required.push('costs')
  const loadFailed = required.some(key => sources[key] === 'error')
  const loading = required.some(key => !sources[key])
  const incomplete = records.filter(row => missingFields(row.detail).length > 0).length
  const blocked = loadFailed || loading || incomplete > 0 || undated.length > 0 || !records.length || (isProfit && !canProfit)

  // HU-47: arma el reporte con los mismos filtros que se ven en pantalla.
  const buildSummary = (print = false): ReportData => {
    const hours = (seconds: number) => print ? formatClock(seconds) : round2(seconds / 3600)
    const filters: [string, string][] = [
      ['Periodo', monthLabel(period)],
      ['Cliente', clientId ? clientName(clientId) : 'Todos'],
      ['Empleado', employeeId ? userName(employeeId) : 'Todos'],
    ]
    const base = { title: TYPE_LABEL[type], generatedAt: new Date() }

    if (type === 'OBLIGATIONS') {
      filters.push(['Estado de obligación', obligationStatusFilter ? OBLIGATION_STATUS[obligationStatusFilter] : 'Todos'])
      return {
        ...base, filters,
        sections: [...(print ? [{
          title: 'Estado de las obligaciones',
          headers: ['Pendientes', 'En progreso', 'Cumplidas', 'Vencidas', 'Total'],
          rows: [[statusCounts.PENDING, statusCounts.IN_PROGRESS, statusCounts.DONE, statusCounts.OVERDUE, obligationRows.length]],
        }] : []), {
          title: print ? 'Obligaciones del periodo' : undefined,
          headers: ['Obligación', 'Cliente', 'Responsable', 'Fecha límite', 'Estado'],
          rows: obligationRows.map((o) => [o.name, clientName(o.clientId), userName(o.assignedUserId), o.dueDate, OBLIGATION_STATUS[o.status]]),
        }],
      }
    }

    if (isProfit && profitability) {
      const { employees, clients: cl, totals } = profitability
      if (!totals.complete) filters.push(['Nota', 'Hay horas sin tarifa o sin costo por hora; las filas con observaciones están incompletas.'])
      return {
        ...base, filters,
        sections: [
          {
            title: 'Margen de utilidad por cliente',
            headers: ['Cliente', 'Horas', 'Ingreso (MXN)', 'Costo (MXN)', 'Utilidad (MXN)', 'Margen (%)', 'Observaciones'],
            numFmts: [undefined, FMT_HOURS, FMT_MONEY, FMT_MONEY, FMT_MONEY, FMT_PCT],
            rows: [
              ...cl.map((c): Cell[] => [
                clientName(c.clientId), hours(c.seconds), round2(c.revenue), round2(c.cost), round2(c.profit),
                c.marginPct === null ? null : round2(c.marginPct),
                [c.unpricedSeconds > 0 ? `Sin tarifa en ${round2(c.unpricedSeconds / 3600)} h` : '', c.uncostedSeconds > 0 ? `Sin costo por hora en ${round2(c.uncostedSeconds / 3600)} h` : ''].filter(Boolean).join('; '),
              ]),
              ['Total', hours(totals.seconds), round2(totals.revenue), round2(totals.cost), round2(totals.profit), totals.marginPct === null ? null : round2(totals.marginPct), ''],
            ],
          },
          {
            title: 'Costo operativo por colaborador',
            headers: ['Colaborador', 'Horas', 'Costo por hora (MXN)', 'Costo operativo (MXN)'],
            numFmts: [undefined, FMT_HOURS, FMT_MONEY, FMT_MONEY],
            rows: employees.map((e): Cell[] => [userName(e.userId), hours(e.seconds), e.hourlyCost, round2(e.operatingCost)]),
          },
        ],
      }
    }

    filters.push(['Incluye cobro estimado', withCharge ? 'Sí' : 'No'])
    if (withCharge && unpriced > 0) filters.push(['Nota', `${round2(unpriced / 3600)} h sin tarifa definida no se incluyen en el cobro.`])
    return {
      ...base, filters,
      sections: [{
        headers: [type === 'CLIENT_HOURS' ? 'Cliente' : 'Empleado', 'Horas', ...(withCharge ? ['Cobro estimado (MXN)'] : [])],
        numFmts: [undefined, FMT_HOURS, FMT_MONEY],
        rows: [
          ...rows.map((r): Cell[] => [r.name, hours(r.seconds), ...(withCharge ? [round2(r.charge)] : [])]),
          ['Total', hours(totalSeconds), ...(withCharge ? [round2(totalCharge)] : [])],
        ],
      }],
    }
  }

  const handleExport = async (format: 'csv' | 'xlsx') => {
    if (blocked || exporting) return
    setExportError('')
    setExporting(true)
    try {
      const summary = buildSummary()
      const detail = activitySection(isObligations ? 'obligations' : 'timeEntries', records)
      const data = { ...summary, sections: [...summary.sections, detail] }
      if (format === 'csv') downloadCsv(data)
      else await downloadXlsx(data)
    } catch (err) {
      console.error('Error al exportar el reporte:', err)
      setExportError('No se pudo generar el archivo. Inténtalo de nuevo.')
    } finally {
      setExporting(false)
    }
  }

  const handlePrint = async () => {
    if (blocked || !printLogo.current) return
    setExportError('')
    try {
      await printLogo.current.decode()
      window.print()
    } catch {
      setExportError('No se pudo cargar el logotipo para imprimir. Vuelve a intentarlo.')
    }
  }

  return (
    <div className="min-w-0">
      <ReportPrintout report={blocked ? null : buildSummary(true)} records={records} issuer={profile?.name} logoRef={printLogo} />
      <PageHeader eyebrow="Análisis" title="Reportes" description="Configura el reporte, revisa la vista previa y expórtalo a PDF, CSV o Excel." />

      <section aria-label="Configuración del reporte" className="mb-6 grid overflow-hidden rounded-[10px] border border-solid border-border bg-surface lg:grid-cols-[1.1fr_1.6fr_1fr] print:hidden">
        <fieldset className="m-0 grid content-start gap-3 border-0 p-5">
          <legend className="contents"><span className="flex items-center gap-2 text-sm font-semibold"><span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-ink font-mono text-xs text-white">1</span>Tipo de reporte</span></legend>
          <div className="grid grid-cols-2 gap-2">
            {(Object.entries(TYPE_LABEL) as [ReportType, string][]).filter(([k]) => k !== 'PROFITABILITY' || canProfit).map(([k, v]) => {
              const Icon = TYPE_ICON[k]
              return (
                <button key={k} type="button" aria-pressed={type === k} onClick={() => setType(k)}
                  className={`grid min-h-[72px] cursor-pointer content-center justify-items-start gap-1.5 rounded-lg border border-solid px-3 py-2.5 text-left text-[0.82rem] font-semibold ${type === k ? 'border-ink bg-ink text-white' : 'border-border bg-surface text-ink hover:border-control'}`}>
                  <Icon size={17} strokeWidth={1.75} aria-hidden="true" className={type === k ? 'text-brass' : 'text-muted'} />{v}
                </button>
              )
            })}
          </div>
        </fieldset>

        <fieldset className="m-0 grid content-start gap-3 border-0 border-solid border-border p-5 max-lg:border-t lg:border-l">
          <legend className="contents"><span className="flex items-center gap-2 text-sm font-semibold"><span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-ink font-mono text-xs text-white">2</span>Filtros</span></legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Periodo">
              <select id="report-period" className="field w-full" value={period} onChange={(e) => setPeriod(e.target.value)}>
                {monthOptions().map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </Field>
            <Field label="Cliente">
              <select id="report-client" className="field w-full" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">Todos</option>
                {Array.from(clientNames, ([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </Field>
            <Field label="Empleado">
              <select id="report-employee" className="field w-full" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">Todos</option>
                {Array.from(userNames, ([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </Field>
            {type === 'OBLIGATIONS' && (
              <Field label="Estado de obligación">
                <select id="report-obligation-status" className="field w-full" value={obligationStatusFilter} onChange={(e) => setObligationStatusFilter(e.target.value as ObligationStatus | '')}>
                  <option value="">Todos</option>
                  {Object.entries(OBLIGATION_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
            )}
            {isHours && (
              <label className="inline-flex min-h-10 items-center gap-2 self-end text-sm">
                <input type="checkbox" className="size-4" checked={withCharge} onChange={(e) => setWithCharge(e.target.checked)} />
                Incluir cobro estimado
              </label>
            )}
          </div>
        </fieldset>

        <div className="grid content-start gap-3 border-0 border-solid border-border bg-canvas/60 p-5 max-lg:border-t lg:border-l">
          <span className="flex items-center gap-2 text-sm font-semibold"><span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-ink font-mono text-xs text-white">3</span>Exportar</span>
          <button className="btn w-full" disabled={blocked} onClick={handlePrint}><Printer size={16} aria-hidden="true" /> Generar PDF</button>
          <div className="flex gap-2">
            <button className="btn btn-ghost flex-1" disabled={blocked || exporting} onClick={() => handleExport('csv')}><FileText size={15} aria-hidden="true" /> CSV</button>
            <button className="btn btn-ghost flex-1" disabled={blocked || exporting} onClick={() => handleExport('xlsx')}><FileSpreadsheet size={15} aria-hidden="true" /> Excel</button>
          </div>
          {exportError && <p role="alert" className="alert alert-error m-0">{exportError}</p>}
          {loadFailed ? <p role="alert" className="alert alert-error m-0 flex flex-wrap items-center gap-2">No se pudieron cargar los datos. <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRetry(n => n + 1)}><RotateCw size={14} aria-hidden="true" /> Reintentar</button></p>
            : loading ? <p role="status" className="m-0 text-sm text-muted">Cargando los datos del reporte…</p>
            : <>
              {incomplete > 0 && <p role="status" className="alert alert-warning m-0">Registros por completar: <span className="font-mono font-semibold">{incomplete}</span>. Abre «Completar detalle» antes de exportar.</p>}
              {undated.length > 0 && <p role="status" className="alert alert-warning m-0">Hay <span className="font-mono font-semibold">{undated.length}</span> registro(s) sin fecha.</p>}
              {!records.length && !undated.length && <p className="m-0 text-sm text-muted">No hay registros para exportar con estos filtros.</p>}
            </>}
          <p className="m-0 text-xs text-muted">El PDF abre el cuadro de impresión: elige «Guardar como PDF».</p>
        </div>
      </section>

      <div className="mx-auto max-w-[980px] print:max-w-none">
        <section aria-label="Vista previa del reporte" className="min-w-0 rounded-[10px] border border-solid border-border bg-surface shadow-[0_6px_20px_rgba(20,28,46,0.05)] print:border-0 print:shadow-none">
          <header className="grid gap-1 border-0 border-b-2 border-solid border-ink px-10 pt-10 pb-6">
            <p className="m-0 flex items-center justify-between gap-3 text-[0.68rem] font-semibold tracking-[0.12em] text-muted uppercase"><span>Siscount · Despacho contable</span><span className="font-mono tracking-normal normal-case">Vista previa</span></p>
            <h2 className="m-0 text-[1.6rem]">{TYPE_LABEL[type]}</h2>
            <p className="m-0 text-sm text-muted">
              <span className="font-mono text-ink">{monthLabel(period)}</span> · {clientId ? clientName(clientId) : 'Todos los clientes'} · {employeeId ? userName(employeeId) : 'Todos los empleados'}
            </p>
            <p className="m-0 font-mono text-xs text-muted">Generado el {new Date().toLocaleDateString('es-MX', { day: '2-digit', month: 'long', year: 'numeric' })}</p>
          </header>
          <div className="px-10 py-8 [&_h3]:m-0">

            {loading || loadFailed || (isProfit && !canProfit) ? null : isProfit ? (
              profitability && <ProfitabilityView report={profitability} clientName={clientName} userName={userName} />
            ) : isHours ? (
              <>
                {rows.length === 0 && <p className="text-sm text-muted">Sin registros para estos filtros.</p>}
                {rows.length > 0 && (
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="text-left text-[0.68rem] tracking-[0.07em] text-muted uppercase">
                        <th className="border-0 border-b border-solid border-border py-2 font-semibold">{type === 'CLIENT_HOURS' ? 'Cliente' : 'Empleado'}</th>
                        <th className="w-[34%] border-0 border-b border-solid border-border py-2 font-semibold"><span className="sr-only">Proporción</span></th>
                        <th className="border-0 border-b border-solid border-border py-2 text-right font-semibold">Horas</th>
                        {withCharge && <th className="border-0 border-b border-solid border-border py-2 text-right font-semibold">Cobro (MXN)</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.key}>
                          <td className="border-0 border-b border-solid border-subtle py-2.5 pr-3">{r.name}</td>
                          <td className="border-0 border-b border-solid border-subtle py-2.5 pr-3"><div aria-hidden="true" className="bar-track h-2"><div className="bar-fill" style={{ width: `${(r.seconds / maxSeconds) * 100}%` }} /></div></td>
                          <td className="border-0 border-b border-solid border-subtle py-2.5 text-right font-mono">{formatClock(r.seconds)}</td>
                          {withCharge && <td className="border-0 border-b border-solid border-subtle py-2.5 pl-4 text-right font-mono">{formatMoney(r.charge)}</td>}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="font-semibold">
                        <td className="border-0 border-t-[3px] border-double border-ink py-3" colSpan={2}>Total</td>
                        <td className="border-0 border-t-[3px] border-double border-ink py-3 text-right font-mono">{formatClock(totalSeconds)}</td>
                        {withCharge && <td className="border-0 border-t-[3px] border-double border-ink py-3 pl-4 text-right font-mono">{formatMoney(totalCharge)}</td>}
                      </tr>
                    </tfoot>
                  </table>
                )}
                {rows.length > 0 && <h3 className="mt-6 mb-2 text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Desglose</h3>}
                {rows.map(row => (
                  <details key={row.key} className="group border-0 border-t border-solid border-subtle">
                    <summary className="flex cursor-pointer list-none items-center gap-2 py-2.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                      <ChevronRight size={15} aria-hidden="true" className="text-muted transition-transform group-open:rotate-90" />
                      <span className="flex-1">{row.name}</span><span className="font-mono">{formatClock(row.seconds)}</span>
                    </summary>
                    <ul className="mt-0 mb-3 ml-6 list-none p-0 text-sm">{Array.from(row.detail, ([id, sub]) => (
                      <li key={id} className="py-1">
                        <span className="flex justify-between gap-3"><span>{type === 'CLIENT_HOURS' ? userName(id) : clientName(id)}</span><span className="font-mono">{formatClock(sub.seconds)}</span></span>
                        <ul className="ml-4 list-none p-0 text-muted">{Array.from(sub.children, ([pid, project]) => (
                          <li key={pid} className="py-0.5">
                            <span className="flex justify-between gap-3"><span>{projects.find(pr => pr.id === pid)?.name || (pid ? 'Proyecto ' + pid : 'Sin proyecto')}</span><span className="font-mono">{formatClock(project.seconds)}</span></span>
                            <ul className="ml-4 list-none p-0">{Array.from(project.children, ([tid, task]) => (
                              <li key={tid} className="py-0.5">
                                <span className="flex justify-between gap-3 text-[0.82rem]"><span>{tasks.find(t => t.id === tid)?.title || (tid ? 'Tarea ' + tid : 'Sin tarea')}</span><span className="font-mono">{formatClock(task.seconds)}</span></span>
                                <ul className="ml-4 list-none p-0">{Array.from(task.children, ([activity, item]) => (
                                  <li key={activity} className="flex justify-between gap-3 py-0.5 text-xs"><span>{activity || 'Sin descripción'}</span><span className="font-mono">{formatClock(item.seconds)}</span></li>
                                ))}</ul>
                              </li>
                            ))}</ul>
                          </li>
                        ))}</ul>
                      </li>
                    ))}</ul>
                  </details>
                ))}
                {withCharge && (
                  <p className="mt-4 text-xs text-muted">
                    Cobro estimado con la tarifa vigente de cada cliente en la fecha trabajada.
                    {unpriced > 0 && ` ${formatClock(unpriced)} corresponden a clientes o fechas sin tarifa definida y no se incluyen en el cobro.`}
                  </p>
                )}
              </>
            ) : (
              <>
                <dl className="m-0 mb-5 grid grid-cols-[repeat(auto-fit,minmax(90px,1fr))] gap-3">
                  {([['Total', obligationRows.length, ''], ['Pendientes', statusCounts.PENDING, ''], ['En progreso', statusCounts.IN_PROGRESS, ''], ['Cumplidas', statusCounts.DONE, 'text-success-ink'], ['Vencidas', statusCounts.OVERDUE, 'text-danger']] as const).map(([label, value, cls]) => (
                    <div key={label} className="grid gap-0.5 rounded-lg bg-canvas px-3 py-2.5">
                      <dt className="text-[0.62rem] font-semibold tracking-[0.07em] text-muted uppercase">{label}</dt>
                      <dd className={`m-0 font-mono text-xl font-medium ${cls}`}>{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="min-w-0 overflow-x-auto print:overflow-visible">
                  <table className="report-table">
                    <thead><tr><th>Obligación</th><th>Cliente</th><th>Responsable</th><th>Fecha límite</th><th>Estado</th></tr></thead>
                    <tbody>
                      {obligationRows.length === 0 && <tr><td colSpan={5} className="text-muted">Sin obligaciones en este periodo.</td></tr>}
                      {obligationRows.map((o) => (
                        <tr key={o.id}>
                          <td className="font-semibold">{o.name}</td><td>{clientName(o.clientId)}</td><td>{userName(o.assignedUserId)}</td><td className="font-mono">{o.dueDate}</td>
                          <td><span className={'pill ' + ({ PENDING: 'neutral', IN_PROGRESS: 'info', DONE: 'ok', OVERDUE: 'off' })[o.status]}>{OBLIGATION_STATUS[o.status]}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {!loadFailed && !loading && <ReportActivities key={type + period + clientId + employeeId + obligationStatusFilter}
              records={[...undated, ...records]} clients={directory.clients} users={directory.users} canEditClient={can(profile?.role, 'clients.edit')} />}
          </div>
        </section>
      </div>
    </div>
  )
}
