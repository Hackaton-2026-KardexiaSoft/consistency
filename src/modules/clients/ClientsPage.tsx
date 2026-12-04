import { Link } from 'react-router-dom'
import React, { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Building2, Download, Pencil, Plus, Search, User, UsersRound } from 'lucide-react'
import { Avatar, EmptyState, Field, FilterBar, FormPanel, KpiCard, KpiGrid } from '../../components/ui'
import { PageHeader } from '../../components/PageHeader'
import { saveClientFile, downloadFiscalFile } from './fiscalFile'
import { clientsService } from './clientsService'
import { projectsService } from '../projects/projectsService'
import { tasksService } from '../tasks/tasksService'
import { timeEntriesService } from '../timeTracker/timeTrackerService'
import { currentMonthValue, entryDate, inRange, monthRange } from '../../services/period'
import { formatHours } from '../../services/billing'
import { useAuth } from '../../hooks/useAuth'
import { useUsers } from '../users/useUsers'
import { can } from '../../services/permissions'
import { Client, ClientStatus, ClientType, Project, Task, TimeEntry } from '../../models'

const emptyForm = { name: '', type: 'PHYSICAL_PERSON' as ClientType, email: '', phone: '', responsibleUserId: '' }

const STATUS_LABEL: Record<ClientStatus, string> = { ACTIVE: 'Activo', PAUSED: 'Pausa', INACTIVE: 'Inactivo' }
const STATUS_PILL: Record<ClientStatus, string> = { ACTIVE: 'ok', PAUSED: 'warn', INACTIVE: 'off' }
const TYPE_LABEL: Record<ClientType, string> = { PHYSICAL_PERSON: 'Persona física', LEGAL_ENTITY: 'Persona moral' }

