// CU-12 Administrar catálogos y reglas (RF-ADM-02 a 11).
import React, { useEffect, useMemo, useState } from 'react'
import { collection, doc, limit, orderBy, writeBatch } from 'firebase/firestore'
import { db } from '../../../firebase/config'
import { useAuth } from '../../../hooks/useAuth'
import { useUsers } from '../../users/useUsers'
import { usersService } from '../../users/usersService'
import { clientsService } from '../../clients/clientsService'
import type { AppUser, Client } from '../../../models'
import type { AuditEntry, ClassificationRule, LevelCost, ProcessKey, RuleKind, TaxpayerType } from '../types'
import { PROCESS_LABEL, TAXPAYER_LABEL } from '../types'
import { audit, COL, countExpiredEvents, levelCostsService, purgeRawEvents, rulesService, saveClientFee, saveParams, useClientFees, useLive, useParams, useRetentionRun, validateParams, withFees } from '../data'
import { planLevelCost } from '../engine/costing'
import { ClientSelect, ErrorNote, money, ProcessSelect } from '../ui'
import { useClients } from '../ui'
import { seedDemoData, simulateApprovedMonth } from './demoData'
import { fmtDay, fmtMonth, monthOf, shiftMonth, todayKey } from '../engine/dates'
import { RAW_EVENT_RETENTION_DAYS, retentionCutoff } from '../engine/retention'

type Tab = 'params' | 'clients' | 'people' | 'costs' | 'rules' | 'audit'

const list = (s: string) =>
  s
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean)

export default function SettingsPage() {
  const { profile } = useAuth()
  const [tab, setTab] = useState<Tab>('params')
  const allowed = profile?.role === 'ADMIN' || profile?.role === 'SUPERUSER'
  if (!profile) return null
  if (!allowed) return <div className="module-page"><h1>Configuración del tracker</h1><p>Solo la administradora configura el tracker.</p></div>
  return (
    <div className="module-page">
      <h1>Configuración del tracker</h1>
      <p className="page-subtitle">Parámetros de captura, datos de clasificación de clientes, niveles y costos, reglas aprendidas y bitácora.</p>
      <div className="tabs" style={{ flexWrap: 'wrap' }}>
        {(
          [
            ['params', 'Parámetros y exclusiones'],
            ['clients', 'Clientes: clasificación e iguala'],
            ['people', 'Colaboradores: nivel y coordinador'],
            ['costs', 'Costo por nivel'],
            ['rules', 'Reglas de clasificación'],
            ['audit', 'Bitácora'],
          ] as [Tab, string][]
        ).map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'params' && <ParamsTab actor={profile} />}
      {tab === 'clients' && <ClientsTab actor={profile} />}
      {tab === 'people' && <PeopleTab actor={profile} />}
      {tab === 'costs' && <CostsTab actor={profile} />}
      {tab === 'rules' && <RulesTab actor={profile} />}
      {tab === 'audit' && <AuditTab />}
    </div>
  )
}

// Error inesperado: de Firestore (trae code), de programación (TypeError…) o algo que no es un Error.
// Las validaciones son Error con mensaje en español: solo se muestran en pantalla.
const unexpected = (e: unknown) => !(e instanceof Error) || e.name !== 'Error' || 'code' in e

