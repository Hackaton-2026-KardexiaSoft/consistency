// CU-08 Planear y asignar órdenes + CU-09 Generar órdenes del periodo (RF-PLA-01 a 08, HU-30, HU-31).
import React, { useMemo, useState } from 'react'
import { collection, doc, getDocsFromServer, query } from 'firebase/firestore'
import { db } from '../../../firebase/config'
import { useAuth } from '../../../hooks/useAuth'
import { useUsers } from '../../users/useUsers'
import type { AppUser } from '../../../models'
import type { TrackerBlock, WorkOrder } from '../types'
import { ORDER_STATUS_LABEL, PROCESS_LABEL, type OrderStatus, type ProcessKey } from '../types'
import { audit, COL, commitInChunks, ordersService, readScope, teamOf, useLive, useLiveFor } from '../data'
import { where } from 'firebase/firestore'
import { addDays, fmtDay, fmtHM, fmtMonth, fmtWeek, lastDayOfMonth, monthOf, parseDateKey, shiftMonth, todayKey, weekKeyOf } from '../engine/dates'
import { chunkByPerson } from '../engine/batches'
import { canAssign, generateOrders, OBLIGATION_TEMPLATES, orderSemaphore, weeklyWorkload } from '../engine/orders'
import { ClientSelect, ErrorNote, Modal, ProcessSelect, Stat, useClients } from '../ui'

type Tab = 'orders' | 'agenda' | 'load'

// Error inesperado: de Firestore (trae code), de programación (TypeError…) o algo que no es un Error.
// Las validaciones son Error con mensaje en español: solo se muestran en pantalla.
const unexpected = (e: unknown) => !(e instanceof Error) || e.name !== 'Error' || 'code' in e

// RN-11: aviso cuando el responsable no tiene el nivel que pide la orden.
const levelError = (u: Pick<AppUser, 'name' | 'level'> | undefined, requiredLevel: number) =>
  `${u?.name} es nivel ${u?.level ?? 1}; esta orden requiere nivel ${requiredLevel} (RN-11).`