export default function ClientsPage() {
  const { profile } = useAuth()
  const users = useUsers()
  const [error, setError] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const canEdit = can(profile?.role, 'clients.edit') // solo Administrador / Superusuario
  const [clients, setClients] = useState<Client[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'ALL' | ClientStatus>('ACTIVE')
  const [typeFilter, setTypeFilter] = useState<'ALL' | ClientType>('ALL')

  useEffect(() => {
    const u1 = clientsService.subscribe((items) => { setClients(items); setLoading(false) })
    const u2 = projectsService.subscribe(setProjects)
    const u3 = tasksService.subscribe(setTasks)
    const u4 = timeEntriesService.subscribe(setEntries)
    return () => { u1(); u2(); u3(); u4() }
  }, [])

  // Tareas activas y horas del mes por cliente (tarea → proyecto → cliente).
  const stats = useMemo(() => {
    const range = monthRange(currentMonthValue())
    const clientOfProject = new Map(projects.map((p) => [p.id, p.clientId]))
    const map = new Map<string, { tasks: number; seconds: number }>()
    const get = (id: string) => map.get(id) ?? { tasks: 0, seconds: 0 }
    tasks.filter((t) => t.status !== 'COMPLETED').forEach((t) => {
      const cid = clientOfProject.get(t.projectId)
      if (cid) map.set(cid, { ...get(cid), tasks: get(cid).tasks + 1 })
    })
    entries.filter((e) => e.status === 'STOPPED' && e.clientId && inRange(entryDate(e), range)).forEach((e) => {
      map.set(e.clientId, { ...get(e.clientId), seconds: get(e.clientId).seconds + e.duration })
    })
    return map
  }, [projects, tasks, entries])

  const resetForm = () => { setError(''); setFile(null); setForm(emptyForm); setEditingId(null); setShowForm(false) }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canEdit || saving) return
    if (!form.name.trim() || !form.responsibleUserId) return setError('Captura el nombre y selecciona un responsable.')
    if (!editingId && !file) return setError('Adjunta el documento de régimen fiscal.')
    const data = { ...form, name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() }
    setSaving(true)
    setError('')
    try {
      if (file) await saveClientFile(editingId, data, file)
      else if (editingId) await clientsService.update(editingId, { ...data, updatedAt: Date.now() })

      resetForm()
    } catch (err) { setError(err instanceof Error && !('code' in err) ? err.message : 'No se pudo guardar. Comprueba la conexión y los permisos del archivo fiscal.') }
    finally { setSaving(false) }
  }

  const handleEdit = (c: Client) => {
    setError('')
    setFile(null)
    setForm({ responsibleUserId: c.responsibleUserId || '', name: c.name, type: c.type, email: c.email, phone: c.phone })
    setEditingId(c.id)
    setShowForm(true)
  }

  const visible = clients
    .filter((c) => statusFilter === 'ALL' || c.status === statusFilter)
    .filter((c) => typeFilter === 'ALL' || c.type === typeFilter)
    .filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))

  const active = clients.filter(c => c.status === 'ACTIVE')
  const totalHours = [...stats.values()].reduce((sum, st) => sum + st.seconds, 0)
  const withoutFile = clients.filter(c => c.status === 'ACTIVE' && !c.hasFiscalFile).length

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Despacho"
        title="Clientes"
        description="Cartera del despacho: expedientes, responsables y actividad del mes."
        actions={canEdit && !showForm && (
          <button type="button" className="btn" onClick={() => setShowForm(true)}><Plus size={16} aria-hidden="true" /> Nuevo cliente</button>
        )}
      />

      <KpiGrid min={180}>
        <KpiCard size="md" label="Clientes activos" value={active.length} detail={`${clients.length} en la cartera`} />
        <KpiCard size="md" label="Personas morales" value={active.filter(c => c.type === 'LEGAL_ENTITY').length} detail={`${active.filter(c => c.type === 'PHYSICAL_PERSON').length} personas físicas`} />
        <KpiCard size="md" label="Horas del mes" value={formatHours(totalHours)} detail="Registradas a clientes" />
        {canEdit && <KpiCard size="md" label="Sin documento fiscal" value={withoutFile} urgent={withoutFile > 0} detail="Clientes activos" />}
      </KpiGrid>

      {showForm && canEdit && (
        <FormPanel
          title={editingId ? 'Editar cliente' : 'Nuevo cliente'}
          description="El documento de régimen fiscal es obligatorio para dar de alta un cliente."
          onClose={saving ? undefined : resetForm}
          onSubmit={handleSubmit}
          footer={<>
            <button type="button" className="btn btn-ghost" disabled={saving} onClick={resetForm}>Cancelar</button>
            <button className="btn" disabled={saving} type="submit">{saving ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Crear cliente'}</button>
          </>}
        >
          <Field label="Nombre o razón social" required className="col-span-full"><input className="field w-full" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
          <Field label="Tipo de cliente">
            <select className="field w-full" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as ClientType })}>
              {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Responsable" required>
            <select className="field w-full" required value={form.responsibleUserId} onChange={e => setForm({ ...form, responsibleUserId: e.target.value })}>
              <option value="">Selecciona un responsable</option>
              {users.filter(u => u.active || u.id === form.responsibleUserId).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </Field>
          <Field label="Correo"><input className="field w-full" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Teléfono"><input className="field w-full font-mono" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Documento de régimen fiscal" required={!editingId} className="col-span-full" hint="PDF o Excel, máximo 900 KiB.">
            <input key={editingId || 'nuevo'} className="field w-full file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-subtle file:px-3 file:py-1.5 file:font-semibold file:text-ink" type="file" accept=".pdf,.xls,.xlsx" required={!editingId} onChange={e => setFile(e.target.files?.[0] || null)} />
          </Field>
        </FormPanel>
      )}

      <FilterBar label="Filtros de clientes" actions={<span className="text-sm text-muted" role="status"><span className="font-mono font-semibold text-ink">{visible.length}</span> de {clients.length} clientes</span>}>
        <Field label="Buscar" className="min-w-[14rem] grow sm:max-w-80">
          <span className="relative block">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input type="search" className="field w-full pl-9" placeholder="Nombre o razón social…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </span>
        </Field>
        <Field label="Estatus">
          <select className="field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ClientStatus)}>
            <option value="ALL">Todos</option>
            <option value="ACTIVE">Activos</option>
            <option value="PAUSED">En pausa</option>
            <option value="INACTIVE">Inactivos</option>
          </select>
        </Field>
        <Field label="Tipo">
          <select className="field" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'ALL' | ClientType)}>
            <option value="ALL">Todos</option>
            <option value="PHYSICAL_PERSON">Persona física</option>
            <option value="LEGAL_ENTITY">Persona moral</option>
          </select>
        </Field>
      </FilterBar>

      {error && <p role="alert" className="alert alert-error">{error}</p>}
      {loading ? <p role="status" className="text-muted">Cargando clientes…</p> : visible.length === 0 ? (
        <EmptyState icon={UsersRound} title="No hay clientes con estos filtros">Prueba con otro estatus o tipo de cliente.</EmptyState>
      ) : (
        <div className="@container min-w-0">
          <table className="data-table client-table" role="table" aria-label="Cartera de clientes">
            <thead role="rowgroup">
              <tr role="row"><th scope="col" role="columnheader">Cliente</th><th scope="col" role="columnheader">Contacto</th><th scope="col" role="columnheader">Responsable</th><th scope="col" role="columnheader">Última modificación</th><th scope="col" role="columnheader" className="num">Tareas activas</th><th scope="col" role="columnheader" className="num">Horas (mes)</th><th scope="col" role="columnheader">Estatus</th><th scope="col" role="columnheader"><span className="sr-only">Acciones</span></th></tr>
            </thead>
            <tbody role="rowgroup">
              {visible.map((c) => {
                const st = stats.get(c.id)
                const TypeIcon = c.type === 'LEGAL_ENTITY' ? Building2 : User
                const responsible = users.find(u => u.id === c.responsibleUserId)?.name
                return (
                  <tr key={c.id} role="row">
                    <td role="cell">
                      <span className="flex items-start gap-3">
                        <span aria-hidden="true" className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-subtle text-ink"><TypeIcon size={16} strokeWidth={1.75} /></span>
                        <span className="grid min-w-0 gap-0.5">
                          <Link to={`../expedientes/${c.id}`} className="font-semibold text-ink no-underline hover:underline">{c.name}</Link>
                          <small className="text-muted">{TYPE_LABEL[c.type]}{canEdit && c.taxRegime && <> · <span className="font-mono">{c.taxRegime}</span></>}</small>
                        </span>
                      </span>
                    </td>
                    <td role="cell"><span className="client-cell-label">Contacto</span>{c.email || '—'}<br /><small className="font-mono text-muted">{c.phone}</small></td>
                    <td role="cell"><span className="client-cell-label">Responsable</span><span className="inline-flex items-center gap-2"><Avatar name={responsible || '?'} size={24} muted={!responsible} />{responsible || 'Sin asignar'}</span></td>
                    <td role="cell"><span className="client-cell-label">Última modificación</span><span className="font-mono text-[0.82rem]">{c.updatedAt ? new Date(c.updatedAt).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</span></td>
                    <td role="cell" className="num"><span className="client-cell-label">Tareas activas</span>{st?.tasks ?? 0}</td>
                    <td role="cell" className="num"><span className="client-cell-label">Horas del mes</span>{formatHours(st?.seconds ?? 0)}</td>
                    <td role="cell">
                      {canEdit ? (
                        <select className={'pill ' + STATUS_PILL[c.status]} aria-label={`Estatus de ${c.name}`} value={c.status} onChange={(e) => clientsService.update(c.id, { status: e.target.value as ClientStatus, updatedAt: Date.now() }).catch(() => setError('No se pudo cambiar el estatus.'))}>
                          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                      ) : (
                        <span className={'pill ' + STATUS_PILL[c.status]}>{STATUS_LABEL[c.status]}</span>
                      )}
                    </td>
                    <td role="cell">
                      <div className="row-actions justify-end">
                        <Link className="inline-flex items-center gap-1 no-underline hover:underline" to={`../expedientes/${c.id}`}>Expediente<ArrowUpRight size={14} aria-hidden="true" /></Link>
                        {canEdit && c.hasFiscalFile && <button type="button" aria-label={`Descargar documento fiscal de ${c.name}`} title="Descargar documento fiscal" className="inline-flex items-center" onClick={() => downloadFiscalFile(c.id).catch(() => setError('No se pudo descargar el documento fiscal.'))}><Download size={14} aria-hidden="true" /></button>}
                        {canEdit && <button type="button" className="inline-flex items-center gap-1" onClick={() => handleEdit(c)}><Pencil size={13} aria-hidden="true" /> Editar</button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
