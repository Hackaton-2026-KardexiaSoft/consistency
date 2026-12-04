import { PageHeader } from '../../components/PageHeader'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { addDoc, collection, doc, onSnapshot, query, where, type QueryConstraint } from 'firebase/firestore'
import { db } from '../../firebase/config'
import { homeRouteForRole, useAuth } from '../../hooks/useAuth'
import type { AppUser, Client, Obligation, Project, TimeEntry } from '../../models'
import { formatClock } from '../../services/billing'
import { entryDate } from '../../services/period'
import { downloadFiscalFile } from './fiscalFile'
import DossierDocuments from './DossierDocuments'
import { Building2, Download, FileText, FolderOpen, Mail, Phone, Plus, Star, User, Wallet } from 'lucide-react'
import { Avatar, EmptyState, Field, SectionCard, StatusBadge } from '../../components/ui'
import { obligationTone, localDateKey } from '../obligations/obligationTone'
import { useSemaphoreSettings } from '../calendar/semaphoreSettings'

interface Contact {
  id: string; name: string; email: string; phone: string; position: string; primary: boolean; payments: boolean
}

function ClientContacts({ clientId, admin }: { clientId: string; admin: boolean }) {
  const [contacts, setContacts] = useState<Contact[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const path = 'clients/' + clientId + '/contacts'
  useEffect(() => onSnapshot(collection(db, path), snap => {
    setContacts(snap.docs.map(d => ({ ...d.data(), id: d.id } as Contact)).sort((a,b) => a.name.localeCompare(b.name)))
  }, () => setError('No se pudieron cargar los contactos.')), [path])
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const value = (key: string) => String(data.get(key) || '').trim()
    const contact = { name: value('name'), phone: value('phone'), email: value('email'), position: value('position'),
      primary: data.has('primary'), payments: data.has('payments') }
    if (!contact.name || !contact.position || !/^[+0-9() -]{7,32}$/.test(contact.phone) || !/\d/.test(contact.phone))
      return setError('Revisa el nombre, el cargo y el teléfono.')
    setSaving(true)
    setError('')
    try { await addDoc(collection(db, path), contact); form.reset() }
    catch { setError('No se pudo registrar el contacto.') }
    finally { setSaving(false) }
  }
  const [adding, setAdding] = useState(false)
  return <SectionCard
    title="Contactos"
    description="Personas del cliente con quienes trata el despacho."
    actions={admin && !adding && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}><Plus size={14} aria-hidden="true" /> Registrar contacto</button>}
  >
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    {!contacts.length && <p className="m-0 text-sm text-muted">Sin contactos adicionales.</p>}
    <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
      {contacts.map(c => <li key={c.id} className="flex gap-3 rounded-lg border border-solid border-border p-3.5">
        <Avatar name={c.name} size={36} />
        <div className="grid min-w-0 gap-1 text-sm">
          <strong>{c.name}</strong>
          <span className="text-muted">{c.position}</span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[0.8rem]"><Phone size={13} aria-hidden="true" className="text-muted" />{c.phone}</span>
          {c.email && <a href={`mailto:${c.email}`} className="inline-flex min-w-0 items-center gap-1.5 text-[0.82rem] text-action"><Mail size={13} aria-hidden="true" /><span className="truncate">{c.email}</span></a>}
          {(c.primary || c.payments) && <span className="mt-1 flex flex-wrap gap-1.5">
            {c.primary && <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-brass-ink"><Star size={11} aria-hidden="true" />Principal</span>}
            {c.payments && <span className="inline-flex items-center gap-1 rounded-full bg-info-soft px-2 py-0.5 text-xs font-semibold text-info-ink"><Wallet size={11} aria-hidden="true" />Pagos</span>}
          </span>}
        </div>
      </li>)}
    </ul>
    {admin && adding && <form onSubmit={save} className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3 rounded-lg bg-canvas p-4">
      <Field label="Nombre" required><input className="field w-full" name="name" required maxLength={150} /></Field>
      <Field label="Cargo" required><input className="field w-full" name="position" required maxLength={120} /></Field>
      <Field label="Teléfono" required><input className="field w-full font-mono" name="phone" type="tel" required maxLength={32} /></Field>
      <Field label="Correo" required><input className="field w-full" name="email" type="email" required maxLength={254} /></Field>
      <div className="col-span-full flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <label className="inline-flex min-h-10 items-center gap-2"><input type="checkbox" name="primary" className="size-4" /> Contacto principal</label>
        <label className="inline-flex min-h-10 items-center gap-2"><input type="checkbox" name="payments" className="size-4" /> Encargado de pagos</label>
        <span className="ml-auto flex gap-2">
          <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => setAdding(false)}>Cancelar</button>
          <button type="submit" className="btn" disabled={saving}>{saving ? 'Guardando…' : 'Guardar contacto'}</button>
        </span>
      </div>
    </form>}
  </SectionCard>
}

