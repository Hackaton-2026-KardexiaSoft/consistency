import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { sendPasswordResetEmail } from 'firebase/auth'
import { auth } from '../../firebase/config'
import { createUserWithPassword, authErrorMessage } from '../../firebase/createAuthAccount'
import { usersService } from './usersService'
import { useAuth } from '../../hooks/useAuth'
import { ROLE_LABEL, ROLE_SUMMARY, assignableRoles, canManageUser } from '../../services/permissions'
import { AppUser, Role } from '../../models'
import { Check, Eye, EyeOff, KeyRound, Mail, Pencil, Phone, Plus, Power, Search, UsersRound, Wand2, X } from 'lucide-react'
import { Avatar, ChipGroup, DetailPlaceholder, Drawer, EmptyState, Fact, Field, MasterDetail, MasterItem } from '../../components/ui'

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
  const [selectedId, setSelectedId] = useState<string | null>(null)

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


  const roleCount = (r: 'ALL' | Role) => users.filter((u) => r === 'ALL' || u.role === r).length
  const selected = visible.find((u) => u.id === selectedId) ?? visible[0]

  const permissionList = (role: Role) => (
    <ul className="m-0 grid list-none gap-1.5 p-0">
      {ROLE_SUMMARY[role].can.map((t) => <li key={t} className="flex items-start gap-2 text-sm"><Check size={15} strokeWidth={2.6} aria-hidden="true" className="mt-0.5 shrink-0 text-success" /><span><span className="sr-only">Puede: </span>{t}</span></li>)}
      {ROLE_SUMMARY[role].cannot.map((t) => <li key={t} className="flex items-start gap-2 text-sm text-muted"><X size={15} strokeWidth={2.6} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" /><span><span className="sr-only">No puede: </span>{t}</span></li>)}
    </ul>
  )

  const detail = !selected ? <DetailPlaceholder>Elige un usuario para ver su ficha y sus permisos.</DetailPlaceholder> : (() => {
    const manageable = canManageUser(profile?.role, selected.role)
    const isSelf = selected.id === profile?.id
    return (
      <article aria-label={`Ficha de ${selected.name}`} className="grid gap-5 rounded-[10px] border border-solid border-border bg-surface p-6">
        <header className="flex flex-wrap items-center gap-4">
          <Avatar name={selected.name} size={56} muted={!selected.active} />
          <div className="grid min-w-0 flex-1 gap-1">
            <p className="eyebrow">{selected.position || 'Sin puesto'}</p>
            <h3 className="m-0 font-display text-[1.45rem]">{selected.name}{isSelf && <span className="font-sans text-base font-normal text-muted"> (tú)</span>}</h3>
            <span className="flex flex-wrap gap-2"><span className={'pill ' + ROLE_PILL[selected.role]}>{ROLE_LABEL[selected.role]}</span><span className={'pill ' + (selected.active ? 'ok' : 'off')}>{selected.active ? 'Activo' : 'Inactivo'}</span></span>
          </div>
        </header>
        <dl className="m-0 grid gap-4 sm:grid-cols-2">
          <Fact label="Correo"><span className="inline-flex items-center gap-1.5 break-all"><Mail size={14} aria-hidden="true" className="shrink-0 text-muted" />{selected.email}</span></Fact>
          <Fact label="Teléfono" mono><span className="inline-flex items-center gap-1.5"><Phone size={14} aria-hidden="true" className="text-muted" />{selected.phone || '—'}</span></Fact>
        </dl>
        <section aria-label="Permisos del rol" className="grid gap-2.5 rounded-lg bg-canvas p-4">
          <h4 className="m-0 font-display text-base">Qué puede hacer un {ROLE_LABEL[selected.role]}</h4>
          {permissionList(selected.role)}
        </section>
        {manageable && (
          <footer className="flex flex-wrap gap-2 border-0 border-t border-solid border-border pt-4">
            <button type="button" className="btn btn-ghost" onClick={() => openEdit(selected)}><Pencil size={14} aria-hidden="true" /> Editar</button>
            {!isSelf && <button type="button" className="btn btn-ghost" onClick={() => toggleActive(selected)}><Power size={14} aria-hidden="true" /> {selected.active ? 'Desactivar' : 'Activar'}</button>}
            <button type="button" className="btn btn-ghost" title="Envía un correo para restablecer la contraseña" onClick={() => resetPassword(selected)}><KeyRound size={14} aria-hidden="true" /> Restablecer contraseña</button>
          </footer>
        )}
      </article>
    )
  })()

  return (
    <div className="min-w-0">
      <PageHeader
        level={2}
        title="Usuarios"
        description="Da de alta a tu equipo y define qué puede ver y hacer cada rol."
        actions={<button className="btn" onClick={openCreate}><Plus size={16} aria-hidden="true" /> Nuevo usuario</button>}
      />

      {notice && <div role="status" className="alert alert-success">{notice}</div>}
      {error && !showForm && <div role="alert" className="alert alert-error">{error}</div>}

      {showForm && (
        <Drawer
          title={editingId ? 'Editar usuario' : 'Nuevo usuario'}
          description={editingId ? 'El correo es su usuario de acceso y no se puede cambiar.' : 'Se le pedirá cambiar la contraseña la primera vez que entre.'}
          onClose={closeForm}
          busy={busy}
          onSubmit={handleSubmit}
          footer={<>
            <button className="btn btn-ghost" type="button" onClick={closeForm} disabled={busy}>Cancelar</button>
            <button className="btn" type="submit" disabled={busy}>{busy ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Crear usuario'}</button>
          </>}
        >
          {error && <div role="alert" className="alert alert-error m-0">{error}</div>}
          <Field label="Nombre completo" required><input className="field w-full" value={form.name} onChange={(e) => set({ name: e.target.value })} required /></Field>
          <Field label="Correo electrónico" required><input className="field w-full" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} disabled={!!editingId} required /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Teléfono"><input className="field w-full font-mono" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
            <Field label="Puesto"><input className="field w-full" value={form.position} onChange={(e) => set({ position: e.target.value })} placeholder="Ej. Contador Senior" /></Field>
          </div>
          <Field label="Rol" required>
            <select className="field w-full" value={form.role} onChange={(e) => set({ role: e.target.value as Role })} disabled={editingSelf}>
              {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </Field>
          {!editingId && (
            <div className="grid gap-3 rounded-lg bg-canvas p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Contraseña" required hint="Mínimo 8 caracteres.">
                  <input className="field w-full font-mono" type={showPassword ? 'text' : 'password'} value={form.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" required />
                </Field>
                <Field label="Confirmar" required hint={form.confirm && (form.confirm === form.password ? <span className="text-success-ink">Coinciden</span> : <span className="text-danger-ink">No coinciden</span>)}>
                  <input className="field w-full font-mono" type={showPassword ? 'text' : 'password'} value={form.confirm} onChange={(e) => set({ confirm: e.target.value })} autoComplete="new-password" required />
                </Field>
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn btn-ghost" onClick={() => { const pw = generatePassword(); set({ password: pw, confirm: pw }); setShowPassword(true) }}><Wand2 size={15} aria-hidden="true" /> Generar contraseña</button>
                <button type="button" className="btn btn-ghost size-10 p-0" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShowPassword((v) => !v)}>{showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}</button>
              </div>
            </div>
          )}
          <section aria-label="Permisos del rol elegido" className="grid gap-2 rounded-lg border border-solid border-border p-4">
            <strong className="font-display">Qué podrá hacer un {ROLE_LABEL[form.role]}</strong>
            {permissionList(form.role)}
          </section>
        </Drawer>
      )}

      {loading ? <p role="status" className="text-muted">Cargando…</p> : (
        <MasterDetail
          listLabel="Usuarios"
          toolbar={<>
            <label className="relative block">
              <span className="sr-only">Buscar usuario</span>
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input type="search" className="field w-full pl-9" placeholder="Nombre o correo…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <ChipGroup label="Rol" value={roleFilter} onChange={setRoleFilter} options={[
              { value: 'ALL', label: 'Todos', count: roleCount('ALL') },
              ...(Object.keys(ROLE_LABEL) as Role[]).map((r) => ({ value: r, label: ROLE_LABEL[r], count: roleCount(r) })),
            ]} />
            <ChipGroup label="Estado" value={statusFilter} onChange={setStatusFilter} options={[
              { value: 'ALL', label: 'Todos' }, { value: 'ACTIVE', label: 'Activos' }, { value: 'INACTIVE', label: 'Inactivos' },
            ]} />
          </>}
          list={visible.length === 0 ? (
            <div className="p-4"><EmptyState compact icon={UsersRound} title="No hay usuarios con estos filtros" /></div>
          ) : (
            <ul className="m-0 max-h-[70vh] list-none overflow-y-auto p-0">
              {visible.map((u) => (
                <MasterItem key={u.id} selected={selected?.id === u.id} onSelect={() => setSelectedId(u.id)}>
                  <Avatar name={u.name} size={32} muted={!u.active} />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className={`truncate text-sm font-semibold ${u.active ? '' : 'text-muted'}`}>{u.name}</span>
                    <span className="truncate text-xs text-muted">{u.email}</span>
                  </span>
                  <span className={'pill ' + ROLE_PILL[u.role]}>{ROLE_LABEL[u.role]}</span>
                </MasterItem>
              ))}
            </ul>
          )}
          detail={detail}
        />
      )}
    </div>
  )
}