function useFeedback() {
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<void | string>) => {
    setBusy(true)
    setMsg('')
    setError('')
    try {
      const r = await fn()
      setMsg(typeof r === 'string' ? r : 'Guardado.')
    } catch (e) {
      if (unexpected(e)) console.error(e)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const view = (
    <>
      {msg && <div className="alert alert-success">{msg}</div>}
      <ErrorNote text={error} />
    </>
  )
  return { busy, run, view }
}

function ParamsTab({ actor }: { actor: AppUser }) {
  const params = useParams()
  const { clients: plainClients } = useClients()
  const { fees } = useClientFees(true)
  const clients = useMemo(() => withFees(plainClients, fees), [plainClients, fees])
  const users = useUsers()
  const [idle, setIdle] = useState(String(params.idleThresholdMin))
  const [inherit, setInherit] = useState(String(params.inheritWindowMin))
  const [apps, setApps] = useState(params.excludedApps.join(', '))
  const [domains, setDomains] = useState(params.excludedDomains.join(', '))
  const { busy, run, view } = useFeedback()
  const [simMonth, setSimMonth] = useState(shiftMonth(monthOf(todayKey()), -1))
  useEffect(() => {
    setIdle(String(params.idleThresholdMin))
    setInherit(String(params.inheritWindowMin))
    setApps(params.excludedApps.join(', '))
    setDomains(params.excludedDomains.join(', '))
  }, [params])
  const candidate = { idleThresholdMin: Number(idle), inheritWindowMin: Number(inherit) }
  const invalid = validateParams(candidate)
  return (
    <div className="tt-grid-2">
      <div className="card">
        <h2>Parámetros de captura</h2>
        {view}
        <div className="tt-form">
          <label>
            Umbral de inactividad (3 a 10 min)
            <input type="number" min="3" max="10" value={idle} onChange={(e) => setIdle(e.target.value)} />
          </label>
          <label>
            Ventana de herencia de comunicación (1 a 5 min)
            <input type="number" min="1" max="5" value={inherit} onChange={(e) => setInherit(e.target.value)} />
          </label>
          <label>
            Aplicaciones excluidas (separadas por coma; nunca se envían)
            <textarea rows={2} value={apps} onChange={(e) => setApps(e.target.value)} placeholder="spotify.exe, steam.exe" />
          </label>
          <label>
            Dominios excluidos (incluye subdominios)
            <textarea rows={3} value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="mibanco.com, facebook.com" />
          </label>
          {invalid && <p className="overdue">{invalid}</p>}
          <button
            className="btn"
            disabled={busy || !!invalid}
            onClick={() =>
              run(() =>
                saveParams({ ...params, ...candidate, excludedApps: list(apps).map((a) => a.toLowerCase()), excludedDomains: list(domains).map((d) => d.toLowerCase()) }, actor).then(
                  () => 'Parámetros guardados. Los agentes los aplican en su siguiente sincronización.'
                )
              )
            }
          >
            Guardar
          </button>
        </div>
      </div>
      <div className="card">
        <h2>Datos de prueba para la demo</h2>
        <p className="muted">
          Completa solo los campos vacíos con datos de prueba (ERS: todos los datos son de prueba): RFC, alias, rutas, iguala y tipo de contribuyente de clientes; nivel y coordinador de colaboradores; costos por nivel y
          exclusiones. No borra ni sobrescribe nada que ya tenga valor.
        </p>
        <p className="muted">
          {clients.length} clientes · {users.length} usuarios
        </p>
        <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => seedDemoData(actor))}>
          1. Completar datos de prueba
        </button>
        <p className="muted" style={{ marginTop: '1rem' }}>
          Mes simulado con horas ya aprobadas y costo congelado (anexo A.4), para que el tablero de margen tenga contenido. Usa la cartera de cada contador.
        </p>
        <div className="tt-toolbar">
          <input type="month" className="field" value={simMonth} onChange={(e) => setSimMonth(e.target.value)} />
          <button className="btn btn-ghost" disabled={busy || !simMonth} onClick={() => run(() => simulateApprovedMonth(actor, simMonth))}>
            2. Simular mes aprobado
          </button>
        </div>
      </div>
      <RetentionCard actor={actor} />
    </div>
  )
}

// «1 evento anterior», «N eventos anteriores».
const eventosAnteriores = (n: number) => (n === 1 ? '1 evento anterior' : `${n} eventos anteriores`)