export default function PlanningPage() {
  const { profile } = useAuth()
  const users = useUsers()
  const { clients, byId } = useClients()
  const [month, setMonth] = useState(monthOf(todayKey()))
  const [week, setWeek] = useState(weekKeyOf(todayKey()))
  const [tab, setTab] = useState<Tab>('orders')
  const [filterUser, setFilterUser] = useState('')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [adHoc, setAdHoc] = useState(false)

  const ok = !!profile && profile.role !== 'OPERATOR'
  const ordersQ = useLive<WorkOrder>(COL.orders, ok ? [] : null, [ok])
  const staff = useMemo(() => users.filter((u) => u.active && (u.role === 'OPERATOR' || u.role === 'SUPERVISOR')), [users])
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users])
  // TT-14: la carga real sale de los bloques y el coordinador solo lee los de su equipo (y los suyos).
  const scope = useMemo(() => (ok && profile ? readScope(profile, teamOf(users, profile)) : null), [ok, profile, users])
  const loadStaff = useMemo(() => (scope === 'ALL' ? staff : staff.filter((u) => scope?.includes(u.id))), [staff, scope])
  const blocksQ = useLiveFor<TrackerBlock>(COL.blocks, scope, [where('weekKey', '==', week)], [week])

  const monthOrders = useMemo(
    () => ordersQ.items.filter((o) => o.period.startsWith(month) && (!filterUser || o.assignedUserId === filterUser)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.name.localeCompare(b.name)),
    [ordersQ.items, month, filterUser]
  )
  const load = useMemo(() => weeklyWorkload(loadStaff, ordersQ.items, blocksQ.items, week), [loadStaff, ordersQ.items, blocksQ.items, week])

  if (!profile) return null
  if (!ok) return <div className="module-page"><h1>Planeación</h1><p>No tienes permiso para ver esta sección.</p></div>

  const today = todayKey()
  const wrap = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setMsg('')
    try {
      await fn()
    } catch (e) {
      if (unexpected(e)) console.error(e)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Las órdenes que ya existen se leen del servidor, no de la lista en pantalla (que puede no haber cargado):
  // solo se crean las que faltan y nunca se reemplaza una orden con su asignación, estado u horas (RN-09).
  const generate = () =>
    wrap(async () => {
      const periods = [month, `${month}-Q1`, `${month}-Q2`]
      const snap = await getDocsFromServer(query(collection(db, COL.orders), where('period', 'in', periods)))
      const existing = new Set(snap.docs.map((d) => d.id))
      const fresh = generateOrders(clients, month, users).filter((o) => !existing.has(o.id))
      // Cada orden asignada hace que las reglas lean a la persona (RN-11): lotes con pocas personas (chunkByPerson).
      for (const chunk of chunkByPerson(fresh, (o) => o.assignedUserId)) {
        await commitInChunks(
          chunk.map((o) => (b) => {
            const { id, ...data } = o
            b.set(doc(db, COL.orders, id), data)
          })
        )
      }
      await audit(profile, 'ordenes', month, 'generar', null, { nuevas: fresh.length })
      setMsg(fresh.length ? `Se generaron ${fresh.length} órdenes de ${fmtMonth(month)}. Las que ya existían no se duplicaron (RN-09).` : `Las órdenes de ${fmtMonth(month)} ya estaban generadas.`)
    })

  const assign = (o: WorkOrder, userId: string) =>
    wrap(async () => {
      const u = userById.get(userId)
      if (userId && !canAssign(u, o)) throw new Error(levelError(u, o.requiredLevel))
      const status: OrderStatus = userId ? (o.status === 'GENERATED' ? 'ASSIGNED' : o.status) : 'GENERATED'
      await ordersService.update(o.id, { assignedUserId: userId, status, updatedAt: Date.now() })
      await audit(profile, 'orden', o.id, 'asignar', { assignedUserId: o.assignedUserId }, { assignedUserId: userId })
    })

  const setStatus = (o: WorkOrder, status: OrderStatus) =>
    wrap(async () => {
      await ordersService.update(o.id, { status, updatedAt: Date.now() })
      await audit(profile, 'orden', o.id, 'estado', { status: o.status }, { status })
    })

  const setHours = (o: WorkOrder, hours: number) =>
    wrap(async () => {
      if (!(hours > 0)) throw new Error('Las horas estándar deben ser mayores a 0.')
      await ordersService.update(o.id, { standardHours: hours, updatedAt: Date.now() })
    })

  // Generar espera a las órdenes, los clientes y el equipo: sin ellos no se sabe qué falta ni a quién asignar (RN-11).
  const loadingData = ordersQ.loading || !clients.length || !users.length
  const overdue = monthOrders.filter((o) => o.status !== 'DONE' && o.dueDate < today)
  const red = monthOrders.filter((o) => o.status !== 'DONE' && o.dueDate >= today && orderSemaphore(o.dueDate, today) === 'red')
  const unassigned = monthOrders.filter((o) => !o.assignedUserId)

  return (
    <div className="module-page">
      <h1>Planeación de órdenes y carga</h1>
      <p className="page-subtitle">Las obligaciones de cada cliente generan sus órdenes del periodo; cada contador es responsable de su cartera y el coordinador reasigna respetando el nivel.</p>

      <div className="tabs">
        {(
          [
            ['orders', 'Órdenes del mes'],
            ['agenda', 'Agenda'],
            ['load', 'Carga semanal'],
          ] as [Tab, string][]
        ).map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}
      <ErrorNote text={error || ordersQ.error || blocksQ.error} />

      {tab !== 'load' && (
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
          <select className="field" aria-label="Filtrar por colaborador" value={filterUser} onChange={(e) => setFilterUser(e.target.value)}>
            <option value="">Todo el equipo</option>
            {staff.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <div className="push-right">
            <button className="btn btn-ghost btn-sm" onClick={() => setAdHoc(true)}>
              + Orden ad hoc
            </button>
            <button
              className="btn btn-sm"
              disabled={busy || loadingData}
              title={loadingData ? 'Espera a que carguen las órdenes, los clientes y el equipo.' : undefined}
              onClick={generate}
            >
              Generar órdenes de {fmtMonth(month)}
            </button>
          </div>
        </div>
      )}

      {tab === 'orders' && (
        <>
          <div className="tt-stats">
            <Stat label="Órdenes del mes" value={monthOrders.length} sub={`${monthOrders.reduce((s, o) => s + o.standardHours, 0)} h estándar`} />
            <Stat label="Vencidas" value={overdue.length} tone={overdue.length ? 'bad' : undefined} />
            <Stat label="Por vencer (rojo)" value={red.length} tone={red.length ? 'warn' : undefined} />
            <Stat label="Sin responsable" value={unassigned.length} tone={unassigned.length ? 'warn' : undefined} />
          </div>
          {monthOrders.length === 0 ? (
            <div className="empty-state">
              No hay órdenes en {fmtMonth(month)}. Usa «Generar órdenes» para crearlas a partir de las plantillas de obligaciones de cada cliente ({OBLIGATION_TEMPLATES.length} plantillas por tipo de contribuyente).
            </div>
          ) : (
            <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
              <thead>
                <tr>
                  <th />
                  <th>Vence</th>
                  <th>Orden</th>
                  <th>Cliente</th>
                  <th>Responsable</th>
                  <th className="num">Nivel</th>
                  <th className="num">Horas</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {monthOrders.map((o) => {
                  const sem = o.status === 'DONE' ? 'green' : orderSemaphore(o.dueDate, today)
                  return (
                    <tr key={o.id} className={o.status === 'DONE' ? 'row-muted' : ''}>
                      <td>
                        <span className={`semaphore ${sem}`} title={o.dueDate < today && o.status !== 'DONE' ? 'Vencida' : ''} />
                      </td>
                      <td>{fmtDay(o.dueDate)}</td>
                      <td>
                        {o.name}
                        <div className="muted">
                          {PROCESS_LABEL[o.process]}
                          {o.isExtra && ' · extra'}
                        </div>
                      </td>
                      <td>{byId.get(o.clientId)?.name ?? '—'}</td>
                      <td>
                        <select className="field" aria-label={`Asignar ${o.name}`} value={o.assignedUserId} onChange={(e) => assign(o, e.target.value)} disabled={busy}>
                          <option value="">— Sin asignar —</option>
                          {staff.map((u) => (
                            <option key={u.id} value={u.id} disabled={!canAssign(u, o)}>
                              {u.name} (N{u.level ?? 1}){!canAssign(u, o) ? ' · nivel insuficiente' : ''}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="num">{o.requiredLevel}</td>
                      <td className="num">
                        <input
                          type="number"
                          aria-label={`Horas estándar de ${o.name}`}
                          min="0.5"
                          step="0.5"
                          defaultValue={o.standardHours}
                          style={{ width: 64 }}
                          onBlur={(e) => Number(e.target.value) !== o.standardHours && setHours(o, Number(e.target.value))}
                        />
                      </td>
                      <td>
                        <select className="field" aria-label={`Estado de ${o.name}`} value={o.status} onChange={(e) => setStatus(o, e.target.value as OrderStatus)}>
                          {(Object.keys(ORDER_STATUS_LABEL) as OrderStatus[]).map((s) => (
                            <option key={s} value={s}>
                              {ORDER_STATUS_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table></div>
          )}
        </>
      )}

      {tab === 'agenda' && <Agenda month={month} orders={monthOrders} clientName={(id) => byId.get(id)?.name ?? ''} today={today} />}

      {tab === 'load' && (
        <>
          <div className="tt-toolbar">
            <div className="tt-date">
              <button className="btn btn-ghost btn-sm" onClick={() => setWeek(addDays(week, -7))}>
                ◀
              </button>
              <strong>{fmtWeek(week)}</strong>
              <button className="btn btn-ghost btn-sm" onClick={() => setWeek(addDays(week, 7))}>
                ▶
              </button>
            </div>
            <span className="muted">Planeadas: horas estándar de las órdenes que vencen en la semana. Real: horas confirmadas o aprobadas, como en Aprobación.</span>
          </div>
          <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
            <thead>
              <tr>
                <th>Colaborador</th>
                <th className="num">Nivel</th>
                <th className="num">Órdenes</th>
                <th className="num">Planeadas</th>
                <th className="num">Disponibles</th>
                <th style={{ width: '30%' }}>Carga</th>
                <th className="num">Real confirmado</th>
              </tr>
            </thead>
            <tbody>
              {load
                .sort((a, b) => b.plannedHours / b.availableHours - a.plannedHours / a.availableHours)
                .map((r) => {
                  const u = userById.get(r.userId)
                  const pct = Math.min(100, Math.round((r.plannedHours / r.availableHours) * 100))
                  return (
                    <tr key={r.userId}>
                      <td>
                        {u?.name}
                        {r.overloaded && (
                          <span className="pill tt-off" style={{ marginLeft: '.4rem' }}>
                            Sobrecargado
                          </span>
                        )}
                      </td>
                      <td className="num">{u?.level ?? '—'}</td>
                      <td className="num">{r.orders}</td>
                      <td className="num">{r.plannedHours} h</td>
                      <td className="num">{r.availableHours} h</td>
                      <td>
                        <div className={`tt-bar ${r.overloaded ? 'tt-over' : ''}`} title={`${Math.round((r.plannedHours / r.availableHours) * 100)}%`}>
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="num">
                        {r.realHours} h
                        {r.pendingHours > 0 && <div className="muted">+{r.pendingHours} h sin confirmar</div>}
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table></div>
        </>
      )}

      {adHoc && (
        <AdHocModal
          clients={clients}
          staff={staff}
          onClose={() => setAdHoc(false)}
          onSave={async (o) => {
            const id = `${o.clientId}_ADHOC_${Date.now()}`
            await commitInChunks([(b) => b.set(doc(db, COL.orders, id), o)])
            await audit(profile, 'orden', id, 'crear ad hoc', null, o)
            setError('')
            setMsg('Orden creada.')
          }}
        />
      )}
    </div>
  )
}

function Agenda({ month, orders, clientName, today }: { month: string; orders: WorkOrder[]; clientName: (id: string) => string; today: string }) {
  const first = parseDateKey(`${month}-01`)
  const offset = (first.getDay() + 6) % 7
  const days = lastDayOfMonth(month)
  const cells: (string | null)[] = [...Array(offset).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]
  while (cells.length % 7) cells.push(null)
  return (
    <div className="card" style={{ padding: '.6rem' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4 }}>
        {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => (
          <div key={d} className="muted" style={{ textAlign: 'center', fontSize: '.75rem', fontWeight: 600 }}>
            {d}
          </div>
        ))}
        {cells.map((d, i) => {
          const list = d ? orders.filter((o) => o.dueDate === d) : []
          const hours = list.reduce((s, o) => s + o.standardHours, 0)
          return (
            <div key={i} style={{ minHeight: 92, border: '1px solid var(--border)', borderRadius: 8, padding: 4, background: d === today ? 'var(--accent-soft)' : d ? '#fff' : 'transparent', fontSize: '.72rem' }}>
              {d && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <strong>{Number(d.slice(8))}</strong>
                    {hours > 0 && <span className="muted">{fmtHM(hours * 60)} h</span>}
                  </div>
                  {list.slice(0, 4).map((o) => (
                    <div key={o.id} title={`${o.name} · ${clientName(o.clientId)}`} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <span className={`semaphore ${o.status === 'DONE' ? 'green' : orderSemaphore(o.dueDate, today)}`} style={{ width: 8, height: 8, marginRight: 3 }} />
                      {clientName(o.clientId).split(' ')[0]} · {o.name.split(' ').slice(0, 2).join(' ')}
                    </div>
                  ))}
                  {list.length > 4 && <div className="muted">+{list.length - 4} más</div>}
                </>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function AdHocModal({
  clients,
  staff,
  onClose,
  onSave,
}: {
  clients: ReturnType<typeof useClients>['clients']
  staff: ReturnType<typeof useUsers>
  onClose: () => void
  onSave: (o: Omit<WorkOrder, 'id'>) => Promise<void>
}) {
  const [clientId, setClientId] = useState('')
  const [name, setName] = useState('')
  const [process, setProcess] = useState<ProcessKey>('ATENCION_CLIENTE')
  const [dueDate, setDueDate] = useState(todayKey())
  const [hours, setHours] = useState('2')
  const [level, setLevel] = useState('1')
  const [assignedUserId, setAssigned] = useState('')
  const [isExtra, setIsExtra] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const required = Number(level)
  const save = async () => {
    setError('')
    setSaving(true)
    try {
      if (!clientId || !name.trim()) throw new Error('Cliente y nombre son obligatorios.')
      if (!dueDate) throw new Error('Indica cuándo vence la orden.')
      if (!(Number(hours) > 0)) throw new Error('Las horas estándar deben ser mayores a 0.')
      const u = staff.find((s) => s.id === assignedUserId)
      if (u && !canAssign(u, { requiredLevel: required })) throw new Error(levelError(u, required))
      await onSave({
        clientId,
        templateKey: 'ADHOC',
        name: name.trim(),
        process,
        period: dueDate.slice(0, 7),
        dueDate,
        assignedUserId,
        requiredLevel: required,
        standardHours: Number(hours),
        status: assignedUserId ? 'ASSIGNED' : 'GENERATED',
        isExtra,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
      onClose()
    } catch (e) {
      if (unexpected(e)) console.error(e)
      setError(e instanceof Error ? e.message : String(e))
      setSaving(false)
    }
  }
  return (
    <Modal title="Orden ad hoc" onClose={onClose}>
      <div className="tt-form">
        <label>
          Cliente (puede ser un cliente interno)
          <ClientSelect clients={clients} value={clientId} onChange={setClientId} placeholder="— Elige —" />
        </label>
        <label>
          Nombre
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Atención a requerimiento SAT" />
        </label>
        <div className="tt-row">
          <label>
            Proceso
            <ProcessSelect value={process} onChange={setProcess} />
          </label>
          <label>
            Vence
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
        </div>
        <div className="tt-row">
          <label>
            Horas estándar
            <input type="number" min="0.5" step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} />
          </label>
          <label>
            Nivel requerido
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Responsable
          <select value={assignedUserId} onChange={(e) => setAssigned(e.target.value)}>
            <option value="">— Sin asignar —</option>
            {staff.map((u) => (
              <option key={u.id} value={u.id} disabled={!canAssign(u, { requiredLevel: required })}>
                {u.name} (N{u.level ?? 1}){!canAssign(u, { requiredLevel: required }) ? ' · nivel insuficiente' : ''}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}>
          <input type="checkbox" checked={isExtra} onChange={(e) => setIsExtra(e.target.checked)} style={{ width: 'auto' }} /> Servicio extraordinario (se cobra aparte)
        </label>
      </div>
      {error && <p className="overdue">{error}</p>}
      <div className="modal-actions">
        <button className="btn" disabled={saving} onClick={save}>
          Crear
        </button>
        <button className="btn btn-ghost" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Modal>
  )
}
