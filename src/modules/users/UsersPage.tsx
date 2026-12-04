import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { sendPasswordResetEmail } from 'firebase/auth'
import { auth } from '../../firebase/config'
import { createUserWithPassword, authErrorMessage } from '../../firebase/createAuthAccount'
import { usersService } from './usersService'
import { useAuth } from '../../hooks/useAuth'
import { ROLE_LABEL, ROLE_SUMMARY, assignableRoles, canManageUser } from '../../services/permissions'
import { AppUser, Role } from '../../models'
import { Check, Eye, EyeOff, KeyRound, Pencil, Plus, Power, Search, UsersRound, Wand2, X } from 'lucide-react'
import { Avatar, EmptyState, Field, FilterBar, FormPanel, KpiCard, KpiGrid } from '../../components/ui'

const ROLE_PILL: Record<Role, string> = { OPERATOR: 'neutral', SUPERVISOR: 'info', ADMIN: 'warn', SUPERUSER: 'warn' }

const emptyForm = { name: '', email: '', phone: '', position: '', role: 'OPERATOR' as Role, password: '', confirm: '' }

// Contraseña aleatoria sin caracteres ambiguos (0/O, 1/l/I).
function generatePassword(length = 12): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint32Array(length))
  return Array.from(bytes, (b) => chars[b % chars.length]).join('')
}

