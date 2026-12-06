// RF-ADM-07 (CU-13, IE-03): catálogos del proveedor y envío de horas aprobadas. Solo ADMIN y SUPERUSER.
// Todo pasa por una vista previa: importar no escribe nada hasta «Aplicar» y enviar manda exactamente lo que se ve.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import type { AppUser, Client } from '../../../models'
import { audit } from '../data'
import { fmtDay, fmtHM, fmtMonth, monthOf, shiftMonth, todayKey } from '../engine/dates'
import type { ProcessKey, TaxpayerType } from '../types'
import { PROCESS_LABEL, TAXPAYER_LABEL } from '../types'
import { ErrorNote, money, Stat } from '../ui'
import type { ApprovedHoursReceipt } from './contract'
import type { ExportGroup, ExportPreview } from './exportHours'
import { buildPayload, loadExportPreview, sendApprovedHours } from './exportHours'
import { firestoreStore } from './firestoreStore'
import type { ClientAction, ClientResolution, FieldChange, UserAction } from './importPlan'
import type { FeeSnapshot } from './importPlan'
import { importClients, importUsers, planClientImport, planUserImport, readClientFees } from './importPlan'
import { DEFAULT_PROVIDER_URL, DEMO_PROVIDER_URL, providerApi, providerLabel } from './providerClient'
import type { SyncDeps } from './store'
import './providerSync.css'

const deps: SyncDeps = { api: providerApi, store: firestoreStore, audit }

type Tab = 'clients' | 'users' | 'hours'
const TABS: [Tab, string][] = [
  ['clients', 'Clientes'],
  ['users', 'Colaboradores'],
  ['hours', 'Horas aprobadas'],
]

function errorText(e: unknown): string {
  if ((e as { code?: unknown } | null)?.code === 'permission-denied') {
    return 'Firestore rechazó la operación: solo una cuenta ADMIN o SUPERUSER activa puede importar o exportar.'
  }
  return e instanceof Error ? e.message : String(e)
}

// ===== Formato de los cambios =====
const CLIENT_FIELD: Record<string, string> = {
  name: 'Razón social',
  rfc: 'RFC',
  type: 'Tipo',
  email: 'Correo',
  phone: 'Teléfono',
  status: 'Estatus',
  monthlyFee: 'Iguala mensual',
  taxpayerTypes: 'Regímenes',
}
const USER_FIELD: Record<string, string> = { name: 'Nombre', phone: 'Teléfono', position: 'Puesto', level: 'Nivel', weeklyHours: 'Horas por semana' }
const CLIENT_TYPE: Record<string, string> = { LEGAL_ENTITY: 'Persona moral', PHYSICAL_PERSON: 'Persona física' }
const CLIENT_STATUS: Record<string, string> = { ACTIVE: 'Activo', PAUSED: 'Pausa', INACTIVE: 'Inactivo' }

function fmtValue(field: string, v: unknown): string {
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) return '—'
  if (Array.isArray(v)) return v.map((t) => TAXPAYER_LABEL[t as TaxpayerType] ?? String(t)).join(', ')
  if (field === 'monthlyFee') return money(Number(v))
  if (field === 'type') return CLIENT_TYPE[String(v)] ?? String(v)
  if (field === 'status') return CLIENT_STATUS[String(v)] ?? String(v)
  if (field === 'weeklyHours') return `${String(v)} h`
  return String(v)
}

const CLIENT_ACTION: Record<ClientAction, [string, string]> = {
  conflict: ['Por decidir', 'warn'],
  invalid: ['No se importa', 'off'],
  create: ['Nuevo', 'ok'],
  update: ['Actualizar', 'tt-info'],
  unchanged: ['Sin cambios', 'neutral'],
}
const CLIENT_ORDER: ClientAction[] = ['conflict', 'invalid', 'create', 'update', 'unchanged']

const USER_ACTION: Record<UserAction, [string, string]> = {
  conflict: ['Conflicto', 'warn'],
  forbidden: ['Sin permiso', 'off'],
  invalid: ['No se importa', 'off'],
  missing: ['Por dar de alta', 'warn'],
  update: ['Actualizar', 'tt-info'],
  unchanged: ['Sin cambios', 'neutral'],
  skipped: ['Baja', 'neutral'],
}
const USER_ORDER: UserAction[] = ['conflict', 'forbidden', 'invalid', 'update', 'unchanged', 'skipped', 'missing']

