// CU-07 Aprobar semana del equipo (RF-APR-01 a 04, HU-27, HU-28, RF-INA-05).
import React, { useMemo, useState } from 'react'
import { doc, where, writeBatch } from 'firebase/firestore'
import { db } from '../../../firebase/config'
import { useAuth } from '../../../hooks/useAuth'
import { useUsers } from '../../users/useUsers'
import type { AppUser } from '../../../models'
import type { IdlePeriod, LevelCost, TrackerBlock, WeekApproval, WorkOrder } from '../types'
import { IDLE_REASON_LABEL, IDLE_RESOLUTION_LABEL, PROCESS_LABEL } from '../types'
import { audit, COL, readScope, teamOf, useLive, useLiveFor } from '../data'
import { addDays, fmtClock, fmtDay, fmtHM, fmtWeek, todayKey, weekDays, weekKeyOf } from '../engine/dates'
import { freezeCost } from '../engine/costing'
import { closedWeeksLabel, personWeekState, UNRECONCILED_STATUSES, unfinishedWeekWarning, weekEnd, weekInProgress, type WeekState } from '../engine/approval'
import { ErrorNote, EvidenceView, money, Stat, StatusPill, useClients } from '../ui'

// Error inesperado: de Firestore (trae code), de programación (TypeError…) o algo que no es un Error.
// Las validaciones son Error con mensaje en español: solo se muestran en pantalla.
const unexpected = (e: unknown) => !(e instanceof Error) || e.name !== 'Error' || 'code' in e

interface PersonRow {
  user: AppUser
  confirmed: number
  pending: number
  approved: number
  pendingDays: string[]
  planned: number
  idleNoEvidence: number
  approval?: WeekApproval
  state: WeekState
}

// «Aprobada» sin registro de semana: horas aprobadas por datos de prueba anteriores, sin nada que reabrir.
const STATE_PILL: Record<WeekState, { label: string; tone: string; title?: string }> = {
  APPROVED: { label: 'Aprobada', tone: 'tt-approved' },
  APPROVED_NO_RECORD: { label: 'Aprobada', tone: 'tt-approved', title: 'Horas aprobadas sin registro de la semana (datos de prueba anteriores)' },
  INCOMPLETE: { label: 'Incompleta', tone: 'tt-warn' },
  READY: { label: 'Lista', tone: 'tt-ok' },
  EMPTY: { label: 'Sin datos', tone: 'neutral' },
}