// RNF-10: los eventos crudos se borran a los 90 días; lo demás se conserva.
function RetentionCard({ actor }: { actor: AppUser }) {
  const run = useRetentionRun()
  const { busy, run: exec, view } = useFeedback()
  const [expired, setExpired] = useState<number | null>(null)
  const today = todayKey()
  useEffect(() => {
    let alive = true
    countExpiredEvents(today)
      .then((n) => alive && setExpired(n))
      .catch(() => alive && setExpired(null))
    return () => {
      alive = false
    }
  }, [today, run?.lastRunAt])
  return (
    <div className="card">
      <h2>Retención de eventos crudos</h2>
      {view}
      <p className="muted">
        Los eventos que manda el agente se conservan {RAW_EVENT_RETENTION_DAYS} días y luego se borran solos (RNF-10). Los bloques, la inactividad con su evidencia y las aprobaciones no se borran. La purga corre
        una vez al día, con la primera sesión de administración.
      </p>
      <p className="muted">
        {run
          ? `Última purga: ${fmtDay(run.lastRunDay)}, ${eventosAnteriores(run.lastDeleted)} al ${fmtDay(run.lastCutoff)}.`
          : 'Todavía no corre ninguna purga.'}{' '}
        {expired === null ? '' : expired === 0 ? 'No hay eventos vencidos.' : `Hay ${eventosAnteriores(expired)} al ${fmtDay(retentionCutoff(today))}.`}
      </p>
      <button
        className="btn btn-ghost"
        disabled={busy || expired === 0}
        onClick={() =>
          exec(async () => {
            const n = await purgeRawEvents(actor, today)
            return n === 0 ? 'No había eventos vencidos.' : `Se ${n === 1 ? 'borró' : 'borraron'} ${eventosAnteriores(n)} al ${fmtDay(retentionCutoff(today))}.`
          })
        }
      >
        Aplicar ahora
      </button>
    </div>
  )
}

function ClientsTab({ actor }: { actor: AppUser }) {
  const { clients: plainClients } = useClients()
  // PRIV-05: la iguala se guarda aparte (clientFees, solo administración).
  const { fees, error: feesError } = useClientFees(true)
  const clients = useMemo(() => withFees(plainClients, fees), [plainClients, fees])
  const users = useUsers()
  const staff = users.filter((u) => u.active && u.role !== 'ADMIN' && u.role !== 'SUPERUSER')
  const [editing, setEditing] = useState<Client | null>(null)
  const [search, setSearch] = useState('')
  const { busy, run, view } = useFeedback()
  const shown = clients.filter((c) => !search || `${c.name} ${c.rfc ?? ''} ${(c.aliases ?? []).join(' ')}`.toLowerCase().includes(search.toLowerCase()))

  return (
    <>
      {view}
      <ErrorNote text={feesError} />
      <div className="tt-toolbar">
        <input className="field" placeholder="Buscar cliente, RFC o alias" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="muted">Los clientes se dan de alta en el módulo Clientes; aquí se capturan los datos que usa el tracker.</span>
      </div>
      <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
        <thead>
          <tr>
            <th>Cliente</th>
            <th>RFC</th>
            <th>Alias</th>
            <th>Rutas</th>
            <th className="num">Iguala</th>
            <th>Contador de cartera</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((c) => (
            <tr key={c.id} className={c.status !== 'ACTIVE' ? 'row-muted' : ''}>
              <td>
                {c.name}
                <div className="muted">{(c.taxpayerTypes ?? []).map((t) => TAXPAYER_LABEL[t]).join(', ')}</div>
              </td>
              <td>{c.rfc || <span className="muted">—</span>}</td>
              <td>{(c.aliases ?? []).join(', ') || <span className="muted">—</span>}</td>
              <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}>{(c.paths ?? []).join(', ') || <span className="muted">—</span>}</td>
              <td className="num">{c.monthlyFee ? money(c.monthlyFee) : <span className="pill tt-warn">Sin iguala</span>}</td>
              <td>{users.find((u) => u.id === c.accountantId)?.name ?? <span className="muted">—</span>}</td>
              <td>
                <button className="chip-btn" onClick={() => setEditing(c)}>
                  Editar
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {editing && (
        <ClientEditor
          client={editing}
          clients={clients}
          staff={staff}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(data) =>
            run(async () => {
              const { monthlyFee, feePackage, extraHourlyRate, annualAdjustment, ...rest } = data
              await clientsService.update(editing.id, { ...rest, updatedAt: Date.now() })
              await saveClientFee(actor, editing.id, { monthlyFee: monthlyFee ?? 0, feePackage: feePackage ?? '', extraHourlyRate: extraHourlyRate ?? 0, annualAdjustment: annualAdjustment ?? '' })
              const before = { rfc: editing.rfc, aliases: editing.aliases, paths: editing.paths, accountantId: editing.accountantId, monthlyFee: editing.monthlyFee, feePackage: editing.feePackage, extraHourlyRate: editing.extraHourlyRate, annualAdjustment: editing.annualAdjustment }
              await audit(actor, 'cliente', editing.id, 'editar clasificación/iguala', before, data)
              setEditing(null)
              // Los meses anteriores conservan la iguala que tenían (historial en clientFees, RN-12).
              const feeChanged = (editing.monthlyFee ?? 0) !== (monthlyFee ?? 0) || (editing.extraHourlyRate ?? 0) !== (extraHourlyRate ?? 0)
              return `Cliente ${editing.name} actualizado. Los cambios se usan en la siguiente clasificación.${feeChanged ? ` Los cambios de iguala y tarifa de extras rigen desde ${fmtMonth(monthOf(todayKey()))}; los meses anteriores conservan sus valores.` : ''}`
            })
          }
        />
      )}
    </>
  )
}

