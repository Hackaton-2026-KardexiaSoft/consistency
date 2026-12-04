import { Link } from 'react-router-dom'
import React, { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Building2, Download, Pencil, Plus, Search, User, UsersRound } from 'lucide-react'
import { Avatar, ChipGroup, DetailPlaceholder, Drawer, EmptyState, Fact, Field, MasterDetail, MasterItem } from '../../components/ui'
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
  const [selectedId, setSelectedId] = useState<string | null>(null)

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

  const byStatus = (st: 'ALL' | ClientStatus) => clients.filter(c => st === 'ALL' || c.status === st).length
  const totalHours = [...stats.values()].reduce((sum, st) => sum + st.seconds, 0)
  const selected = visible.find(c => c.id === selectedId) ?? visible[0]
  const responsibleName = (c: Client) => users.find(u => u.id === c.responsibleUserId)?.name

  const detail = !selected ? (
    <DetailPlaceholder>Elige un cliente de la lista para ver su ficha.</DetailPlaceholder>
  ) : (() => {
    const st = stats.get(selected.id)
    const TypeIcon = selected.type === 'LEGAL_ENTITY' ? Building2 : User
    const responsible = responsibleName(selected)
    return (
      <article aria-label={`Ficha de ${selected.name}`} className="grid gap-5 rounded-[10px] border border-solid border-border bg-surface p-6">
        <header className="flex flex-wrap items-start gap-4">
          <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-xl bg-ink text-brass"><TypeIcon size={22} strokeWidth={1.5} /></span>
          <div className="grid min-w-0 flex-1 gap-1">
            <p className="eyebrow">{TYPE_LABEL[selected.type]}</p>
            <h2 className="m-0 text-[1.45rem]">{selected.name}</h2>
          </div>
          {canEdit ? (
            <select className={'pill ' + STATUS_PILL[selected.status]} aria-label={`Estatus de ${selected.name}`} value={selected.status} onChange={(e) => clientsService.update(selected.id, { status: e.target.value as ClientStatus, updatedAt: Date.now() }).catch(() => setError('No se pudo cambiar el estatus.'))}>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          ) : <span className={'pill ' + STATUS_PILL[selected.status]}>{STATUS_LABEL[selected.status]}</span>}
        </header>
        <dl className="m-0 grid grid-cols-2 gap-4 rounded-lg bg-canvas p-4 sm:grid-cols-3">
          <Fact label="Tareas activas"><strong className="font-mono text-xl font-medium">{st?.tasks ?? 0}</strong></Fact>
          <Fact label="Horas del mes"><strong className="font-mono text-xl font-medium">{formatHours(st?.seconds ?? 0)}</strong></Fact>
          <Fact label="Documento fiscal">{selected.hasFiscalFile ? <span className="pill ok">Registrado</span> : <span className="pill warn">Pendiente</span>}</Fact>
        </dl>
        <dl className="m-0 grid gap-4 sm:grid-cols-2">
          <Fact label="Responsable"><span className="inline-flex items-center gap-2"><Avatar name={responsible || '?'} size={24} muted={!responsible} />{responsible || 'Sin asignar'}</span></Fact>
          <Fact label="Régimen fiscal" mono={!!selected.taxRegime}>{selected.taxRegime || 'Sin registrar'}</Fact>
          <Fact label="Correo">{selected.email ? <a href={`mailto:${selected.email}`} className="text-action">{selected.email}</a> : '—'}</Fact>
          <Fact label="Teléfono" mono>{selected.phone || '—'}</Fact>
          <Fact label="Última modificación" mono>{selected.updatedAt ? new Date(selected.updatedAt).toLocaleString('es-MX', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}</Fact>
        </dl>
        <footer className="flex flex-wrap gap-2 border-0 border-t border-solid border-border pt-4">
          <Link className="btn no-underline" to={`../expedientes/${selected.id}`}>Abrir expediente <ArrowUpRight size={15} aria-hidden="true" /></Link>
          {canEdit && <button type="button" className="btn btn-ghost" onClick={() => handleEdit(selected)}><Pencil size={14} aria-hidden="true" /> Editar</button>}
          {canEdit && selected.hasFiscalFile && <button type="button" className="btn btn-ghost" onClick={() => downloadFiscalFile(selected.id).catch(() => setError('No se pudo descargar el documento fiscal.'))}><Download size={15} aria-hidden="true" /> Documento fiscal</button>}
        </footer>
      </article>
    )
  })()

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Despacho"
        title="Clientes"
        description={<>Cartera de <span className="font-mono">{byStatus('ACTIVE')}</span> clientes activos · <span className="font-mono">{formatHours(totalHours)}</span> registradas este mes.</>}
        actions={canEdit && <button type="button" className="btn" onClick={() => { resetForm(); setShowForm(true) }}><Plus size={16} aria-hidden="true" /> Nuevo cliente</button>}
      />

      {showForm && canEdit && (
        <Drawer
          title={editingId ? 'Editar cliente' : 'Nuevo cliente'}
          description="El documento de régimen fiscal es obligatorio para dar de alta un cliente."
          onClose={resetForm}
          busy={saving}
          onSubmit={handleSubmit}
          footer={<>
            <button type="button" className="btn btn-ghost" disabled={saving} onClick={resetForm}>Cancelar</button>
            <button className="btn" disabled={saving} type="submit">{saving ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Crear cliente'}</button>
          </>}
        >
          {error && <p role="alert" className="alert alert-error m-0">{error}</p>}
          <Field label="Nombre o razón social" required><input className="field w-full" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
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
          </div>
          <Field label="Documento de régimen fiscal" required={!editingId} hint="PDF o Excel, máximo 900 KiB.">
            <input key={editingId || 'nuevo'} className="field w-full file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-subtle file:px-3 file:py-1.5 file:font-semibold file:text-ink" type="file" accept=".pdf,.xls,.xlsx" required={!editingId} onChange={e => setFile(e.target.files?.[0] || null)} />
          </Field>
        </Drawer>
      )}

      {error && !showForm && <p role="alert" className="alert alert-error">{error}</p>}
      {loading ? <p role="status" className="text-muted">Cargando clientes…</p> : (
        <MasterDetail
          listLabel="Cartera de clientes"
          toolbar={<>
            <label className="relative block">
              <span className="sr-only">Buscar cliente</span>
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input type="search" className="field w-full pl-9" placeholder="Nombre o razón social…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <ChipGroup label="Estatus" value={statusFilter} onChange={setStatusFilter} options={[
              { value: 'ACTIVE', label: 'Activos', count: byStatus('ACTIVE') },
              { value: 'PAUSED', label: 'En pausa', count: byStatus('PAUSED') },
              { value: 'INACTIVE', label: 'Inactivos', count: byStatus('INACTIVE') },
              { value: 'ALL', label: 'Todos', count: clients.length },
            ]} />
            <ChipGroup label="Tipo" value={typeFilter} onChange={setTypeFilter} options={[
              { value: 'ALL', label: 'Todos' },
              { value: 'LEGAL_ENTITY', label: 'Morales' },
              { value: 'PHYSICAL_PERSON', label: 'Físicas' },
            ]} />
          </>}
          list={visible.length === 0 ? (
            <div className="p-4"><EmptyState compact icon={UsersRound} title="No hay clientes con estos filtros" /></div>
          ) : (
            <ul className="m-0 max-h-[70vh] list-none overflow-y-auto p-0">
              {visible.map(c => {
                const TypeIcon = c.type === 'LEGAL_ENTITY' ? Building2 : User
                return (
                  <MasterItem key={c.id} selected={selected?.id === c.id} onSelect={() => setSelectedId(c.id)}>
                    <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-subtle text-ink"><TypeIcon size={15} strokeWidth={1.75} /></span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate text-sm font-semibold">{c.name}</span>
                      <span className="truncate text-xs text-muted">{responsibleName(c) ?? 'Sin responsable'}</span>
                    </span>
                    <span className="font-mono text-xs text-muted">{formatHours(stats.get(c.id)?.seconds ?? 0)}</span>
                    {c.status !== 'ACTIVE' && <span className={'pill ' + STATUS_PILL[c.status]}>{STATUS_LABEL[c.status]}</span>}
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