export default function ApprovalPage() {
  const { profile } = useAuth()
  const users = useUsers()
  const { byId: clientById } = useClients()
  const [week, setWeek] = useState(weekKeyOf(todayKey()))
  const [selectedUser, setSelectedUser] = useState<string>('')
  const [toReturn, setToReturn] = useState<Set<string>>(new Set())
  const [comment, setComment] = useState('')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const ok = !!profile && profile.role !== 'OPERATOR'
  const team = useMemo(() => (profile ? teamOf(users, profile) : []), [users, profile])
  // TT-14: el coordinador solo lee a su equipo (una consulta por persona); la administradora, todo.
  const scope = useMemo(() => (ok ? readScope(profile, team) : null), [ok, profile, team])
  const blocksQ = useLiveFor<TrackerBlock>(COL.blocks, scope, [where('weekKey', '==', week)], [week])
  const idleQ = useLiveFor<IdlePeriod>(COL.idle, scope, [where('weekKey', '==', week)], [week])
  const weeksQ = useLiveFor<WeekApproval>(COL.weeks, scope, [where('weekKey', '==', week)], [week])
  const costsQ = useLive<LevelCost>(COL.levelCosts, ok ? [] : null, [ok])
  const ordersQ = useLive<WorkOrder>(COL.orders, ok ? [] : null, [ok])

  const days = weekDays(week)

  const rows: PersonRow[] = useMemo(
    () =>
      team.map((user) => {
        const mine = blocksQ.items.filter((b) => b.userId === user.id && b.status !== 'DISCARDED')
        const idle = idleQ.items.filter((p) => p.userId === user.id)
        const sum = (f: (b: TrackerBlock) => boolean) => mine.filter(f).reduce((s, b) => s + b.minutes, 0)
        const pendingDays = days.filter(
          (d) => mine.some((b) => b.date === d && UNRECONCILED_STATUSES.includes(b.status)) || idle.some((p) => p.date === d && p.resolution === 'PENDING')
        )
        const planned = ordersQ.items.filter((o) => o.assignedUserId === user.id && days.includes(o.dueDate)).reduce((s, o) => s + o.standardHours, 0)
        const confirmed = sum((b) => b.status === 'CONFIRMED')
        const pending = sum((b) => UNRECONCILED_STATUSES.includes(b.status))
        const approved = sum((b) => b.status === 'APPROVED')
        const approval = weeksQ.items.find((w) => w.userId === user.id)
        return {
          user,
          confirmed,
          pending,
          approved,
          pendingDays,
          planned,
          idleNoEvidence: idle.filter((p) => p.needsReview).length,
          approval,
          state: personWeekState({ hasApproval: !!approval, pendingDays: pendingDays.length, confirmed, pending, approved }),
        }
      }),
    [team, blocksQ.items, idleQ.items, weeksQ.items, ordersQ.items, days]
  )

  if (!profile) return null
  if (!ok) return <div className="module-page"><h1>Aprobación semanal</h1><p>No tienes permiso para ver esta sección.</p></div>

  const person = rows.find((r) => r.user.id === selectedUser)
  const personBlocks = blocksQ.items.filter((b) => b.userId === selectedUser && b.status !== 'DISCARDED').sort((a, b) => a.start - b.start)
  const personIdle = idleQ.items.filter((p) => p.userId === selectedUser).sort((a, b) => a.start - b.start)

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

  // Aprobar: congela nivel y costo (RN-06), pasa a Aprobado y cierra la semana (RF-APR-03).
  const approve = () =>
    wrap(async () => {
      if (!person) return
      if (person.pendingDays.length) throw new Error(`No se puede aprobar: faltan por conciliar ${person.pendingDays.map(fmtDay).join(', ')}.`)
      const target = personBlocks.filter((b) => b.status === 'CONFIRMED')
      if (!target.length) throw new Error('No hay bloques confirmados en esta semana.')
      const warning = unfinishedWeekWarning(week, todayKey(), person.user.name)
      if (warning && !window.confirm(warning)) return
      const batch = writeBatch(db)
      let totalCost = 0
      let missing = 0
      for (const b of target) {
        const f = freezeCost(b, person.user.level, costsQ.items)
        if (f.frozenCost === null) missing += 1
        totalCost += f.frozenCost ?? 0
        batch.update(doc(db, COL.blocks, b.id), { ...f, status: 'APPROVED', approvedBy: profile.id, approvedAt: Date.now(), returnComment: '', updatedAt: Date.now() })
      }
      const approval: Omit<WeekApproval, 'id'> = {
        userId: person.user.id,
        weekKey: week,
        status: 'APPROVED',
        approvedBy: profile.id,
        approvedByName: profile.name,
        approvedAt: Date.now(),
        totalMinutes: target.reduce((s, b) => s + b.minutes, 0),
        totalCost: Math.round(totalCost * 100) / 100,
      }
      batch.set(doc(db, COL.weeks, `${person.user.id}_${week}`), approval)
      await batch.commit()
      await audit(profile, 'semana', `${person.user.id}_${week}`, 'aprobar', null, approval)
      setMsg(
        `Semana de ${person.user.name} aprobada: ${fmtHM(approval.totalMinutes)}.` +
          (missing ? ` Atención: ${missing} bloque(s) sin costo porque el nivel ${person.user.level ?? '(sin nivel)'} no tiene costo vigente.` : '')
      )
    })

  const returnBlocks = () =>
    wrap(async () => {
      if (!toReturn.size) throw new Error('Selecciona los bloques a devolver.')
      if (comment.trim().length < 3) throw new Error('Escribe un comentario para el contador.')
      const batch = writeBatch(db)
      for (const id of toReturn) batch.update(doc(db, COL.blocks, id), { status: 'PENDING', returnComment: comment.trim(), updatedAt: Date.now() })
      await batch.commit()
      await audit(profile, 'bloque', [...toReturn].join(','), 'devolver', { status: 'CONFIRMED' }, { status: 'PENDING', comentario: comment.trim() })
      setMsg(`${toReturn.size} bloque(s) devuelto(s) a la bandeja con tu comentario.`)
      setToReturn(new Set())
      setComment('')
    })

  // RN-07 simplificado: el coordinador reabre la semana para permitir correcciones.
  const reopen = () =>
    wrap(async () => {
      if (!person?.approval) return
      if (!window.confirm(`¿Reabrir la semana de ${person.user.name}? Sus bloques vuelven a Confirmado y se borra el costo congelado.`)) return
      // Bloques y semana en el mismo lote: las reglas no dejan desaprobar un bloque si la semana sigue aprobada (TT-12).
      const batch = writeBatch(db)
      for (const b of personBlocks.filter((x) => x.status === 'APPROVED'))
        batch.update(doc(db, COL.blocks, b.id), { status: 'CONFIRMED', frozenCost: null, frozenHourlyCost: null, frozenLevel: null, frozenCostId: null, approvedBy: '', approvedAt: null, updatedAt: Date.now() })
      batch.delete(doc(db, COL.weeks, `${person.user.id}_${week}`))
      await batch.commit()
      await audit(profile, 'semana', `${person.user.id}_${week}`, 'reabrir', person.approval, null)
      setMsg('Semana reabierta para corrección.')
    })

  const totals = rows.reduce((acc, r) => ({ confirmed: acc.confirmed + r.confirmed, pending: acc.pending + r.pending, approved: acc.approved + r.approved }), { confirmed: 0, pending: 0, approved: 0 })

  return (
    <div className="module-page">
      <h1>Aprobación semanal</h1>
      <p className="page-subtitle">Revisa las horas confirmadas de tu equipo, devuelve lo dudoso con un comentario y aprueba. Al aprobar se congela el costo y la semana se cierra.</p>

      <div className="tt-toolbar">
        <div className="tt-date">
          <button className="btn btn-ghost btn-sm" onClick={() => setWeek(addDays(week, -7))}>
            ◀
          </button>
          <strong>{fmtWeek(week)}</strong>
          <button className="btn btn-ghost btn-sm" onClick={() => setWeek(addDays(week, 7))} disabled={week >= weekKeyOf(todayKey())}>
            ▶
          </button>
          {week !== weekKeyOf(todayKey()) && (
            <button className="chip-btn" onClick={() => setWeek(weekKeyOf(todayKey()))}>
              Semana actual
            </button>
          )}
        </div>
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}
      <ErrorNote text={error || blocksQ.error || idleQ.error || weeksQ.error} />

      <div className="tt-stats">
        <Stat label="Confirmadas" value={fmtHM(totals.confirmed)} sub="por aprobar" />
        <Stat label="Sin conciliar" value={fmtHM(totals.pending)} tone={totals.pending ? 'warn' : undefined} />
        <Stat label="Aprobadas" value={fmtHM(totals.approved)} tone="ok" />
        <Stat label="Personas" value={rows.length} sub={closedWeeksLabel(rows.filter((r) => r.approval).length)} />
      </div>

      <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
        <thead>
          <tr>
            <th>Colaborador</th>
            <th className="num">Confirmadas</th>
            <th className="num">Sin conciliar</th>
            <th className="num">Aprobadas</th>
            <th>Días pendientes</th>
            <th className="num">Planeado</th>
            <th className="num">Desviación</th>
            <th>Salidas sin evidencia</th>
            <th>Estado</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const real = (r.confirmed + r.approved) / 60
            const dev = r.planned ? Math.round(((real - r.planned) / r.planned) * 100) : null
            return (
              <tr key={r.user.id} className={`tt-person ${selectedUser === r.user.id ? 'tt-selected' : ''}`} onClick={() => { setSelectedUser(r.user.id); setToReturn(new Set()) }}>
                <td>
                  <strong>{r.user.name}</strong>
                  <div className="muted">Nivel {r.user.level ?? '—'}</div>
                </td>
                <td className="num">{fmtHM(r.confirmed)}</td>
                <td className="num">{r.pending ? <span className="tt-neg">{fmtHM(r.pending)}</span> : '0:00'}</td>
                <td className="num">{fmtHM(r.approved)}</td>
                <td>{r.pendingDays.length ? r.pendingDays.map(fmtDay).join(', ') : <span className="muted">Ninguno</span>}</td>
                <td className="num">{r.planned ? `${r.planned} h` : '—'}</td>
                <td className="num">{dev === null ? '—' : <span className={dev > 15 ? 'tt-neg' : ''}>{dev > 0 ? '+' : ''}{dev}%</span>}</td>
                <td>{r.idleNoEvidence ? <span className="pill tt-warn">{r.idleNoEvidence}</span> : <span className="muted">0</span>}</td>
                <td>
                  <span className={`pill ${STATE_PILL[r.state].tone}`} title={STATE_PILL[r.state].title}>
                    {STATE_PILL[r.state].label}
                  </span>
                </td>
              </tr>
            )
          })}
          {!rows.length && (
            <tr>
              <td colSpan={9} className="muted">
                No hay colaboradores en tu equipo. Asígnales coordinador en Configuración del tracker → Colaboradores.
              </td>
            </tr>
          )}
        </tbody>
      </table></div>

      {person && (
        <div className="card" style={{ marginTop: '1.2rem' }}>
          <h2>
            {person.user.name} · {fmtWeek(week)}
            <small>
              {fmtHM(person.confirmed)} confirmadas · {fmtHM(person.approved)} aprobadas
            </small>
          </h2>

          {person.approval ? (
            <div className="alert alert-info">
              Aprobada por {person.approval.approvedByName} el {new Date(person.approval.approvedAt).toLocaleString('es-MX')} · costo congelado {money(person.approval.totalCost)}.{' '}
              <button className="chip-btn" disabled={busy} onClick={reopen}>
                Reabrir para corrección
              </button>
            </div>
          ) : person.state === 'APPROVED_NO_RECORD' ? (
            <div className="alert alert-info">Horas ya aprobadas, pero la semana no tiene registro de aprobación (datos de prueba anteriores): no hay aprobación que reabrir.</div>
          ) : (
            <div className="tt-toolbar">
              <button className="btn" disabled={busy || !!person.pendingDays.length || !person.confirmed} onClick={approve} title={person.pendingDays.length ? 'Hay días sin conciliar' : ''}>
                Aprobar semana
              </button>
              {weekInProgress(week, todayKey()) && <span className="muted">Semana en curso: termina el {fmtDay(weekEnd(week))}.</span>}
              {person.pendingDays.length > 0 && <span className="overdue">No se puede aprobar: faltan {person.pendingDays.map(fmtDay).join(', ')}.</span>}
              <span className="push-right">
                <input className="field" style={{ minWidth: 280 }} placeholder="Comentario para devolver (ej. Este tiempo es de Cliente B)" value={comment} onChange={(e) => setComment(e.target.value)} />
                <button className="btn btn-ghost" disabled={busy || !toReturn.size} onClick={returnBlocks}>
                  Devolver {toReturn.size || ''}
                </button>
              </span>
            </div>
          )}

          {days.map((d) => {
            const list = personBlocks.filter((b) => b.date === d)
            const idle = personIdle.filter((p) => p.date === d)
            if (!list.length && !idle.length) return null
            return (
              <div key={d} style={{ marginBottom: '1rem' }}>
                <h3 style={{ fontSize: '.95rem', textTransform: 'capitalize', margin: '.6rem 0' }}>
                  {fmtDay(d)} · {fmtHM(list.reduce((s, b) => s + b.minutes, 0))}
                </h3>
                <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table">
                  <tbody>
                    {list.map((b) => (
                      <tr key={b.id}>
                        <td style={{ width: 28 }}>
                          <input
                            type="checkbox"
                            disabled={b.status !== 'CONFIRMED' || !!person.approval}
                            checked={toReturn.has(b.id)}
                            onChange={(e) =>
                              setToReturn((s) => {
                                const n = new Set(s)
                                if (e.target.checked) n.add(b.id)
                                else n.delete(b.id)
                                return n
                              })
                            }
                          />
                        </td>
                        <td className="tt-time">
                          {fmtClock(b.start)}–{fmtClock(b.end)}
                        </td>
                        <td>{clientById.get(b.clientId)?.name ?? <span className="tt-neg">Sin cliente</span>}</td>
                        <td>{PROCESS_LABEL[b.process]}</td>
                        <td>
                          {b.tools[0]?.title ?? b.note}
                          {b.adjustReason && <div className="muted">Ajuste: {b.adjustReason} (medido {fmtHM(b.minutesMeasured)})</div>}
                          {b.isRework && <div className="muted">Retrabajo: {b.reworkCause}</div>}
                          {b.returnComment && <div className="tt-neg">Devuelto: {b.returnComment}</div>}
                        </td>
                        <td className="num">{fmtHM(b.minutes)}</td>
                        <td>
                          <StatusPill status={b.status} />
                        </td>
                        <td className="num">{b.frozenCost != null ? money(b.frozenCost) : ''}</td>
                      </tr>
                    ))}
                    {idle.map((p) => (
                      <tr key={p.id} style={{ background: '#fff7ed' }}>
                        <td />
                        <td className="tt-time">
                          {fmtClock(p.start)}–{fmtClock(p.end)}
                        </td>
                        <td colSpan={2}>
                          <strong>Inactividad {fmtHM(p.minutes)}</strong>
                          <div className="muted">{IDLE_RESOLUTION_LABEL[p.resolution]}</div>
                        </td>
                        <td>
                          {p.reason ? IDLE_REASON_LABEL[p.reason] : <span className="tt-neg">Sin motivo</span>}
                          {p.reasonNote && <div className="muted">{p.reasonNote}</div>}
                          {p.needsReview && <div className="pill tt-warn">Salida sin evidencia</div>}
                        </td>
                        <td colSpan={3}>
                          <EvidenceView evidence={p.evidence} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
