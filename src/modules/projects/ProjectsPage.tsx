import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { projectsService } from './projectsService'
import { clientsService } from '../clients/clientsService'
import { usersService } from '../users/usersService'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { can } from '../../services/permissions'
import { Project, ProjectStatus, Client, AppUser, Task } from '../../models'
import { tasksService } from '../tasks/tasksService'
import { Briefcase, Pencil, Plus, Search } from 'lucide-react'
import { Avatar, EmptyState, Field, FilterBar, FormPanel } from '../../components/ui'

const STATUS_PILL: Record<ProjectStatus, string> = {
  PLANNED: 'status-planned', ACTIVE: 'status-active', COMPLETED: 'status-completed', CANCELLED: 'status-cancelled',
}

const emptyForm = {
  clientId: '', name: '', description: '', status: 'PLANNED' as ProjectStatus,
  startDate: '', endDate: '', supervisorId: '',
}

const STATUS_LABEL: Record<ProjectStatus, string> = {
  PLANNED: 'Planeado', ACTIVE: 'Activo', COMPLETED: 'Completado', CANCELLED: 'Cancelado',
}

export default function ProjectsPage() {
  const { profile } = useAuth()
  const canEdit = can(profile?.role, 'projects.edit') // solo Administrador / Superusuario
  const base = homeRouteForRole(profile?.role)
  const [projects, setProjects] = useState<Project[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [supervisors, setSupervisors] = useState<AppUser[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [tasks, setTasks] = useState<Task[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | ProjectStatus>('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const unsubP = projectsService.subscribe((items) => { setProjects(items); setLoading(false) })
    const unsubC = clientsService.subscribe(setClients)
    const unsubU = usersService.subscribe((items) => setSupervisors(items.filter((u) => u.role === 'SUPERVISOR' || u.role === 'ADMIN' || u.role === 'SUPERUSER')))
    const unsubT = tasksService.subscribe(setTasks)
    return () => { unsubP(); unsubC(); unsubU(); unsubT() }
  }, [])

  const clientName = (id: string) => clients.find((c) => c.id === id)?.name ?? '—'
  const supervisorName = (id: string) => supervisors.find((s) => s.id === id)?.name ?? '—'

  const resetForm = () => { setForm(emptyForm); setEditingId(null); setShowForm(false); setError('') }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    try {
      if (editingId) await projectsService.update(editingId, form)
      else await projectsService.create(form)
      resetForm()
    } catch {
      setError('No se pudo guardar el proyecto. Comprueba la conexión y tus permisos.')
    } finally { setSaving(false) }
  }

  const handleEdit = (p: Project) => {
    setForm({ clientId: p.clientId, name: p.name, description: p.description, status: p.status, startDate: p.startDate, endDate: p.endDate, supervisorId: p.supervisorId })
    setEditingId(p.id)
    setShowForm(true)
  }

  const progress = (id: string) => {
    const own = tasks.filter(t => t.projectId === id)
    const done = own.filter(t => t.status === 'COMPLETED').length
    return { total: own.length, done, pct: own.length ? Math.round((done / own.length) * 100) : 0 }
  }
  const visible = projects
    .filter(p => !statusFilter || p.status === statusFilter)
    .filter(p => (p.name + ' ' + clientName(p.clientId)).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => (a.endDate || '9999').localeCompare(b.endDate || '9999'))

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Despacho"
        title="Proyectos"
        description="Trabajos por cliente con su supervisor, fechas y avance de tareas."
        actions={canEdit && !showForm && <button type="button" className="btn" onClick={() => setShowForm(true)}><Plus size={16} aria-hidden="true" /> Nuevo proyecto</button>}
      />

      {canEdit && showForm && (
        <FormPanel
          title={editingId ? 'Editar proyecto' : 'Nuevo proyecto'}
          onClose={saving ? undefined : resetForm}
          onSubmit={handleSubmit}
          footer={<>
            <button type="button" className="btn btn-ghost" disabled={saving} onClick={resetForm}>Cancelar</button>
            <button type="submit" className="btn" disabled={saving}>{saving ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Crear proyecto'}</button>
          </>}
        >
          <Field label="Cliente" required>
            <select className="field w-full" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} required>
              <option value="">Selecciona un cliente</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Nombre del proyecto" required><input className="field w-full" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
          <Field label="Descripción" className="col-span-full"><input className="field w-full" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <Field label="Estado">
            <select className="field w-full" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ProjectStatus })}>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Supervisor">
            <select className="field w-full" value={form.supervisorId} onChange={(e) => setForm({ ...form, supervisorId: e.target.value })}>
              <option value="">Sin supervisor</option>
              {supervisors.map((sv) => <option key={sv.id} value={sv.id}>{sv.name}</option>)}
            </select>
          </Field>
          <Field label="Inicio"><input className="field w-full font-mono" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></Field>
          <Field label="Fin"><input className="field w-full font-mono" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></Field>
          {error && <p role="alert" className="alert alert-error col-span-full m-0">{error}</p>}
        </FormPanel>
      )}

      <FilterBar label="Filtros de proyectos" actions={<span className="text-sm text-muted"><span className="font-mono font-semibold text-ink">{visible.length}</span> proyectos</span>}>
        <Field label="Buscar" className="min-w-[14rem] grow sm:max-w-80">
          <span className="relative block">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input type="search" className="field w-full pl-9" placeholder="Proyecto o cliente…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </span>
        </Field>
        <Field label="Estado">
          <select className="field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as '' | ProjectStatus)}>
            <option value="">Todos</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
      </FilterBar>

      {loading ? <p role="status" className="text-muted">Cargando…</p> : visible.length === 0 ? (
        <EmptyState icon={Briefcase} title="No hay proyectos con estos filtros" />
      ) : (
        <div className="min-w-0 overflow-x-auto print:overflow-visible">
          <table className="data-table">
            <thead><tr><th>Proyecto</th><th>Cliente</th><th>Supervisor</th><th>Avance</th><th>Fechas</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
            <tbody>
              {visible.map((p) => {
                const pr = progress(p.id)
                return (
                  <tr key={p.id}>
                    <td>
                      <Link to={`${base}/projects/${p.id}`} className="font-semibold text-ink no-underline hover:underline">{p.name}</Link>
                      {p.description && <small className="mt-0.5 block text-muted">{p.description}</small>}
                    </td>
                    <td>{clientName(p.clientId)}</td>
                    <td><span className="inline-flex items-center gap-2"><Avatar name={supervisorName(p.supervisorId)} size={24} muted={!p.supervisorId} />{p.supervisorId ? supervisorName(p.supervisorId) : 'Sin supervisor'}</span></td>
                    <td className="min-w-[9rem]">
                      <span className="flex items-center gap-2">
                        <span aria-hidden="true" className="h-1.5 w-20 overflow-hidden rounded-sm bg-subtle"><span className={`block h-full ${pr.pct === 100 ? 'bg-success' : 'bg-action'}`} style={{ width: `${pr.pct}%` }} /></span>
                        <span className="font-mono text-[0.78rem]">{pr.done}/{pr.total}</span>
                      </span>
                    </td>
                    <td className="font-mono text-[0.8rem] whitespace-nowrap text-muted">{p.startDate || '—'} → {p.endDate || '—'}</td>
                    <td><span className={'status-pill ' + STATUS_PILL[p.status]}>{STATUS_LABEL[p.status]}</span></td>
                    <td className="row-actions justify-end">{canEdit && <button type="button" className="inline-flex items-center gap-1" onClick={() => handleEdit(p)}><Pencil size={13} aria-hidden="true" /> Editar</button>}</td>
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