const MATCH_LABEL: Record<string, string> = { RFC: 'Por RFC', NAME: 'Por razón social (no tenía RFC)', LINK: 'Vinculado por ti' }

/** Ordena por acción sin perder la posición original (sirve de key estable). */
function sortByAction<A extends string, T extends { action: A }>(items: T[], order: A[]): { item: T; n: number }[] {
  return items.map((item, n) => ({ item, n })).sort((a, b) => order.indexOf(a.item.action) - order.indexOf(b.item.action) || a.n - b.n)
}

function ActionPill({ label, tone }: { label: string; tone: string }) {
  return <span className={`pill ${tone}`}>{label}</span>
}

function Changes({ changes, labels, created }: { changes: FieldChange[]; labels: Record<string, string>; created?: boolean }) {
  const shown = created ? changes.filter((c) => c.field !== 'name' && c.field !== 'rfc') : changes
  if (!shown.length) return <span className="muted">—</span>
  return (
    <ul className="pv-changes">
      {shown.map((c) => (
        <li key={c.field}>
          <span className="muted">{labels[c.field] ?? c.field}:</span>{' '}
          {created ? (
            fmtValue(c.field, c.after)
          ) : (
            <>
              <s>{fmtValue(c.field, c.before)}</s> → <strong>{fmtValue(c.field, c.after)}</strong>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

function Notes({ reason, warnings }: { reason: string; warnings: string[] }) {
  if (!reason && !warnings.length) return <span className="muted">—</span>
  return (
    <div className="pv-notes">
      {reason && <div>{reason}</div>}
      {warnings.map((w) => (
        <div key={w} className="pv-warn">
          ⚠ {w}
        </div>
      ))}
    </div>
  )
}

/** Carga una sola vez, la primera vez que la pestaña se abre. */
function useFirstOpen(active: boolean, load: () => void) {
  const opened = useRef(false)
  useEffect(() => {
    if (active && !opened.current) {
      opened.current = true
      load()
    }
  }, [active, load])
}

// ===== Conexión =====
function ConnectionBar() {
  const [state, setState] = useState<{ kind: 'idle' | 'testing' | 'ok' | 'error'; text: string }>({ kind: 'idle', text: '' })
  const test = async () => {
    setState({ kind: 'testing', text: '' })
    try {
      setState({ kind: 'ok', text: `Conectado · contrato ${await providerApi.ping()}` })
    } catch (e) {
      setState({ kind: 'error', text: errorText(e) })
    }
  }
  const local = providerApi.baseUrl === DEFAULT_PROVIDER_URL
  const demo = providerApi.baseUrl === DEMO_PROVIDER_URL
  return (
    <div className="card pv-connection">
      <div>
        <span className="muted">Proveedor:</span> <code>{providerLabel(providerApi)}</code>
      </div>
      {state.kind === 'ok' && <span className="pill ok">{state.text}</span>}
      <button className="btn btn-ghost btn-sm" onClick={() => void test()} disabled={state.kind === 'testing'}>
        {state.kind === 'testing' ? 'Probando…' : 'Probar conexión'}
      </button>
      <p className="muted pv-hint">
        {demo ? (
          <>
            No necesita servidor: los catálogos salen de los datos de prueba incluidos en la app y las horas enviadas se guardan en memoria mientras la
            pestaña esté abierta. Para un proveedor real define <code>VITE_PROVIDER_URL</code>.
          </>
        ) : local ? (
          <>
            Es el simulador local. Arráncalo con <code>node provider-mock/server.mjs</code>; para otra dirección define <code>VITE_PROVIDER_URL</code>.
          </>
        ) : (
          <>
            Dirección tomada de <code>VITE_PROVIDER_URL</code>.
          </>
        )}
      </p>
      {state.kind === 'error' && (
        <div className="pv-full">
          <ErrorNote text={state.text} />
        </div>
      )}
    </div>
  )
}

// ===== Clientes =====
function ClientsTab({ actor, active }: { actor: AppUser; active: boolean }) {
  const [src, setSrc] = useState<{ raw: unknown[]; existing: Client[]; fees: FeeSnapshot } | null>(null)
  const [resolutions, setResolutions] = useState<Record<string, ClientResolution>>({})
  const [busy, setBusy] = useState<'' | 'loading' | 'applying'>('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [showUnchanged, setShowUnchanged] = useState(false)

  const load = useCallback(async () => {
    setBusy('loading')
    setError('')
    try {
      const [raw, existing, fees] = await Promise.all([deps.api.getClients(), deps.store.listClients(), readClientFees(deps)])
      setSrc({ raw, existing, fees })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }, [])
  useFirstOpen(active, () => void load())

  // Las opciones de cada conflicto salen del plan sin decisiones, para poder cambiar de opinión.
  const basePlan = useMemo(() => (src ? planClientImport(src.raw, src.existing, {}, src.fees) : null), [src])
  const plan = useMemo(() => (src ? planClientImport(src.raw, src.existing, resolutions, src.fees) : null), [src, resolutions])
  const choices = useMemo(() => new Map((basePlan?.items ?? []).filter((i) => i.action === 'conflict' && i.candidates.length > 0).map((i) => [i.rfc, i.candidates])), [basePlan])
  const existingById = useMemo(() => new Map((src?.existing ?? []).map((c) => [c.id, c])), [src])

  const choose = (rfc: string, value: string) =>
    setResolutions((prev) => {
      const next = { ...prev }
      if (value === 'create') next[rfc] = { kind: 'create' }
      else if (value.startsWith('link:')) next[rfc] = { kind: 'link', clientId: value.slice(5) }
      else delete next[rfc]
      return next
    })

  const apply = async () => {
    if (!plan) return
    setBusy('applying')
    setError('')
    setDone('')
    try {
      const applied = await importClients(deps, actor, resolutions)
      const c = applied.counts
      const parts = [`${c.create} nuevo(s)`, `${c.update} actualizado(s)`, `${c.unchanged} sin cambios`]
      if (c.conflict) parts.push(`${c.conflict} por decidir`)
      if (c.invalid) parts.push(`${c.invalid} sin importar por datos inválidos`)
      const moved = CLIENT_ORDER.some((k) => c[k] !== plan.counts[k])
      setDone(`Importación aplicada: ${parts.join(', ')}. Quedó en la bitácora.${moved ? ' El catálogo cambió desde la vista previa; se aplicó la versión más reciente.' : ''}`)
      setResolutions({})
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  const counts = plan?.counts
  const pending = counts ? counts.create + counts.update : 0
  const rows = plan ? sortByAction(plan.items, CLIENT_ORDER).filter(({ item }) => showUnchanged || item.action !== 'unchanged') : []

  return (
    <section hidden={!active}>
      <div className="tt-toolbar">
        <button
          className="btn btn-ghost btn-sm"
          disabled={!!busy}
          onClick={() => {
            setDone('')
            void load()
          }}
        >
          {busy === 'loading' ? 'Leyendo…' : 'Revisar de nuevo'}
        </button>
        <label className="pv-check">
          <input type="checkbox" checked={showUnchanged} onChange={(e) => setShowUnchanged(e.target.checked)} /> Mostrar los que no cambian
        </label>
        <div className="push-right">
          <button className="btn btn-sm" disabled={!!busy || !pending} onClick={() => void apply()}>
            {busy === 'applying' ? 'Aplicando…' : `Aplicar importación (${counts?.create ?? 0} nuevos, ${counts?.update ?? 0} actualizaciones)`}
          </button>
        </div>
      </div>
      <ErrorNote text={error} />
      {done && <div className="alert alert-success">{done}</div>}
      {plan?.feeError && <div className="alert alert-warning">⚠ {plan.feeError}</div>}

      {counts && (
        <div className="tt-stats">
          <Stat label="Nuevos" value={counts.create} sub="se crean en Clientes" />
          <Stat label="Por actualizar" value={counts.update} />
          <Stat label="Sin cambios" value={counts.unchanged} />
          <Stat label="Por decidir" value={counts.conflict} tone={counts.conflict ? 'warn' : undefined} sub="no se importan hasta que elijas" />
          <Stat label="Inválidos" value={counts.invalid} tone={counts.invalid ? 'bad' : undefined} sub="se corrigen en el proveedor" />
        </div>
      )}
      <p className="muted pv-help">
        Se busca por RFC normalizado y, si el cliente de la plataforma aún no tiene RFC, por razón social. En el cliente solo se escriben razón social, RFC, tipo, correo,
        teléfono, estatus y regímenes; la iguala va a sus honorarios (clientFees), que solo ve la administración, y el paquete, la tarifa de extras y el ajuste anual se
        editan en Configuración del tracker. Los alias, rutas, responsables y CFDI por mes no se tocan.
      </p>

      {plan && (
        <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table pv-table">
          <thead>
            <tr>
              <th>Acción</th>
              <th>Cliente del proveedor</th>
              <th>En la plataforma</th>
              <th>Cambios</th>
              <th>Notas</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item: i, n }) => {
              const options = choices.get(i.rfc)
              const res = resolutions[i.rfc]
              const value = res ? (res.kind === 'link' ? `link:${res.clientId}` : 'create') : ''
              return (
                <tr key={n}>
                  <td>
                    <ActionPill label={CLIENT_ACTION[i.action][0]} tone={CLIENT_ACTION[i.action][1]} />
                  </td>
                  <td>
                    <strong>{i.label}</strong>
                    <div className="muted">{i.rfc || 'sin RFC'}</div>
                  </td>
                  <td>
                    {options ? (
                      <select className="field" value={value} onChange={(e) => choose(i.rfc, e.target.value)}>
                        <option value="">Sin decidir (no se importa)</option>
                        {options.map((c) => (
                          <option key={c.id} value={`link:${c.id}`}>
                            Es «{c.name}»{c.rfc ? ` (${c.rfc})` : ''}: actualizarlo
                          </option>
                        ))}
                        <option value="create">Es otro cliente: crearlo</option>
                      </select>
                    ) : i.clientId && i.action !== 'create' ? (
                      <>
                        <div>{existingById.get(i.clientId)?.name ?? i.clientId}</div>
                        <div className="muted">{MATCH_LABEL[i.matchedBy] ?? ''}</div>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <Changes changes={i.changes} labels={CLIENT_FIELD} created={i.action === 'create'} />
                  </td>
                  <td>
                    <Notes reason={i.reason} warnings={i.warnings} />
                  </td>
                </tr>
              )
            })}
            {!rows.length && (
              <tr>
                <td colSpan={5} className="muted">
                  {plan.items.length ? 'Todo está al día: no hay nada que importar.' : 'El proveedor no devolvió clientes.'}
                </td>
              </tr>
            )}
          </tbody>
        </table></div>
      )}
    </section>
  )
}

// ===== Colaboradores =====
function UsersTab({ actor, active }: { actor: AppUser; active: boolean }) {
  const [src, setSrc] = useState<{ raw: unknown[]; users: AppUser[] } | null>(null)
  const [busy, setBusy] = useState<'' | 'loading' | 'applying'>('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [copied, setCopied] = useState(false)
  const [showUnchanged, setShowUnchanged] = useState(false)

  const load = useCallback(async () => {
    setBusy('loading')
    setError('')
    try {
      const [raw, users] = await Promise.all([deps.api.getCollaborators(), deps.store.listUsers()])
      setSrc({ raw, users })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }, [])
  useFirstOpen(active, () => void load())

  const plan = useMemo(() => (src ? planUserImport(src.raw, src.users, actor) : null), [src, actor])

  const apply = async () => {
    setBusy('applying')
    setError('')
    setDone('')
    try {
      const c = (await importUsers(deps, actor)).counts
      const parts = [`${c.update} actualizado(s)`, `${c.unchanged} sin cambios`, `${c.missing} por dar de alta`]
      if (c.forbidden) parts.push(`${c.forbidden} sin permiso`)
      if (c.conflict + c.invalid) parts.push(`${c.conflict + c.invalid} con problemas`)
      setDone(`Importación aplicada: ${parts.join(', ')}. Quedó en la bitácora.`)
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  const counts = plan?.counts
  const missing = plan ? plan.items.filter((i) => i.action === 'missing') : []
  const rows = plan ? sortByAction(plan.items, USER_ORDER).filter(({ item }) => item.action !== 'missing' && (showUnchanged || item.action !== 'unchanged')) : []

  const copyEmails = async () => {
    try {
      await navigator.clipboard.writeText(missing.map((i) => i.email).join(', '))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('El navegador no dejó copiar al portapapeles; selecciona los correos de la tabla.')
    }
  }

  return (
    <section hidden={!active}>
      <div className="tt-toolbar">
        <button
          className="btn btn-ghost btn-sm"
          disabled={!!busy}
          onClick={() => {
            setDone('')
            void load()
          }}
        >
          {busy === 'loading' ? 'Leyendo…' : 'Revisar de nuevo'}
        </button>
        <label className="pv-check">
          <input type="checkbox" checked={showUnchanged} onChange={(e) => setShowUnchanged(e.target.checked)} /> Mostrar los que no cambian
        </label>
        <div className="push-right">
          <button className="btn btn-sm" disabled={!!busy || !counts?.update} onClick={() => void apply()}>
            {busy === 'applying' ? 'Aplicando…' : `Aplicar importación (${counts?.update ?? 0} actualizaciones)`}
          </button>
        </div>
      </div>
      <ErrorNote text={error} />
      {done && <div className="alert alert-success">{done}</div>}

      {counts && (
        <div className="tt-stats">
          <Stat label="Por actualizar" value={counts.update} />
          <Stat label="Sin cambios" value={counts.unchanged} />
          <Stat label="Por dar de alta" value={counts.missing} tone={counts.missing ? 'warn' : undefined} sub="no se crean cuentas desde aquí" />
          <Stat label="Sin permiso" value={counts.forbidden} tone={counts.forbidden ? 'warn' : undefined} sub="superusuarios" />
          <Stat label="Con problemas" value={counts.conflict + counts.invalid} tone={counts.conflict + counts.invalid ? 'bad' : undefined} />
        </div>
      )}
      <p className="muted pv-help">
        Se cruzan por correo y solo se actualizan nombre, teléfono, puesto, nivel y horas por semana. El nivel define el costo por hora de lo que se apruebe después; las
        horas ya aprobadas conservan su costo congelado.
      </p>

      {plan && (
        <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table pv-table">
          <thead>
            <tr>
              <th>Acción</th>
              <th>Colaborador</th>
              <th>Cambios</th>
              <th>Notas</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item: i, n }) => (
              <tr key={n}>
                <td>
                  <ActionPill label={USER_ACTION[i.action][0]} tone={USER_ACTION[i.action][1]} />
                </td>
                <td>
                  <strong>{i.label}</strong>
                  <div className="muted">{i.email || 'sin correo'}</div>
                </td>
                <td>
                  <Changes changes={i.changes} labels={USER_FIELD} />
                </td>
                <td>
                  <Notes reason={i.reason} warnings={i.warnings} />
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={4} className="muted">
                  {plan.items.length ? 'Nada que actualizar en las cuentas existentes.' : 'El proveedor no devolvió colaboradores.'}
                </td>
              </tr>
            )}
          </tbody>
        </table></div>
      )}

      {missing.length > 0 && (
        <>
          <div className="tt-section">
            <h2>Por dar de alta ({missing.length})</h2>
            <button className="chip-btn" onClick={() => void copyEmails()}>
              {copied ? 'Copiados' : 'Copiar correos'}
            </button>
          </div>
          <p className="muted pv-help">Créales su cuenta en Usuarios con este mismo correo y vuelve a importar para completar sus datos.</p>
          <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table pv-table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Correo</th>
                <th>Puesto</th>
                <th className="num">Nivel</th>
                <th className="num">Horas por semana</th>
                <th>Teléfono</th>
              </tr>
            </thead>
            <tbody>
              {missing.map((i) => (
                <tr key={i.email}>
                  <td>{i.label}</td>
                  <td>{i.email}</td>
                  <td>{i.provider?.position ?? '—'}</td>
                  <td className="num">{i.provider?.level ?? '—'}</td>
                  <td className="num">{i.provider?.weeklyHours ?? '—'}</td>
                  <td>{i.provider?.phone ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
      )}
    </section>
  )
}

// ===== Horas aprobadas =====
function GroupTable({ nameLabel, detailLabel, groups, missingDetail }: { nameLabel: string; detailLabel: string; groups: ExportGroup[]; missingDetail: string }) {
  return (
    <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table pv-table">
      <thead>
        <tr>
          <th>{nameLabel}</th>
          <th>{detailLabel}</th>
          <th className="num">Registros</th>
          <th className="num">Horas</th>
          <th className="num">Costo</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => (
          <tr key={g.key || '(interno)'}>
            <td>{g.name}</td>
            <td>{g.detail || (g.key ? <span className="pill tt-warn">{missingDetail}</span> : <span className="muted">—</span>)}</td>
            <td className="num">{g.items}</td>
            <td className="num">{fmtHM(g.minutes)}</td>
            <td className="num">{money(g.cost)}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  )
}

function ReceiptCard({ receipt }: { receipt: ApprovedHoursReceipt }) {
  const rejected = receipt.rechazados
  return (
    <div className={`alert ${rejected.length ? 'alert-warning' : 'alert-success'}`}>
      <div>
        <strong>Acuse {receipt.acuse}</strong> · {fmtMonth(receipt.periodo)}
      </div>
      <div>
        El proveedor recibió {receipt.recibidos} registro(s): {receipt.nuevos} nuevo(s), {receipt.actualizados} actualizado(s) y {receipt.duplicados} que ya tenía (no se
        suman dos veces){rejected.length ? `; rechazó ${rejected.length}` : ''}.
      </div>
      {rejected.length > 0 && (
        <ul>
          {rejected.map((r) => (
            <li key={`${r.indice}-${r.blockId}`}>
              Registro {r.indice + 1} ({r.blockId || 'sin id'}): {r.error}
            </li>
          ))}
        </ul>
      )}
      {(receipt.advertencias ?? []).map((w) => (
        <div key={w}>⚠ {w}</div>
      ))}
      <div>Quedó en la bitácora con tu usuario.</div>
    </div>
  )
}

function HoursTab({ actor, active }: { actor: AppUser; active: boolean }) {
  const thisMonth = monthOf(todayKey())
  const [month, setMonth] = useState(() => shiftMonth(thisMonth, -1)) // se suele enviar el mes que acaba de cerrar
  const [preview, setPreview] = useState<ExportPreview | null>(null)
  const [busy, setBusy] = useState<'' | 'loading' | 'sending'>('')
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<ApprovedHoursReceipt | null>(null)
  const request = useRef(0)
  const loadedFor = useRef('')

  const load = useCallback(async (m: string) => {
    const n = ++request.current
    loadedFor.current = m
    setBusy('loading')
    setError('')
    try {
      const p = await loadExportPreview(deps, m)
      if (n === request.current) setPreview(p)
    } catch (e) {
      if (n === request.current) {
        setPreview(null)
        setError(errorText(e))
      }
    } finally {
      if (n === request.current) setBusy('')
    }
  }, [])

  useEffect(() => {
    if (active && loadedFor.current !== month) void load(month)
  }, [active, month, load])

  const send = async () => {
    if (!preview?.items.length) return
    const t = preview.totals
    const ok = window.confirm(
      `¿Enviar ${t.items} registro(s) de ${fmtMonth(preview.month)} (${fmtHM(t.minutes)} h, ${money(t.cost)}) a ${providerLabel(providerApi)}?\n\n` +
        'Si alguno ya se había enviado, el proveedor lo cuenta como duplicado y no lo suma dos veces.'
    )
    if (!ok) return
    setBusy('sending')
    setError('')
    setReceipt(null)
    try {
      setReceipt(await sendApprovedHours(deps, actor, preview))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  const downloadJson = () => {
    if (!preview) return
    const payload = buildPayload(preview, actor, new Date())
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `horas-aprobadas-${preview.month}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const current = preview && preview.month === month ? preview : null
  const userName = useMemo(() => new Map((current?.byUser ?? []).map((g) => [g.key, g.name])), [current])
  const clientName = useMemo(() => new Map((current?.byClient ?? []).map((g) => [g.key, g.name])), [current])

  return (
    <section hidden={!active}>
      <div className="tt-toolbar">
        <div className="tt-date">
          <button className="btn btn-ghost btn-sm" aria-label="Mes anterior" disabled={busy === 'sending'} onClick={() => setMonth(shiftMonth(month, -1))}>
            ◀
          </button>
          <strong>{fmtMonth(month)}</strong>
          <button className="btn btn-ghost btn-sm" aria-label="Mes siguiente" disabled={busy === 'sending' || month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
            ▶
          </button>
        </div>
        <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void load(month)}>
          {busy === 'loading' ? 'Leyendo…' : 'Actualizar vista previa'}
        </button>
        <div className="push-right">
          <button className="btn btn-ghost btn-sm" disabled={!current?.items.length} onClick={downloadJson} title="El mismo JSON que se enviaría (contrato v1)">
            Descargar JSON
          </button>
          <button className="btn btn-sm" disabled={!!busy || !current?.items.length} onClick={() => void send()}>
            {busy === 'sending' ? 'Enviando…' : 'Enviar al proveedor'}
          </button>
        </div>
      </div>
      <ErrorNote text={error} />
      {receipt && receipt.periodo === month && <ReceiptCard receipt={receipt} />}

      {current && !current.items.length && (
        <div className="alert alert-info">No hay horas aprobadas en {fmtMonth(month)}. Solo se envían los bloques que el coordinador ya aprobó.</div>
      )}

      {current && current.items.length > 0 && (
        <>
          <div className="tt-stats">
            <Stat label="Registros" value={current.totals.items} sub="bloques aprobados" />
            <Stat label="Horas aprobadas" value={fmtHM(current.totals.minutes)} />
            <Stat label="Costo congelado" value={money(current.totals.cost)} sub="nivel y costo al aprobar" />
            <Stat label="Clientes" value={current.byClient.filter((g) => g.key).length} sub={current.byClient.some((g) => !g.key) ? 'más trabajo interno' : undefined} />
            <Stat label="Colaboradores" value={current.byUser.length} />
          </div>
          {current.warnings.length > 0 && (
            <div className="alert alert-warning">
              {current.warnings.map((w) => (
                <div key={w}>⚠ {w}</div>
              ))}
            </div>
          )}

          <div className="tt-grid-2">
            <div>
              <h2 className="pv-h2">Por cliente</h2>
              <GroupTable nameLabel="Cliente" detailLabel="RFC" groups={current.byClient} missingDetail="Sin RFC" />
            </div>
            <div>
              <h2 className="pv-h2">Por colaborador</h2>
              <GroupTable nameLabel="Colaborador" detailLabel="Correo" groups={current.byUser} missingDetail="Sin correo" />
            </div>
          </div>

          <details className="pv-details">
            <summary>Ver los {current.items.length} registros que se enviarán</summary>
            <div className="min-w-0 overflow-x-auto print:overflow-visible"><table className="data-table pv-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Colaborador</th>
                  <th>Cliente</th>
                  <th>Proceso</th>
                  <th className="num">Horas</th>
                  <th className="num">Nivel</th>
                  <th className="num">Costo por hora</th>
                  <th className="num">Costo</th>
                </tr>
              </thead>
              <tbody>
                {current.items.map((i) => (
                  <tr key={i.blockId}>
                    <td>{fmtDay(i.date)}</td>
                    <td>
                      {userName.get(i.userId) ?? i.userId}
                      <div className="muted">{i.userEmail || 'sin correo'}</div>
                    </td>
                    <td>
                      {i.clientId ? (clientName.get(i.clientId) ?? i.clientId) : <span className="muted">Trabajo interno</span>}
                      {i.clientRfc && <div className="muted">{i.clientRfc}</div>}
                    </td>
                    <td>{PROCESS_LABEL[i.process as ProcessKey] ?? i.process}</td>
                    <td className="num">{fmtHM(i.minutes)}</td>
                    <td className="num">{i.frozenLevel ?? '—'}</td>
                    <td className="num">{money(i.frozenHourlyCost)}</td>
                    <td className="num">{money(i.frozenCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </details>
        </>
      )}
    </section>
  )
}

// ===== Página =====
export default function ProviderSyncPage() {
  const { profile } = useAuth()
  const [tab, setTab] = useState<Tab>('clients')

  if (!profile) return null
  if (profile.role !== 'ADMIN' && profile.role !== 'SUPERUSER') {
    return (
      <div className="module-page">
        <h1>Proveedor</h1>
        <p>Solo la administración (ADMIN o SUPERUSER) importa catálogos y envía horas al proveedor.</p>
      </div>
    )
  }

  return (
    <div className="module-page">
      <h1>Proveedor: catálogos y horas</h1>
      <p className="page-subtitle">
        Importa clientes y colaboradores del sistema del proveedor y envíale las horas aprobadas del mes (RF-ADM-07). Nada se escribe sin vista previa y cada
        importación o envío queda en la bitácora.
      </p>
      <ConnectionBar />
      <div className="tabs">
        {TABS.map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      <ClientsTab actor={profile} active={tab === 'clients'} />
      <UsersTab actor={profile} active={tab === 'users'} />
      <HoursTab actor={profile} active={tab === 'hours'} />
    </div>
  )
}