function ClientEditor({
  client,
  clients,
  staff,
  busy,
  onClose,
  onSave,
}: {
  client: Client
  clients: Client[]
  staff: AppUser[]
  busy: boolean
  onClose: () => void
  onSave: (data: Partial<Client>) => void
}) {
  const [rfc, setRfc] = useState(client.rfc ?? '')
  const [aliases, setAliases] = useState((client.aliases ?? []).join(', '))
  const [paths, setPaths] = useState((client.paths ?? []).join(', '))
  const [fee, setFee] = useState(client.monthlyFee ? String(client.monthlyFee) : '')
  const [pkg, setPkg] = useState(client.feePackage ?? '')
  const [types, setTypes] = useState<TaxpayerType[]>(client.taxpayerTypes ?? [])
  const [employees, setEmployees] = useState(String(client.employees ?? ''))
  const [cfdi, setCfdi] = useState(String(client.cfdiPerMonth ?? ''))
  const [adjust, setAdjust] = useState(client.annualAdjustment ?? '')
  const [extraRate, setExtraRate] = useState(client.extraHourlyRate ? String(client.extraHourlyRate) : '')
  const [accountant, setAccountant] = useState(client.accountantId ?? '')
  const [error, setError] = useState('')

  const save = () => {
    setError('')
    const rfcN = rfc.trim().toUpperCase()
    if (rfcN && !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfcN)) return setError('El RFC debe tener 12 o 13 caracteres con el formato del SAT.')
    if (rfcN && clients.some((c) => c.id !== client.id && c.rfc?.toUpperCase() === rfcN)) return setError('Ese RFC ya pertenece a otro cliente.')
    // min="0" no impide escribir «-5000» y el margen del cliente salía con ingresos negativos.
    if ([fee, extraRate, employees, cfdi].some((v) => v.trim() && !(Number(v) >= 0)))
      return setError('La iguala, la tarifa de extras, los empleados y los CFDI no pueden ser negativos.')
    const pathList = list(paths)
    // RF-ADM-08: una ruta raíz no puede pertenecer a dos clientes.
    for (const p of pathList) {
      const owner = clients.find((c) => c.id !== client.id && (c.paths ?? []).some((q) => q.toLowerCase().replace(/\\/g, '/') === p.toLowerCase().replace(/\\/g, '/')))
      if (owner) return setError(`La ruta ${p} ya pertenece a ${owner.name}.`)
    }
    // RF-ADM-09: alias usado por otro cliente → advertir antes de confirmar.
    const aliasList = list(aliases)
    const clashes = aliasList.flatMap((a) => clients.filter((c) => c.id !== client.id && (c.aliases ?? []).some((x) => x.toLowerCase() === a.toLowerCase())).map((c) => `«${a}» también es alias de ${c.name}`))
    if (clashes.length && !window.confirm(`${clashes.join('\n')}\n\nCon alias ambiguos el tracker no adivina y deja el evento sin clasificar (RN-15). ¿Guardar de todos modos?`)) return
    onSave({
      rfc: rfcN,
      aliases: aliasList,
      paths: pathList,
      monthlyFee: fee ? Number(fee) : 0,
      feePackage: pkg,
      taxpayerTypes: types,
      employees: employees ? Number(employees) : 0,
      cfdiPerMonth: cfdi ? Number(cfdi) : 0,
      annualAdjustment: adjust,
      extraHourlyRate: extraRate ? Number(extraRate) : 0,
      accountantId: accountant,
    })
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal tt-modal-wide">
        <h2>{client.name}</h2>
        <div className="tt-form">
          <div className="tt-row">
            <label>
              RFC
              <input value={rfc} onChange={(e) => setRfc(e.target.value)} placeholder="XAXX010101000" />
            </label>
            <label>
              Contador de cartera (dueño de sus órdenes)
              <select value={accountant} onChange={(e) => setAccountant(e.target.value)}>
                <option value="">— Sin contador —</option>
                {staff.filter((u) => u.role === 'OPERATOR').map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Alias, siglas o nombre corto (separados por coma)
            <input value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="esperanza, ALE" />
          </label>
          <label>
            Rutas raíz de sus archivos (separadas por coma)
            <input value={paths} onChange={(e) => setPaths(e.target.value)} placeholder="C:\Clientes\Esperanza" />
          </label>
          <div className="tt-row">
            <label>
              Iguala mensual (MXN)
              <input type="number" min="0" value={fee} onChange={(e) => setFee(e.target.value)} />
            </label>
            <label>
              Paquete contratado
              <input value={pkg} onChange={(e) => setPkg(e.target.value)} placeholder="Contabilidad + nómina" />
            </label>
          </div>
          <div className="tt-row">
            <label>
              Tarifa por hora de extras (MXN)
              <input type="number" min="0" value={extraRate} onChange={(e) => setExtraRate(e.target.value)} />
            </label>
            <label>
              Ajuste anual de la iguala
              <input type="date" value={adjust} onChange={(e) => setAdjust(e.target.value)} />
            </label>
          </div>
          <div className="tt-row">
            <label>
              Trabajadores en nómina
              <input type="number" min="0" value={employees} onChange={(e) => setEmployees(e.target.value)} />
            </label>
            <label>
              CFDI al mes
              <input type="number" min="0" value={cfdi} onChange={(e) => setCfdi(e.target.value)} />
            </label>
          </div>
          <div>
            <div className="muted" style={{ fontSize: '.78rem', marginBottom: '.3rem' }}>
              Tipo de contribuyente (define su plantilla de obligaciones)
            </div>
            <div className="tt-chips">
              {(Object.keys(TAXPAYER_LABEL) as TaxpayerType[]).map((t) => (
                <label key={t} className="tt-chip" style={{ cursor: 'pointer' }}>
                  <input type="checkbox" checked={types.includes(t)} onChange={(e) => setTypes(e.target.checked ? [...types, t] : types.filter((x) => x !== t))} />
                  {TAXPAYER_LABEL[t]}
                </label>
              ))}
            </div>
          </div>
        </div>
        {error && <p className="overdue">{error}</p>}
        <div className="modal-actions">
          <button className="btn" disabled={busy} onClick={save}>
            Guardar
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  )
}

