// CU-03 Conciliar el día (bandeja del contador) + CU-04 resolver inactividad + CU-05 actividad manual.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { where } from 'firebase/firestore'
import { useAuth } from '../../../hooks/useAuth'
import type { ClassificationRule, IdlePeriod, TrackerBlock, TrackerEvent, WeekApproval, WorkOrder } from '../types'
import { COL, processDay, useLive, useParams } from '../data'
import { addDays, dayFromParam, fmtClock, fmtDay, fmtHM, toDateKey, todayKey, weekKeyOf } from '../engine/dates'
import { dayBlockers, planIdlePeriods, processMessage, validateDay } from '../engine/consolidate'
import { isExcluded, suggestPattern } from '../engine/classify'
import { ErrorNote, Stat, useClients } from '../ui'
import BlockCard from './BlockCard'
import IdleCard from './IdleCard'
import { AdjustModal, FlagsModal, ManualModal, RuleModal, SplitModal } from './Modals'
import * as act from './actions'
import { errorText } from './errors'
import { buildSimulatedDay, writeSimulatedDay } from '../simulator'

type ModalState =
  | { kind: 'adjust'; block: TrackerBlock }
  | { kind: 'split'; block: TrackerBlock }
  | { kind: 'flags'; block: TrackerBlock }
  | { kind: 'rule'; block: TrackerBlock }
  | { kind: 'manual' }
  | null