export default function UsersPage() {
  const { profile } = useAuth()
  const [users, setUsers] = useState<AppUser[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<'ALL' | Role>('ALL')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL')

  useEffect(() => {
    return usersService.subscribe((items) => { setUsers(items); setLoading(false) })
  }, [])

  const roles = assignableRoles(profile?.role)
  const editingSelf = editingId === profile?.id
  const set = (patch: Partial<typeof emptyForm>) => setForm((f) => ({ ...f, ...patch }))

  const openCreate = () => {
    setForm({ ...emptyForm, role: roles.includes('OPERATOR') ? 'OPERATOR' : roles[0] })
    setEditingId(null); setError(null); setNotice(null); setShowPassword(false); setShowForm(true)
  }

  const openEdit = (u: AppUser) => {
    setForm({ name: u.name, email: u.email, phone: u.phone ?? '', position: u.position ?? '', role: u.role, password: '', confirm: '' })
    setEditingId(u.id); setError(null); setNotice(null); setShowForm(true)
  }

  const closeForm = () => { setShowForm(false); setEditingId(null); setForm(emptyForm); setError(null) }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null); setNotice(null)
    const name = form.name.trim()
    const email = form.email.trim().toLowerCase()
    if (!name) return setError('El nombre es obligatorio.')

    setBusy(true)
    try {
      if (editingId) {
        await usersService.update(editingId, { name, phone: form.phone.trim(), position: form.position.trim(), ...(editingSelf ? {} : { role: form.role }) })
        setNotice('Cambios guardados.')
        closeForm()
        return
      }

      // --- Alta de usuario nuevo ---
      if (!email) return setError('El correo es obligatorio.')
      if (users.some((u) => u.email.toLowerCase() === email)) return setError('Ya existe un usuario con ese correo.')
      if (form.password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.')
      if (form.password !== form.confirm) return setError('Las contraseñas no coinciden.')

      await createUserWithPassword(
        { name, email, phone: form.phone.trim(), position: form.position.trim(), role: form.role, active: true, createdAt: Date.now(), mustChangePassword: true },
        form.password
      )
      setNotice(`Usuario creado. ${name} ya puede iniciar sesión con ${email} y la contraseña que le asignaste.`)
      closeForm()
    } catch (err) {
      setError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const toggleActive = (u: AppUser) => usersService.update(u.id, { active: !u.active })

  const resetPassword = async (u: AppUser) => {
    setError(null); setNotice(null)
    try {
      await sendPasswordResetEmail(auth, u.email)
      setNotice(`Se envió un correo a ${u.email} para restablecer su contraseña.`)
    } catch (err) {
      setError(authErrorMessage(err))
    }
  }

  const visible = useMemo(() => users
    .filter((u) => roleFilter === 'ALL' || u.role === roleFilter)
    .filter((u) => statusFilter === 'ALL' || (statusFilter === 'ACTIVE') === u.active)
    .filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(search.toLowerCase())),
  [users, roleFilter, statusFilter, search])

  const summary = ROLE_SUMMARY[form.role]

  const activeCount = users.filter((u) => u.active).length

  return (
    <div className="min-w-0">
      <PageHeader
        eyebrow="Administración"
        title="Usuarios"
        description="Da de alta a tu equipo y define qué puede ver y hacer cada rol."
        actions={!showForm && <button className="btn" onClick={openCreate}><Plus size={16} aria-hidden="true" /> Nuevo usuario</button>}
      />

      {notice && <div role="status" className="alert alert-success">{notice}</div>}
      {error && !showForm && <div role="alert" className="alert alert-error">{error}</div>}

      <KpiGrid min={170}>
        <KpiCard size="md" label="Activos" value={activeCount} detail={`${users.length - activeCount} inactivos`} />
        {(Object.keys(ROLE_LABEL) as Role[]).filter((r) => r !== 'SUPERUSER').map((r) => (
          <KpiCard key={r} size="md" label={ROLE_LABEL[r]} value={users.filter((u) => u.active && u.role === r).length} />
        ))}
      </KpiGrid>

      {showForm && (
        <FormPanel
          title={editingId ? 'Editar usuario' : 'Nuevo usuario'}
          description={editingId ? 'El correo es su usuario de acceso y no se puede cambiar.' : 'Se le pedirá cambiar la contraseña la primera vez que entre.'}
          onClose={busy ? undefined : closeForm}
          onSubmit={handleSubmit}
          footer={<>
            <button className="btn btn-ghost" type="button" onClick={closeForm}>Cancelar</button>
            <button className="btn" type="submit" disabled={busy}>{busy ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Crear usuario'}</button>
          </>}
        >
          <Field label="Nombre completo" required><input className="field w-full" value={form.name} onChange={(e) => set({ name: e.target.value })} required /></Field>
          <Field label="Correo electrónico" required><input className="field w-full" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} disabled={!!editingId} required /></Field>
          <Field label="Teléfono"><input className="field w-full font-mono" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
          <Field label="Puesto"><input className="field w-full" value={form.position} onChange={(e) => set({ position: e.target.value })} placeholder="Ej. Contador Senior" /></Field>
          <Field label="Rol" required>
            <select className="field w-full" value={form.role} onChange={(e) => set({ role: e.target.value as Role })} disabled={editingSelf}>
              {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </Field>

          {!editingId && (
            <div className="col-span-full grid gap-3 rounded-lg bg-canvas p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <Field label="Contraseña" required hint="Mínimo 8 caracteres.">
                <input className="field w-full font-mono" type={showPassword ? 'text' : 'password'} value={form.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" required />
              </Field>
              <Field label="Confirmar contraseña" required hint={form.confirm && (form.confirm === form.password ? <span className="text-success-ink">Coinciden</span> : <span className="text-danger-ink">No coinciden</span>)}>
                <input className="field w-full font-mono" type={showPassword ? 'text' : 'password'} value={form.confirm} onChange={(e) => set({ confirm: e.target.value })} autoComplete="new-password" required />
              </Field>
              <div className="flex gap-2 sm:mb-6">
                <button type="button" className="btn btn-ghost" onClick={() => { const pw = generatePassword(); set({ password: pw, confirm: pw }); setShowPassword(true) }}><Wand2 size={15} aria-hidden="true" /> Generar</button>
                <button type="button" className="btn btn-ghost size-10 p-0" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShowPassword((v) => !v)}>{showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}</button>
              </div>
            </div>
          )}

          <div className="col-span-full rounded-lg border border-solid border-border px-4 py-3.5 text-sm">
            <strong className="font-display">Qué podrá hacer un {ROLE_LABEL[form.role]}</strong>
            <ul className="mx-0 mt-2.5 mb-0 grid list-none gap-1.5 p-0 sm:grid-cols-2">
              {summary.can.map((t) => <li key={t} className="flex items-start gap-2"><Check size={15} strokeWidth={2.6} aria-hidden="true" className="mt-0.5 shrink-0 text-success" /><span><span className="sr-only">Puede: </span>{t}</span></li>)}
              {summary.cannot.map((t) => <li key={t} className="flex items-start gap-2 text-muted"><X size={15} strokeWidth={2.6} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" /><span><span className="sr-only">No puede: </span>{t}</span></li>)}
            </ul>
          </div>

          {error && <div role="alert" className="alert alert-error col-span-full m-0">{error}</div>}
        </FormPanel>
      )}

      <FilterBar label="Filtros de usuarios" actions={<span className="text-sm text-muted"><span className="font-mono font-semibold text-ink">{visible.length}</span> de {users.length}</span>}>
        <Field label="Buscar" className="min-w-[14rem] grow sm:max-w-80">
          <span className="relative block">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input type="search" className="field w-full pl-9" placeholder="Nombre o correo…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </span>
        </Field>
        <Field label="Rol">
          <select className="field" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as 'ALL' | Role)}>
            <option value="ALL">Todos</option>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </Field>
        <Field label="Estado">
          <select className="field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}>
            <option value="ALL">Todos</option>
            <option value="ACTIVE">Activos</option>
            <option value="INACTIVE">Inactivos</option>
          </select>
        </Field>
      </FilterBar>

      {loading ? <p role="status" className="text-muted">Cargando…</p> : visible.length === 0 ? (
        <EmptyState icon={UsersRound} title="No hay usuarios con estos filtros" />
      ) : (
        <div className="min-w-0 overflow-x-auto print:overflow-visible">
          <table className="data-table">
            <thead><tr><th>Usuario</th><th>Correo</th><th>Teléfono</th><th>Rol</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
            <tbody>
              {visible.map((u) => {
                const manageable = canManageUser(profile?.role, u.role)
                const isSelf = u.id === profile?.id
                return (
                  <tr key={u.id} className={u.active ? undefined : '[&_td]:text-muted'}>
                    <td>
                      <span className="flex items-center gap-3">
                        <Avatar name={u.name} size={32} muted={!u.active} />
                        <span className="grid gap-0.5"><strong className="text-ink">{u.name}{isSelf && <span className="font-normal text-muted"> (tú)</span>}</strong><small className="text-muted">{u.position || '—'}</small></span>
                      </span>
                    </td>
                    <td className="break-all">{u.email}</td>
                    <td className="font-mono text-[0.82rem] whitespace-nowrap">{u.phone || '—'}</td>
                    <td><span className={'pill ' + ROLE_PILL[u.role]}>{ROLE_LABEL[u.role]}</span></td>
                    <td><span className={'pill ' + (u.active ? 'ok' : 'off')}>{u.active ? 'Activo' : 'Inactivo'}</span></td>
                    <td>
                      <div className="row-actions justify-end">
                        {manageable && <button className="inline-flex items-center gap-1" onClick={() => openEdit(u)}><Pencil size={13} aria-hidden="true" /> Editar</button>}
                        {manageable && !isSelf && <button className="inline-flex items-center gap-1" onClick={() => toggleActive(u)}><Power size={13} aria-hidden="true" /> {u.active ? 'Desactivar' : 'Activar'}</button>}
                        {manageable && <button className="inline-flex items-center gap-1" title="Envía un correo para restablecer la contraseña" onClick={() => resetPassword(u)}><KeyRound size={13} aria-hidden="true" /> Restablecer</button>}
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
