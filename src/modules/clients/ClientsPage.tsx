import { Link } from 'react-router-dom'
import React, { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Plus, Search } from 'lucide-react'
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

  return (
    <div className="min-w-0">
      <PageHeader title="Clientes" description="Consulta expedientes, responsables y actividad de la cartera."
        actions={canEdit && <button type="button" className="btn inline-flex items-center gap-2" aria-expanded={showForm} onClick={() => (showForm ? resetForm() : setShowForm(true))}>
          {!showForm && <Plus size={16} aria-hidden="true" />}{showForm ? 'Cancelar' : 'Nuevo cliente'}
        </button>} />

      <div className="toolbar">
        <label className="relative min-w-0 grow sm:max-w-72">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input type="search" className="w-full pl-9" aria-label="Buscar cliente" placeholder="Buscar cliente…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <select aria-label="Filtrar por estatus" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ClientStatus)}>
          <option value="ALL">Estatus: Todos</option>
          <option value="ACTIVE">Estatus: Activos</option>
          <option value="PAUSED">Estatus: Pausa</option>
          <option value="INACTIVE">Estatus: Inactivos</option>
        </select>
        <select aria-label="Filtrar por tipo de cliente" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'ALL' | ClientType)}>
          <option value="ALL">Tipo: Todos</option>
          <option value="PHYSICAL_PERSON">Persona física</option>
          <option value="LEGAL_ENTITY">Persona moral</option>
        </select>
      </div>

      {showForm && canEdit && (
        <form className="inline-form grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] items-center gap-[0.6rem]" onSubmit={handleSubmit}>
          <label className="form-field">Nombre o razón social<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label className="form-field">Tipo de cliente<select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as ClientType })}>
            {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></label>
          <label className="form-field">Correo<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label className="form-field">Teléfono<input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
          <label className="form-field">Documento de régimen fiscal (PDF o Excel, máximo 900 KiB)
            <input key={editingId || 'nuevo'} type="file" accept=".pdf,.xls,.xlsx" required={!editingId}
              onChange={e => setFile(e.target.files?.[0] || null)} />
          </label>
          <label className="form-field">Responsable
            <select required value={form.responsibleUserId} onChange={e => setForm({ ...form, responsibleUserId: e.target.value })}>
              <option value="">Selecciona un responsable</option>
              {users.filter(u => u.active || u.id === form.responsibleUserId).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <button disabled={saving} type="submit">{editingId ? 'Guardar cambios' : 'Crear cliente'}</button>
        </form>
      )}

      {error && <p role="alert" className="alert alert-error">{error}</p>}
      {loading ? <p role="status" className="text-muted">Cargando clientes…</p> : (
        <div className="@container min-w-0">
          <p className="mt-0 mb-3 text-sm text-muted tabular-nums" role="status">{visible.length} de {clients.length} clientes</p>
          <table className="data-table client-table" role="table" aria-label="Cartera de clientes">
            <thead role="rowgroup">
              <tr role="row"><th scope="col" role="columnheader">Cliente</th><th scope="col" role="columnheader">Contacto</th><th scope="col" role="columnheader">Responsable</th><th scope="col" role="columnheader">Última modificación</th><th scope="col" role="columnheader" className="num">Tareas activas</th><th scope="col" role="columnheader" className="num">Horas (mes)</th><th scope="col" role="columnheader">Estatus</th><th scope="col" role="columnheader">Acciones</th></tr>
            </thead>
            <tbody role="rowgroup">
              {visible.length === 0 && <tr role="row"><td role="cell" colSpan={8} className="text-muted">No hay clientes con estos filtros.</td></tr>}
              {visible.map((c) => {
                const st = stats.get(c.id)
                return (
                  <tr key={c.id} role="row">
                    <td role="cell"><strong>{c.name}</strong><br /><small className="text-muted">{TYPE_LABEL[c.type]}</small>{canEdit && c.taxRegime && <><br /><small>{c.taxRegime}</small></>}
                      {canEdit && c.hasFiscalFile && <><br /><button type="button" className="btn btn-sm btn-ghost mt-1" onClick={() =>
                        downloadFiscalFile(c.id).catch(() => setError('No se pudo descargar el documento fiscal.'))}>Descargar documento fiscal</button></>}
                    </td>
                    <td role="cell"><span className="client-cell-label">Contacto</span>{c.email || '—'}<br /><small className="text-muted">{c.phone}</small></td>
                    <td role="cell"><span className="client-cell-label">Responsable</span>{users.find(u => u.id === c.responsibleUserId)?.name || c.responsibleUserId || 'Sin asignar'}</td>
                    <td role="cell"><span className="client-cell-label">Última modificación</span>{c.updatedAt ? new Date(c.updatedAt).toLocaleString('es-MX') : 'Sin fecha registrada'}</td>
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
                    <td role="cell"><div className="row-actions"><Link className="inline-flex items-center gap-1" to={`../expedientes/${c.id}`}>Expediente<ArrowUpRight size={14} aria-hidden="true" /></Link> {canEdit && <button type="button" onClick={() => handleEdit(c)}>Editar</button>}</div></td>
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