function RecordView({ client, profile }: { client: Client; profile: AppUser }) {
  const [projects, setProjects] = useState<Project[]>([])
  const [obligations, setObligations] = useState<Obligation[]>([])
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const clientFilter = where('clientId','==',client.id)
    function watch<T>(name: string, filters: QueryConstraint[], set: (rows: T[]) => void) {
      return onSnapshot(query(collection(db, name), ...filters), snap => {
        set(snap.docs.map(d => ({ ...d.data(), id: d.id } as T)))
      }, () => setError('No se pudieron cargar todos los datos del expediente.'))
    }
    const timeFilters = [clientFilter]
    if (profile.role === 'OPERATOR') timeFilters.push(where('userId','==',profile.id))
    const stops = [watch('projects',[clientFilter],setProjects), watch('obligations',[clientFilter],setObligations),
      watch('timeEntries',timeFilters,setEntries)]
    return () => stops.forEach(stop => stop())
  }, [client.id, profile.id, profile.role])
  const [responsible, setResponsible] = useState('')
  useEffect(() => {
    setResponsible('')
    if (!client.responsibleUserId) return
    return onSnapshot(doc(db, 'users', client.responsibleUserId),
      snap => setResponsible(snap.data()?.name || 'Perfil no disponible'),
      () => setResponsible('Perfil no disponible'))
  }, [client.responsibleUserId])
  const { settings } = useSemaphoreSettings()
  const [tab, setTab] = useState<'obligations' | 'projects' | 'contacts' | 'documents' | 'activity'>('obligations')
  const states = { ACTIVE: 'Activo', INACTIVE: 'Inactivo', PAUSED: 'En pausa' }
  const statePill = { ACTIVE: 'ok', INACTIVE: 'off', PAUSED: 'warn' }
  const history = entries.filter(e => e.status === 'STOPPED').sort((a,b) => entryDate(b) - entryDate(a))
  const today = localDateKey()
  const sortedObligations = [...obligations].sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const pendingObligations = obligations.filter(o => o.status !== 'DONE').length
  const totalSeconds = history.reduce((sum, e) => sum + e.duration, 0)
  const TypeIcon = client.type === 'LEGAL_ENTITY' ? Building2 : User
  const tabs = [
    { id: 'obligations', label: 'Obligaciones', count: obligations.length },
    { id: 'projects', label: 'Proyectos', count: projects.length },
    { id: 'contacts', label: 'Contactos' },
    { id: 'documents', label: 'Documentos' },
    { id: 'activity', label: profile.role === 'OPERATOR' ? 'Mis actividades' : 'Actividades', count: history.length },
  ] as const
  const fact = (label: string, value: React.ReactNode, mono = false) => (
    <div className="grid gap-1"><dt className="text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">{label}</dt><dd className={`m-0 text-sm ${mono ? 'font-mono' : ''}`}>{value}</dd></div>
  )
  return <>
    <section aria-label="Ficha del cliente" className="grid gap-5 rounded-[10px] border border-solid border-border bg-surface p-6">
      <div className="flex flex-wrap items-start gap-4">
        <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-xl bg-ink text-brass"><TypeIcon size={26} strokeWidth={1.5} /></span>
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="eyebrow">{client.type === 'LEGAL_ENTITY' ? 'Persona moral' : 'Persona física'}</p>
          <h2 className="m-0 text-[1.7rem]">{client.name}</h2>
          <span className="flex flex-wrap items-center gap-2"><span className={`pill ${statePill[client.status]}`}>{states[client.status]}</span>{client.taxRegime && <span className="font-mono text-sm text-muted">{client.taxRegime}</span>}</span>
        </div>
        {client.hasFiscalFile && <button type="button" className="btn btn-ghost" onClick={() => downloadFiscalFile(client.id).catch(() => setError('No se pudo descargar el documento fiscal.'))}><Download size={16} aria-hidden="true" /> Documento fiscal</button>}
      </div>
      <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] gap-4 border-0 border-t border-solid border-border pt-5">
        {fact('Responsable', client.responsibleUserId ? <span className="inline-flex items-center gap-2"><Avatar name={responsible || '?'} size={22} />{responsible || 'Cargando…'}</span> : 'Sin asignar')}
        {fact('Correo', client.email || 'Sin registrar')}
        {fact('Teléfono', client.phone || 'Sin registrar', true)}
        {fact('Régimen fiscal', client.taxRegime || (client.hasFiscalFile ? 'Ver documento fiscal' : 'Sin registrar'))}
        {fact('Obligaciones pendientes', <strong className="font-mono text-base">{pendingObligations}</strong>)}
        {fact('Horas registradas', <strong className="font-mono text-base">{formatClock(totalSeconds)}</strong>)}
      </dl>
      {client.updatedAt && <p className="m-0 text-xs text-muted">Última modificación: <span className="font-mono">{new Date(client.updatedAt).toLocaleString('es-MX')}</span></p>}
    </section>
    {error && <p role="alert" className="alert alert-error">{error}</p>}

    <div role="tablist" aria-label="Secciones del expediente" className="flex gap-1 overflow-x-auto border-0 border-b border-solid border-border">
      {tabs.map(t => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`tab-${t.id}`}
          aria-selected={tab === t.id}
          aria-controls={`panel-${t.id}`}
          onClick={() => setTab(t.id)}
          className={`-mb-px inline-flex min-h-11 cursor-pointer items-center gap-2 border-0 border-b-2 border-solid bg-transparent px-4 text-sm font-semibold whitespace-nowrap ${tab === t.id ? 'border-brass text-ink' : 'border-transparent text-muted hover:text-ink'}`}
        >
          {t.label}{'count' in t && <span className="rounded-full bg-subtle px-2 font-mono text-xs">{t.count}</span>}
        </button>
      ))}
    </div>

    <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="min-w-0">
      {tab === 'obligations' && (sortedObligations.length ? (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th>Obligación</th><th>Fecha límite</th><th>Estado</th></tr></thead>
            <tbody>{sortedObligations.map(o => <tr key={o.id}>
              <td className="font-semibold">{o.name}</td>
              <td className="font-mono text-[0.85rem]">{o.dueDate}</td>
              <td><StatusBadge tone={obligationTone(o, settings, today)} /></td>
            </tr>)}</tbody>
          </table>
        </div>
      ) : <EmptyState compact icon={FileText} title="Sin obligaciones registradas" />)}

      {tab === 'projects' && (projects.length ? (
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
          {projects.map(p => <li key={p.id} className="card grid gap-1.5">
            <strong>{p.name}</strong>
            {p.description && <span className="text-sm text-muted">{p.description}</span>}
            <span className="font-mono text-xs text-muted">{p.startDate || '—'} → {p.endDate || '—'}</span>
          </li>)}
        </ul>
      ) : <EmptyState compact icon={FolderOpen} title="Sin proyectos" />)}

      {tab === 'contacts' && <ClientContacts clientId={client.id} admin={['ADMIN','SUPERUSER'].includes(profile.role)} />}
      {tab === 'documents' && <DossierDocuments client={client} profile={profile} />}

      {tab === 'activity' && (history.length ? (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th>Fecha</th><th>Actividad</th><th className="num">Duración</th></tr></thead>
            <tbody>{history.map(e => <tr key={e.id}>
              <td className="font-mono text-[0.85rem] whitespace-nowrap">{new Date(entryDate(e)).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
              <td>{e.description || <span className="text-muted">Actividad sin descripción</span>}</td>
              <td className="num">{formatClock(e.duration)}</td>
            </tr>)}</tbody>
          </table>
        </div>
      ) : <EmptyState compact title="Sin actividades finalizadas" />)}
    </div>
  </>
}