export default function InboxPage() {
  const { profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const date = dayFromParam(params.get('date'))
  const setDate = (d: string) => setParams({ date: d })
  const uid = profile?.id ?? null
  const weekKey = weekKeyOf(date)

  const { clients, byId } = useClients()
  const trackerParams = useParams()
  const blocksQ = useLive<TrackerBlock>(COL.blocks, uid ? [where('userId', '==', uid), where('date', '==', date)] : null, [uid, date])
  const idleQ = useLive<IdlePeriod>(COL.idle, uid ? [where('userId', '==', uid), where('date', '==', date)] : null, [uid, date])
  const eventsQ = useLive<TrackerEvent>(COL.events, uid ? [where('userId', '==', uid), where('date', '==', date)] : null, [uid, date])
  const ordersQ = useLive<WorkOrder>(COL.orders, uid ? [] : null, [uid])
  const rulesQ = useLive<ClassificationRule>(COL.rules, uid ? [] : null, [uid])
  // La aprobación se lee con una consulta: la regla deja listar las propias aunque la semana no esté aprobada
  // (leer el documento directo se rechaza cuando no existe y el aviso de semana cerrada no llegaba en vivo).
  const approvalQ = useLive<WeekApproval>(COL.weeks, uid ? [where('userId', '==', uid), where('weekKey', '==', weekKey)] : null, [uid, weekKey])
  const approval = approvalQ.items[0] ?? null
  // RF-CON-07: otros días de la semana que siguen sin conciliar.
  const weekBlocksQ = useLive<TrackerBlock>(COL.blocks, uid ? [where('userId', '==', uid), where('weekKey', '==', weekKey)] : null, [uid, weekKey])
  const weekIdleQ = useLive<IdlePeriod>(COL.idle, uid ? [where('userId', '==', uid), where('weekKey', '==', weekKey)] : null, [uid, weekKey])

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [modal, setModal] = useState<ModalState>(null)
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [processing, setProcessing] = useState(false)
  const lock = useRef(false)

  const locked = !!approval && approval.weekKey === weekKey
  const blocks = useMemo(() => [...blocksQ.items].sort((a, b) => a.start - b.start), [blocksQ.items])
  const idle = useMemo(() => [...idleQ.items].sort((a, b) => a.start - b.start), [idleQ.items])
  const eventsById = useMemo(() => new Map(eventsQ.items.map((e) => [e.id, e])), [eventsQ.items])
  const used = useMemo(() => new Set(blocks.flatMap((b) => b.eventIds)), [blocks])
  // Lo que todavía produciría algo: actividad no excluida sin bloque, o inactividad (trozos unidos,
  // con el mismo cálculo que processDay) que crea o alarga un periodo.
  const idlePlan = useMemo(
    () => planIdlePeriods(eventsQ.items, idle, uid ?? '', trackerParams.idleThresholdMin),
    [eventsQ.items, idle, uid, trackerParams.idleThresholdMin]
  )
  const pendingEvents =
    eventsQ.items.filter(
      (e) => e.kind !== 'IDLE' && e.durationSec >= 60 && !used.has(e.id) && !isExcluded(e, trackerParams.excludedApps, trackerParams.excludedDomains)
    ).length +
    idlePlan.create.length +
    idlePlan.extend.length

  // Las validaciones solo se muestran; errorText manda a la consola únicamente lo inesperado.
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setError('')
    try {
      await fn()
      if (ok) setMsg(ok)
    } catch (e) {
      setError(errorText(e))
    }
  }

  // Tarjetas y ventanas muestran su propio error; al guardar bien se limpian los avisos de la página
  // para que no quede uno viejo, como el de «No se puede confirmar el día» (#1).
  const saved = async (fn: () => Promise<unknown>, ok = '') => {
    await fn()
    setError('')
    setMsg(ok)
  }

  // CU-02: al llegar eventos nuevos se clasifican y englobán solos.
  const process = async (manual = false) => {
    if (!profile || lock.current || locked) return
    lock.current = true
    setProcessing(true)
    try {
      const r = await processDay(profile.id, date, { clients, rules: rulesQ.items, orders: ordersQ.items, params: trackerParams })
      if (manual || r.created + r.updated + r.idle) setMsg(processMessage(r))
    } catch (e) {
      setError('No se pudo procesar la actividad. ' + errorText(e, ''))
    } finally {
      lock.current = false
      setProcessing(false)
    }
  }

  useEffect(() => {
    if (!blocksQ.loading && !idleQ.loading && !eventsQ.loading && pendingEvents > 0 && clients.length && !locked) void process()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEvents, blocksQ.loading, idleQ.loading, eventsQ.loading, clients.length, locked])

  useEffect(() => setSelected(new Set()), [date])

  if (!profile) return null

  const live = blocks.filter((b) => b.status !== 'DISCARDED')
  const total = live.reduce((s, b) => s + b.minutes, 0)
  const confirmed = live.filter((b) => b.status === 'CONFIRMED' || b.status === 'APPROVED').reduce((s, b) => s + b.minutes, 0)
  const toReview = live.filter((b) => ['SUGGESTED', 'UNCLASSIFIED', 'PENDING'].includes(b.status))
  const hasConfirmed = live.some((b) => b.status === 'CONFIRMED')
  const blockers = dayBlockers(toReview, idle)
  const otherPendingDays = [
    ...new Set([
      ...weekBlocksQ.items.filter((b) => ['SUGGESTED', 'UNCLASSIFIED', 'PENDING'].includes(b.status)).map((b) => b.date),
      ...weekIdleQ.items.filter((p) => p.resolution === 'PENDING').map((p) => p.date),
    ]),
  ]
    .filter((d) => d !== date && d <= todayKey())
    .sort()
  const lateToday = date === todayKey() && new Date().getHours() >= 18 && (toReview.length > 0 || idle.some((p) => p.resolution === 'PENDING'))
  const dayError = validateDay(total, date, todayKey())
  const unclassified = live.filter((b) => !b.clientId).length

  const confirmDay = () =>
    run(async () => {
      if (blockers.length) throw new Error(`No se puede confirmar el día: ${blockers.join(' y ')}.`)
      if (dayError) throw new Error(dayError)
      const n = await act.confirmBlocks(profile, toReview)
      setMsg(`Día confirmado: ${n} bloque(s).`)
    })

  // Un bloque confirmado o descartado con su propio botón se queda marcado: ya no cuenta como seleccionado.
  const selectedBlocks = toReview.filter((b) => selected.has(b.id))

  const simulate = () =>
    run(async () => {
      const evs = buildSimulatedDay(clients, profile.id, date, 'PC-DEMO')
      if (!evs.length) throw new Error('Primero registra al menos un cliente activo.')
      await writeSimulatedDay(evs)
      setMsg(`Se simularon ${evs.length} eventos de una jornada típica. Se están clasificando…`)
    })

  return (
    <div className="module-page">
      <h1>Mi bandeja del día</h1>
      <p className="page-subtitle">Revisa lo que capturó tu PC, corrige lo necesario y confirma el día. Solo las horas aprobadas por tu coordinador cuentan para el costeo.</p>

      <div className="tt-toolbar">
        <div className="tt-date">
          <button className="btn btn-ghost btn-sm" onClick={() => setDate(addDays(date, -1))} aria-label="Día anterior">
            ◀
          </button>
          <strong>{fmtDay(date)}</strong>
          <button className="btn btn-ghost btn-sm" onClick={() => setDate(addDays(date, 1))} disabled={date >= todayKey()} aria-label="Día siguiente">
            ▶
          </button>
          <input type="date" className="field" value={date} max={todayKey()} onChange={(e) => e.target.value && setDate(e.target.value)} />
          {date !== todayKey() && (
            <button className="chip-btn" onClick={() => setDate(todayKey())}>
              Hoy
            </button>
          )}
        </div>
        <div className="push-right">
          <button className="btn btn-ghost btn-sm" onClick={() => process(true)} disabled={processing || locked}>
            {processing ? 'Procesando…' : `Procesar actividad${pendingEvents ? ` (${pendingEvents})` : ''}`}
          </button>
          {!locked && (
            <button className="btn btn-ghost btn-sm" onClick={() => setModal({ kind: 'manual' })}>
              + Actividad manual
            </button>
          )}
          {!locked && eventsQ.items.length === 0 && (
            <button className="btn btn-ghost btn-sm" onClick={simulate} title="Genera eventos de prueba como los enviaría el agente">
              Simular jornada (demo)
            </button>
          )}
          {selectedBlocks.length >= 2 && (
            <button className="btn btn-ghost btn-sm" onClick={() => run(() => act.merge(profile, selectedBlocks, idle).then(() => setSelected(new Set())), 'Bloques fusionados.')}>
              Fusionar {selectedBlocks.length}
            </button>
          )}
          {selectedBlocks.length >= 1 && (
            <button className="btn btn-ghost btn-sm" onClick={() => run(() => act.confirmBlocks(profile, selectedBlocks).then(() => setSelected(new Set())), 'Bloques confirmados.')}>
              Confirmar seleccionados
            </button>
          )}
          {!locked && (
            <button className="btn btn-sm" onClick={confirmDay} disabled={!toReview.length} title={blockers.join(' · ')}>
              Confirmar todo el día
            </button>
          )}
        </div>
      </div>

      {locked && (
        <div className="alert alert-info">
          Semana aprobada por {approval?.approvedByName} el {fmtDay(toDateKey(approval!.approvedAt))} a las {fmtClock(approval!.approvedAt)}. Está cerrada para edición; si necesitas corregirla pide a tu coordinador que la reabra (RF-APR-03).
        </div>
      )}
      {msg && (
        <div className="alert alert-success" onClick={() => setMsg('')}>
          {msg}
        </div>
      )}
      <ErrorNote text={error || blocksQ.error || idleQ.error || eventsQ.error} />
      {!locked && otherPendingDays.length > 0 && (
        <div className="alert alert-warning">
          Tienes días sin conciliar esta semana:{' '}
          {otherPendingDays.map((d, i) => (
            <React.Fragment key={d}>
              {i > 0 && ', '}
              <button className="chip-btn" onClick={() => setDate(d)}>
                {fmtDay(d)}
              </button>
            </React.Fragment>
          ))}
          . Tu coordinador no puede aprobar la semana hasta que los confirmes.
        </div>
      )}
      {!locked && lateToday && <div className="alert alert-warning">Ya son más de las 18:00: revisa y confirma tu día antes de salir (RF-CON-07).</div>}
      {!locked && blockers.length > 0 && <div className="alert alert-info">Para confirmar el día falta resolver: {blockers.join(' y ')}.</div>}

      <div className="tt-stats">
        <Stat label="Tiempo del día" value={fmtHM(total)} sub={`${live.length} bloques`} />
        <Stat label="Confirmado" value={fmtHM(confirmed)} tone={confirmed && confirmed === total && !blockers.length ? 'ok' : undefined} />
        <Stat label="Por revisar" value={toReview.length} sub={unclassified ? `${unclassified} sin cliente` : 'todos con cliente'} tone={unclassified ? 'warn' : undefined} />
        <Stat label="Inactividad" value={fmtHM(idle.reduce((s, p) => s + p.minutes, 0))} sub={`${idle.filter((p) => p.resolution === 'PENDING').length} sin motivo`} tone={idle.some((p) => p.resolution === 'PENDING') ? 'warn' : undefined} />
      </div>

      {idle.length > 0 && (
        <>
          <div className="tt-section">
            <h2>Inactividad y salidas</h2>
            <span className="muted">Toda inactividad de {trackerParams.idleThresholdMin} min o más necesita motivo (RN-19).</span>
          </div>
          {idle.map((p) => (
            <IdleCard key={p.id} period={p} clients={clients} locked={locked} hasConfirmed={hasConfirmed} onSave={(d) => saved(() => act.resolveIdle(profile, p, d, blocks, idle))} />
          ))}
        </>
      )}

      <div className="tt-section">
        <h2>Bloques de trabajo</h2>
        <span className="muted">Los bloques en ámbar no tienen cliente.</span>
      </div>
      {blocksQ.loading ? (
        <div className="empty-state">Cargando…</div>
      ) : blocks.length === 0 ? (
        <div className="empty-state">
          No hay actividad registrada este día. Abre el agente de captura en tu PC, registra una actividad manual o usa «Simular jornada (demo)».
        </div>
      ) : (
        blocks.map((b) => (
          <BlockCard
            key={b.id}
            block={b}
            clients={clients}
            orders={ordersQ.items}
            events={eventsById}
            locked={locked}
            selected={selected.has(b.id)}
            onSelect={(v) =>
              setSelected((s) => {
                const n = new Set(s)
                if (v) n.add(b.id)
                else n.delete(b.id)
                return n
              })
            }
            onReassign={(d) =>
              run(async () => {
                const prevClient = b.clientId
                await act.reassign(profile, b, d)
                // El trabajo en servidor se liga por la orden planeada (RF-CLA-04): una regla por título no aplicaría.
                const process = d.process ?? b.process
                if (d.clientId && d.clientId !== prevClient && b.tools.length && process !== 'TRABAJO_SERVIDOR') setModal({ kind: 'rule', block: { ...b, ...d } as TrackerBlock })
                const twin = d.clientId && blocks.find((x) => x.id !== b.id && x.clientId === d.clientId && x.process === (d.process ?? b.process) && ['SUGGESTED', 'PENDING'].includes(x.status))
                if (twin) setMsg(`Hay otro bloque de ${byId.get(d.clientId!)?.name} con el mismo proceso: selecciónalos y usa «Fusionar» si es el mismo trabajo (RF-CON-09).`)
              })
            }
            onConfirm={() => run(() => act.confirmBlocks(profile, [b]))}
            onUnconfirm={() => run(() => act.unconfirm(profile, b))}
            onSplit={() => setModal({ kind: 'split', block: b })}
            onAdjust={() => setModal({ kind: 'adjust', block: b })}
            onFlags={() => setModal({ kind: 'flags', block: b })}
            onDiscard={() => {
              if (window.confirm('¿Descartar este bloque? Queda fuera de todo reporte y no podrás deshacerlo (RN-18).')) void run(() => act.discard(profile, b))
            }}
          />
        ))
      )}

      {modal?.kind === 'adjust' && <AdjustModal block={modal.block} onClose={() => setModal(null)} onSave={(m, r) => saved(() => act.adjustMinutes(profile, modal.block, m, r, idle))} />}
      {modal?.kind === 'split' && <SplitModal block={modal.block} clients={clients} onClose={() => setModal(null)} onSave={(part, c, p) => saved(() => act.split(profile, modal.block, part, c, p, idle))} />}
      {modal?.kind === 'flags' && <FlagsModal block={modal.block} onClose={() => setModal(null)} onSave={(d) => saved(() => act.updateBlock(profile, modal.block, d, 'marcar'))} />}
      {modal?.kind === 'rule' && (
        <RuleModal
          block={modal.block}
          clientName={byId.get(modal.block.clientId)?.name ?? ''}
          initialPattern={suggestPattern(modal.block)}
          onClose={() => setModal(null)}
          onSave={(kind, pattern) =>
            saved(() => act.learnRule(profile, kind, pattern, modal.block.clientId, '', modal.block.tools[0]?.app), 'Regla guardada: se aplicará en la siguiente clasificación.')
          }
        />
      )}
      {modal?.kind === 'manual' && (
        <ManualModal
          date={date}
          clients={clients}
          orders={ordersQ.items}
          onClose={() => setModal(null)}
          onSave={(d) => saved(() => act.createManual(profile, { ...d, userId: profile.id, date }), 'Actividad registrada.')}
        />
      )}
    </div>
  )
}
