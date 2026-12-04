import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { userCostsService } from './ratesService'
import { useUsers } from '../users/useUsers'
import { useAuth } from '../../hooks/useAuth'
import { can, ROLE_LABEL } from '../../services/permissions'
import { formatMoney } from '../../services/billing'
import { UserCost } from '../../models'
import { Lock, Save } from 'lucide-react'
import { Avatar, EmptyState, KpiCard, KpiGrid } from '../../components/ui'

// HU-49: costo por hora de cada colaborador. Dato sensible: solo lo ven y editan
// Administrador y Superusuario (la página y las reglas de Firestore lo imponen).
export default function CostsPage() {
  const { profile } = useAuth()
  const users = useUsers()
  const [costs, setCosts] = useState<UserCost[]>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const allowed = can(profile?.role, 'costs.manage')

  useEffect(() => {
    if (!allowed) return
    return userCostsService.subscribe(setCosts, () => setError('No se pudieron cargar los costos. Verifica tus permisos.'))
  }, [allowed])

  const costOf = useMemo(() => new Map(costs.map((c) => [c.id, c.hourlyCost])), [costs])
  const rows = useMemo(
    () => users.filter((u) => u.active).sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)),
    [users]
  )

  if (!profile) return null
  if (!allowed) return <div className="min-w-0"><PageHeader eyebrow="Administración" title="Costo por hora" /><EmptyState icon={Lock} title="No tienes permiso para ver esta sección">Solo Administrador y Superusuario pueden consultar los costos.</EmptyState></div>

  const valueFor = (id: string) => drafts[id] ?? (costOf.has(id) ? String(costOf.get(id)) : '')

  const save = async (id: string) => {
    const n = Number(drafts[id])
    if (!Number.isFinite(n) || n < 0) { setError('El costo debe ser un número igual o mayor a 0.'); return }
    setSavingId(id); setError('')
    try {
      await userCostsService.set(id, n, profile.id)
      setDrafts((d) => { const { [id]: _omit, ...rest } = d; return rest })
    } catch (err) {
      console.error('Error al guardar costo:', err)
      setError('No se pudo guardar el costo. Verifica tus permisos.')
    } finally { setSavingId(null) }
  }

  const defined = rows.filter((u) => costOf.has(u.id))
  const average = defined.length ? defined.reduce((sum, u) => sum + (costOf.get(u.id) ?? 0), 0) / defined.length : 0

  return (
    <div className="mx-auto min-w-0 max-w-[1000px]">
      <PageHeader
        eyebrow="Administración"
        title="Costo por hora"
        description="Lo que le cuesta a la empresa cada hora de un colaborador. Solo lo ven Administrador y Superusuario."
        actions={<span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-3 py-1 text-xs font-semibold text-muted"><Lock size={12} aria-hidden="true" />Dato confidencial</span>}
      />
      {error && <p role="alert" className="alert alert-error">{error}</p>}

      <KpiGrid min={200}>
        <KpiCard size="md" label="Con costo definido" value={`${defined.length}/${rows.length}`} detail="Colaboradores activos" urgent={defined.length < rows.length} />
        <KpiCard size="md" label="Costo promedio" value={defined.length ? formatMoney(average) : '—'} detail="Por hora" />
      </KpiGrid>

      <div className="min-w-0 overflow-x-auto print:overflow-visible">
        <table className="data-table">
          <thead><tr><th>Colaborador</th><th>Rol</th><th className="num">Costo actual</th><th className="w-56">Nuevo costo / hora (MXN)</th><th><span className="sr-only">Acciones</span></th></tr></thead>
          <tbody>
            {rows.map((u) => {
              const dirty = drafts[u.id] !== undefined && drafts[u.id] !== String(costOf.get(u.id) ?? '')
              return (
                <tr key={u.id} className={dirty ? '[&_td]:bg-accent-soft/60' : undefined}>
                  <td><span className="flex items-center gap-3"><Avatar name={u.name} size={30} /><span className="grid gap-0.5"><strong className="text-ink">{u.name}</strong><small className="text-muted">{u.position ?? ''}</small></span></span></td>
                  <td><span className="pill neutral">{ROLE_LABEL[u.role]}</span></td>
                  <td className="num">{costOf.has(u.id) ? formatMoney(costOf.get(u.id)!) : <span className="pill warn font-sans">Sin definir</span>}</td>
                  <td>
                    <span className="relative block">
                      <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-muted">$</span>
                      <input aria-label={`Nuevo costo por hora de ${u.name}`} type="number" min="0" step="0.01" value={valueFor(u.id)} onChange={(e) => setDrafts({ ...drafts, [u.id]: e.target.value })} className="field w-full pl-7 text-right font-mono" />
                    </span>
                  </td>
                  <td><div className="row-actions justify-end"><button className="inline-flex items-center gap-1" disabled={!dirty || savingId === u.id} onClick={() => save(u.id)}><Save size={13} aria-hidden="true" /> {savingId === u.id ? 'Guardando…' : 'Guardar'}</button></div></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