export default function ClientDossier() {
  const { profile } = useAuth()
  const { clientId } = useParams()
  const navigate = useNavigate()
  const [clients, setClients] = useState<Client[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => onSnapshot(collection(db, 'clients'), snap => {
    setClients(snap.docs.map(d => ({ ...d.data(), id: d.id } as Client)).sort((a,b) => a.name.localeCompare(b.name)))
    setLoaded(true)
  }, () => setError('No se pudo consultar la lista de clientes.')), [])
  if (!profile) return null
  const client = clients.find(c => c.id === clientId)
  const base = homeRouteForRole(profile.role) + '/expedientes'
  return (
    <div className="mx-auto min-w-0 max-w-[1240px]">
      <PageHeader
        eyebrow="Despacho"
        title="Expediente del cliente"
        description="Ficha, obligaciones, proyectos, contactos y documentos de cada cliente."
        actions={
          <Field label="Cliente" className="min-w-[16rem]">
            <select className="field w-full" value={clientId || ''} onChange={e => navigate(base + (e.target.value ? '/' + e.target.value : ''))}>
              <option value="">Selecciona un cliente</option>
              {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        }
      />
      {error && <p role="alert" className="alert alert-error">{error}</p>}
      {loaded && clientId && !client && <EmptyState title="Cliente no encontrado">Elige otro cliente en la lista.</EmptyState>}
      {loaded && !clientId && <EmptyState icon={FolderOpen} title="Selecciona un cliente">Elige un cliente en la lista para consultar su expediente.</EmptyState>}
      {client && <div className="grid min-w-0 gap-5"><RecordView key={client.id + profile.id} client={client} profile={profile} /></div>}
    </div>
  )
}