function PeopleTab({ actor }: { actor: AppUser }) {
  const users = useUsers()
  const { busy, run, view } = useFeedback()
  const coordinators = users.filter((u) => u.active && u.role !== 'OPERATOR')
  const devices = useLive<{ id: string; userId: string; name: string; os: string; lastSync: number; consentAt: number | null }>(COL.devices, [], [])
  const update = (u: AppUser, data: Partial<AppUser>) =>
    run(async () => {
      await usersService.update(u.id, data)
      await audit(actor, 'colaborador', u.id, 'editar nivel/coordinador', { level: u.level, coordinatorId: u.coordinatorId, weeklyHours: u.weeklyHours }, data)
    })
  return (
    <>
      {view}
      <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
        <thead>
          <tr>
            <th>Colaborador</th>
            <th>Rol</th>
            <th>Nivel</th>
            <th>Coordinador</th>
            <th className="num">Horas/semana</th>
            <th>Equipos y consentimiento</th>
          </tr>
        </thead>
        <tbody>
          {users
            .filter((u) => u.active)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((u) => {
              const devs = devices.items.filter((d) => d.userId === u.id)
              // Las reglas de users no dejan que una ADMIN edite a un SUPERUSER: no se ofrece el cambio.
              const lockedRow = actor.role === 'ADMIN' && u.role === 'SUPERUSER'
              return (
                <tr key={u.id}>
                  <td>
                    {u.name}
                    <div className="muted">{u.email}</div>
                  </td>
                  <td>{u.role}</td>
                  <td>
                    <select className="field" disabled={busy || lockedRow} title={lockedRow ? 'Solo un superusuario edita a otro superusuario' : undefined} value={u.level ?? ''} onChange={(e) => update(u, { level: Number(e.target.value) })}>
                      <option value="">—</option>
                      {[1, 2, 3, 4, 5, 6].map((n) => (
                        <option key={n} value={n}>
                          Nivel {n}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select className="field" disabled={busy || u.role === 'ADMIN' || u.role === 'SUPERUSER'} value={u.coordinatorId ?? ''} onChange={(e) => update(u, { coordinatorId: e.target.value })}>
                      <option value="">—</option>
                      {coordinators
                        .filter((c) => c.id !== u.id)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </td>
                  <td className="num">
                    <input type="number" min="1" max="80" disabled={busy || lockedRow} defaultValue={u.weeklyHours ?? 40} style={{ width: 64 }} onBlur={(e) => Number(e.target.value) !== (u.weeklyHours ?? 40) && update(u, { weeklyHours: Number(e.target.value) })} />
                  </td>
                  <td>
                    {devs.length
                      ? devs.map((d) => (
                          <div key={d.id} className="muted">
                            {d.name} · {d.os} · {d.consentAt ? `consentimiento ${new Date(d.consentAt).toLocaleDateString('es-MX')}` : 'sin consentimiento'}
                          </div>
                        ))
                      : <span className="muted">Sin agente</span>}
                  </td>
                </tr>
              )
            })}
        </tbody>
      </table></div>
    </>
  )
}

function CostsTab({ actor }: { actor: AppUser }) {
  const costs = useLive<LevelCost>(COL.levelCosts, [], [])
  const [level, setLevel] = useState('1')
  const [cost, setCost] = useState('')
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`)
  const [to, setTo] = useState('')
  const { busy, run, view } = useFeedback()
  const sorted = [...costs.items].sort((a, b) => a.level - b.level || a.validFrom.localeCompare(b.validFrom))

  // Una vigencia nueva sin fecha final cierra la vigencia abierta del nivel el día anterior (planLevelCost),
  // en el mismo lote para que el nivel nunca quede con dos costos ni sin costo.
  const add = () => {
    const cand = { level: Number(level), hourlyCost: Number(cost), validFrom: from, validTo: to }
    const plan = planLevelCost(costs.items, cand)
    if (plan.close && !window.confirm(plan.confirm)) return
    run(async () => {
      if (plan.error) throw new Error(plan.error)
      const batch = writeBatch(db)
      const ref = doc(collection(db, COL.levelCosts))
      batch.set(ref, { ...cand, createdAt: Date.now(), createdBy: actor.id })
      if (plan.close) batch.update(doc(db, COL.levelCosts, plan.close.cost.id), { validTo: plan.close.validTo })
      await batch.commit()
      if (plan.close) await audit(actor, 'costo nivel', plan.close.cost.id, 'cerrar vigencia', plan.close.cost, { ...plan.close.cost, validTo: plan.close.validTo })
      await audit(actor, 'costo nivel', ref.id, 'crear', null, cand)
      setCost('')
      return plan.close ? `Vigencia agregada. La anterior del nivel ${cand.level} quedó hasta el ${plan.close.validTo}.` : 'Vigencia agregada.'
    })
  }
  return (
    <div className="tt-grid-2">
      <div className="card">
        <h2>Costo por hora por nivel</h2>
        <p className="muted">El costo de cada bloque se congela al aprobar con el costo vigente del nivel del colaborador en esa fecha (RN-06).</p>
        <ErrorNote text={costs.error} />
        <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
          <thead>
            <tr>
              <th>Nivel</th>
              <th className="num">Costo/hora</th>
              <th>Vigencia</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => (
              <tr key={c.id}>
                <td>Nivel {c.level}</td>
                <td className="num">{money(c.hourlyCost)}</td>
                <td>
                  {c.validFrom} → {c.validTo || 'vigente'}
                </td>
                <td>
                  <button
                    className="chip-btn"
                    onClick={() =>
                      window.confirm(
                        `¿Eliminar la vigencia del nivel ${c.level} (${c.validFrom} → ${c.validTo || 'vigente'})? Los bloques ya aprobados conservan su costo congelado; si se reabre su semana, al volver a aprobarla se usa la vigencia que cubra la fecha.`
                      ) &&
                      run(async () => {
                        await levelCostsService.remove(c.id)
                        await audit(actor, 'costo nivel', c.id, 'eliminar', c, null)
                      })
                    }
                  >
                    Eliminar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
      <div className="card">
        <h2>Nueva vigencia</h2>
        {view}
        <div className="tt-form">
          <div className="tt-row">
            <label>
              Nivel
              <select value={level} onChange={(e) => setLevel(e.target.value)}>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              Costo por hora (MXN)
              <input type="number" min="1" value={cost} onChange={(e) => setCost(e.target.value)} />
            </label>
          </div>
          <div className="tt-row">
            <label>
              Desde
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              Hasta (vacío = vigente)
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <p className="muted">Para programar un costo futuro deja vacía la fecha final: la vigencia actual del nivel se cierra el día anterior.</p>
          <button className="btn" disabled={busy} onClick={add}>
            Agregar
          </button>
        </div>
      </div>
    </div>
  )
}

function RulesTab({ actor }: { actor: AppUser }) {
  const rules = useLive<ClassificationRule>(COL.rules, [], [])
  const { clients, byId } = useClients()
  const [kind, setKind] = useState<RuleKind>('KEYWORD')
  const [pattern, setPattern] = useState('')
  const [clientId, setClientId] = useState('')
  const [process, setProcess] = useState<ProcessKey | ''>('')
  const { busy, run, view } = useFeedback()
  const KIND: Record<RuleKind, string> = { KEYWORD: 'Título', URL: 'URL', APP: 'Aplicación', PATH: 'Ruta' }
  return (
    <>
      {view}
      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2>Nueva regla</h2>
        <div className="tt-toolbar">
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value as RuleKind)}>
            {(Object.keys(KIND) as RuleKind[]).map((k) => (
              <option key={k} value={k}>
                Buscar en {KIND[k]}
              </option>
            ))}
          </select>
          <input className="field" placeholder="Texto (ej. idse.imss.gob.mx)" value={pattern} onChange={(e) => setPattern(e.target.value)} />
          <ClientSelect clients={clients} value={clientId} onChange={setClientId} placeholder="— Cliente (opcional) —" />
          <ProcessSelect value={process} onChange={setProcess} allowEmpty />
          <button
            className="btn btn-sm"
            disabled={busy || pattern.trim().length < 3 || (!clientId && !process)}
            onClick={() =>
              run(async () => {
                const r = { kind, pattern: pattern.trim().toLowerCase(), clientId, process, learned: false, active: true, createdBy: actor.id, createdByName: actor.name, createdAt: Date.now() }
                const id = await rulesService.create(r)
                await audit(actor, 'regla', id, 'crear', null, r)
                setPattern('')
                return 'Regla creada: se aplica desde la siguiente clasificación, sin reiniciar nada (RF-ADM-04).'
              })
            }
          >
            Agregar
          </button>
        </div>
      </div>
      <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
        <thead>
          <tr>
            <th>Tipo</th>
            <th>Busca en</th>
            <th>Texto</th>
            <th>Cliente</th>
            <th>Proceso</th>
            <th>Creada por</th>
            <th>Estado</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {[...rules.items]
            .sort((a, b) => b.createdAt - a.createdAt)
            .map((r) => (
              <tr key={r.id} className={r.active ? '' : 'row-muted'}>
                <td>{r.learned ? <span className="pill tt-info">Aprendida</span> : <span className="pill neutral">Manual</span>}</td>
                <td>{KIND[r.kind]}</td>
                <td>
                  <code>{r.pattern}</code>
                </td>
                <td>{byId.get(r.clientId)?.name ?? '—'}</td>
                <td>{r.process ? PROCESS_LABEL[r.process] : '—'}</td>
                <td>
                  {r.createdByName}
                  <div className="muted">{new Date(r.createdAt).toLocaleDateString('es-MX')}</div>
                </td>
                <td>{r.active ? 'Activa' : 'Desactivada'}</td>
                <td className="row-actions">
                  <button
                    className="chip-btn"
                    onClick={() =>
                      run(async () => {
                        await rulesService.update(r.id, { active: !r.active })
                        await audit(actor, 'regla', r.id, r.active ? 'desactivar' : 'activar', { active: r.active }, { active: !r.active })
                      })
                    }
                  >
                    {r.active ? 'Desactivar' : 'Activar'}
                  </button>
                  <button
                    className="chip-btn"
                    onClick={() =>
                      window.confirm('¿Eliminar la regla?') &&
                      run(async () => {
                        await rulesService.remove(r.id)
                        await audit(actor, 'regla', r.id, 'eliminar', r, null)
                      })
                    }
                  >
                    Eliminar
                  </button>
                </td>
              </tr>
            ))}
          {!rules.items.length && (
            <tr>
              <td colSpan={8} className="muted">
                Aún no hay reglas. Se crean aquí o desde la bandeja al reasignar un bloque.
              </td>
            </tr>
          )}
        </tbody>
      </table></div>
    </>
  )
}

function AuditTab() {
  const log = useLive<AuditEntry>(COL.audit, [orderBy('at', 'desc'), limit(300)], [])
  const [filter, setFilter] = useState('')
  const shown = useMemo(() => log.items.filter((e) => !filter || `${e.entity} ${e.action} ${e.userName}`.toLowerCase().includes(filter.toLowerCase())), [log.items, filter])
  return (
    <>
      <div className="tt-toolbar">
        <input className="field" placeholder="Filtrar por entidad, acción o usuario" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="muted">Solo inserción: nadie puede editarla (RF-ADM-06). Últimos 300 movimientos.</span>
      </div>
      <ErrorNote text={log.error} />
      <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Usuario</th>
            <th>Entidad</th>
            <th>Acción</th>
            <th>Valor anterior</th>
            <th>Valor nuevo</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((e) => (
            <tr key={e.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{new Date(e.at).toLocaleString('es-MX')}</td>
              <td>{e.userName}</td>
              <td>
                {e.entity}
                <div className="muted" style={{ fontSize: '.7rem' }}>
                  {e.entityId.slice(0, 28)}
                </div>
              </td>
              <td>{e.action}</td>
              <td style={{ maxWidth: 260, fontSize: '.75rem', wordBreak: 'break-word' }}>{e.before}</td>
              <td style={{ maxWidth: 260, fontSize: '.75rem', wordBreak: 'break-word' }}>{e.after}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </>
  )
}

