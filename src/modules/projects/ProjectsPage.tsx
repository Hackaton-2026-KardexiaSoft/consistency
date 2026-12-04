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
import { ArrowUpRight, Briefcase, CalendarRange, Pencil, Plus, Search } from 'lucide-react'
import { Avatar, ChipGroup, DetailPlaceholder, Drawer, EmptyState, Fact, Field, MasterDetail, MasterItem } from '../../components/ui'
import { isOverdue } from '../tasks/taskLabels'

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
  const [selectedId, setSelectedId] = useState<string | null>(null)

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

  const countBy = (st: '' | ProjectStatus) => projects.filter(p => !st || p.status === st).length
  const selected = visible.find(p => p.id === selectedId) ?? visible[0]

  const detail = !selected ? <DetailPlaceholder>Elige un proyecto de la lista para ver su resumen.</DetailPlaceholder> : (() => {
    const pr = progress(selected.id)
    const own = tasks.filter(t => t.projectId === selected.id)
    const overdue = own.filter(isOverdue).length
    const inProgress = own.filter(t => t.status === 'IN_PROGRESS').length
    const estimated = own.reduce((sum, t) => sum + (t.estimatedHours ?? 0), 0)
    return (
      <article aria-label={`Resumen de ${selected.name}`} className="grid gap-5 rounded-[10px] border border-solid border-border bg-surface p-6">
        <header className="grid gap-1.5">
          <p className="eyebrow">{clientName(selected.clientId)}</p>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="m-0 text-[1.45rem]">{selected.name}</h2>
            <span className={'status-pill ' + STATUS_PILL[selected.status]}>{STATUS_LABEL[selected.status]}</span>
          </div>
          {selected.description && <p className="m-0 text-sm leading-relaxed text-muted">{selected.description}</p>}
        </header>
        <div className="grid gap-2 rounded-lg bg-canvas p-4">
          <span className="flex items-baseline justify-between text-sm"><span className="text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">Avance</span><span className="font-mono"><strong className="text-xl font-medium text-ink">{pr.pct}%</strong> <span className="text-muted">· {pr.done}/{pr.total} tareas</span></span></span>
          <span aria-hidden="true" className="block h-2 overflow-hidden rounded-sm bg-surface"><span className={`block h-full ${pr.pct === 100 ? 'bg-success' : 'bg-action'}`} style={{ width: `${pr.pct}%` }} /></span>
        </div>
        <dl className="m-0 grid grid-cols-3 gap-4 text-center">
          <Fact label="En progreso"><strong className="font-mono text-lg">{inProgress}</strong></Fact>
          <Fact label="Vencidas"><strong className={`font-mono text-lg ${overdue ? 'text-danger' : ''}`}>{overdue}</strong></Fact>
          <Fact label="Horas est."><strong className="font-mono text-lg">{estimated}</strong></Fact>
        </dl>
        <dl className="m-0 grid gap-4 border-0 border-t border-solid border-border pt-4 sm:grid-cols-2">
          <Fact label="Supervisor"><span className="inline-flex items-center gap-2"><Avatar name={supervisorName(selected.supervisorId)} size={24} muted={!selected.supervisorId} />{selected.supervisorId ? supervisorName(selected.supervisorId) : 'Sin supervisor'}</span></Fact>
          <Fact label="Fechas" mono><span className="inline-flex items-center gap-1.5"><CalendarRange size={14} aria-hidden="true" className="text-muted" />{selected.startDate || '—'} → {selected.endDate || '—'}</span></Fact>
        </dl>
        <footer className="flex flex-wrap gap-2 border-0 border-t border-solid border-border pt-4">
          <Link to={`${base}/projects/${selected.id}`} className="btn no-underline">Ver tareas del proyecto <ArrowUpRight size={15} aria-hidden="true" /></Link>
          {canEdit && <button type="button" className="btn btn-ghost" onClick={() => handleEdit(selected)}><Pencil size={14} aria-hidden="true" /> Editar</button>}
        </footer>
      </article>
    )
  })()

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Despacho"
        title="Proyectos"
        description="Trabajos por cliente con su supervisor, fechas y avance de tareas."
        actions={canEdit && <button type="button" className="btn" onClick={() => { resetForm(); setShowForm(true) }}><Plus size={16} aria-hidden="true" /> Nuevo proyecto</button>}
      />

      {canEdit && showForm && (
        <Drawer
          title={editingId ? 'Editar proyecto' : 'Nuevo proyecto'}
          onClose={resetForm}
          busy={saving}
          onSubmit={handleSubmit}
          footer={<>
            <button type="button" className="btn btn-ghost" disabled={saving} onClick={resetForm}>Cancelar</button>
            <button type="submit" className="btn" disabled={saving}>{saving ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Crear proyecto'}</button>
          </>}
        >
          {error && <p role="alert" className="alert alert-error m-0">{error}</p>}
          <Field label="Cliente" required>
            <select className="field w-full" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} required>
              <option value="">Selecciona un cliente</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Nombre del proyecto" required><input className="field w-full" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
          <Field label="Descripción"><textarea className="field min-h-[80px] w-full resize-y" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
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
          </div>
        </Drawer>
      )}

      {loading ? <p role="status" className="text-muted">Cargando…</p> : (
        <MasterDetail
          listLabel="Proyectos"
          toolbar={<>
            <label className="relative block">
              <span className="sr-only">Buscar proyecto</span>
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input type="search" className="field w-full pl-9" placeholder="Proyecto o cliente…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <ChipGroup label="Estado" value={statusFilter} onChange={setStatusFilter} options={[
              { value: '', label: 'Todos', count: countBy('') },
              ...(Object.keys(STATUS_LABEL) as ProjectStatus[]).map(st => ({ value: st, label: STATUS_LABEL[st], count: countBy(st) })),
            ]} />
          </>}
          list={visible.length === 0 ? (
            <div className="p-4"><EmptyState compact icon={Briefcase} title="No hay proyectos con estos filtros" /></div>
          ) : (
            <ul className="m-0 max-h-[70vh] list-none overflow-y-auto p-0">
              {visible.map(p => {
                const pr = progress(p.id)
                return (
                  <MasterItem key={p.id} selected={selected?.id === p.id} onSelect={() => setSelectedId(p.id)}>
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="flex items-center gap-2"><span className="truncate text-sm font-semibold">{p.name}</span>{p.status !== 'ACTIVE' && <span className={'status-pill ' + STATUS_PILL[p.status]}>{STATUS_LABEL[p.status]}</span>}</span>
                      <span className="truncate text-xs text-muted">{clientName(p.clientId)} · <span className="font-mono">{p.endDate || 'sin fin'}</span></span>
                    </span>
                    <span className="grid w-16 justify-items-end gap-1">
                      <span className="font-mono text-xs">{pr.pct}%</span>
                      <span aria-hidden="true" className="block h-1 w-full overflow-hidden rounded-sm bg-subtle"><span className={`block h-full ${pr.pct === 100 ? 'bg-success' : 'bg-action'}`} style={{ width: `${pr.pct}%` }} /></span>
                    </span>
                  </MasterItem>
                )
              })}
            </ul>
          )}
          detail={detail}
        />
      )}
    </div>
  )
}
