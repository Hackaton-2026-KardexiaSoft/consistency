
import { useEffect, useRef, useState } from 'react'
import { Bell, LogOut, Menu, Plus, TriangleAlert, X } from 'lucide-react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { where, getFirestore, doc, getDoc } from 'firebase/firestore'
import { useAuth, homeRouteForRole } from '../hooks/useAuth'
import { notificationsService } from '../modules/notifications/notificationsService'
import { checkMyDeadlines } from '../modules/notifications/deadlineAlerts'
import { can } from '../services/permissions'
import QuickTimer from '../modules/timeTracker/QuickTimer'
import { Role } from '../models'
import PanelUser from '../modules/panel_user/PanelUser'
import { runAdminMaintenance } from '../modules/tracker/data'
import { AppNavigation, WorkspaceBrand } from './AppNavigation'
import { Avatar } from './ui'

const ROLE_LABEL: Record<Role, string> = {
  SUPERUSER: 'Superusuario',
  ADMIN: 'Administrador',
  SUPERVISOR: 'Supervisor',
  OPERATOR: 'Operador / Colaborador'
}

export default function AppLayout() {
  const { profile, logout } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const menu = useRef<HTMLDialogElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    menu.current?.close()
  }, [pathname])

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 64rem)')
    const closeOnDesktop = () => {
      if (desktop.matches) menu.current?.close()
    }
    desktop.addEventListener('change', closeOnDesktop)
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [])

  const [unread, setUnread] = useState(0)
  const [mustChangePassword, setMustChangePassword] = useState(false)
  const [loadingCheck, setLoadingCheck] = useState(true)

  // ===== NOTIFICACIONES EXISTENTES =====
  // Mantiene la campanita y el contador original.
  useEffect(() => {
    if (!profile) return

    return notificationsService.subscribe(
      (items) => setUnread(items.filter((n) => !n.read).length),
      [where('userId', '==', profile.id)]
    )
  }, [profile])

  // ===== SEGURIDAD ORIGINAL =====
  // Conserva el cambio obligatorio de contraseña.
  useEffect(() => {
    const checkPasswordStatus = async () => {
      if (!profile) return

      setLoadingCheck(true)

      try {
        const db = getFirestore()
        const userDocRef = doc(db, 'users', profile.id)
        const userSnap = await getDoc(userDocRef)

        if (userSnap.exists()) {
          setMustChangePassword(
            userSnap.data().mustChangePassword === true
          )
        }
      } catch (err) {
        console.error(
          'Error al verificar el estado de la contraseña:',
          err
        )
      } finally {
        setLoadingCheck(false)
      }
    }

    void checkPasswordStatus()
  }, [profile])

  // ===== NOTIFICACIONES GRATUITAS NUEVAS =====
  // Revisa vencimientos al entrar y al regresar a la app.
  useEffect(() => {
    if (
      !profile?.active ||
      loadingCheck ||
      mustChangePassword
    ) {
      return
    }

    const check = () => {
      void checkMyDeadlines(profile.id).catch((err) => {
        console.warn(
          'No se pudieron revisar los vencimientos:',
          err
        )
      })
    }

    check()

    window.addEventListener('focus', check)

    return () => {
      window.removeEventListener('focus', check)
    }
  }, [
    profile?.id,
    profile?.active,
    loadingCheck,
    mustChangePassword
  ])

  // ===== MANTENIMIENTO DEL TIME TRACKER =====
  // La primera sesión de administración del día borra los eventos crudos de más de 90 días (RNF-10)
  // y saca de clients las igualas que hayan quedado ahí (solo administración, PRIV-05).
  useEffect(() => {
    if (!profile?.active || loadingCheck || mustChangePassword) return
    void runAdminMaintenance(profile).catch((err) => {
      console.warn('No se pudo aplicar el mantenimiento del tracker:', err)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, profile?.role, profile?.active, loadingCheck, mustChangePassword])

  if (!profile) return null

  if (loadingCheck) {
    return (
      <div role="status" className="grid min-h-dvh place-items-center bg-canvas text-sm text-muted">
        Verificando la seguridad de la cuenta…
      </div>
    )
  }

  // ===== CAMBIO OBLIGATORIO DE CONTRASEÑA =====
  if (mustChangePassword) {
    return (
      <main className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
        <div className="grid w-full max-w-[560px] gap-5">
          <WorkspaceBrand tone="light" />
          <h1 className="sr-only">Cambio de contraseña obligatorio</h1>
          <div className="alert alert-warning m-0 flex items-start gap-2">
            <TriangleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span><strong>Cambio de contraseña obligatorio.</strong> Es una cuenta nueva: por seguridad, cambia tu contraseña temporal para usar el sistema.</span>
          </div>
          <PanelUser isForced={true} onSuccessChange={() => setMustChangePassword(false)} />
        </div>
      </main>
    )
  }

  const base = homeRouteForRole(profile.role)
  const canCreateTask = can(profile.role, 'tasks.create')

  const handleLogout = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex min-h-screen bg-canvas print:block">
      <a href="#contenido-principal" className="fixed top-3 left-3 z-50 -translate-y-[200%] rounded-lg bg-action px-4 py-2 font-semibold text-white no-underline focus:translate-y-0 print:hidden">
        Saltar al contenido
      </a>
      <aside className="sticky top-0 hidden h-dvh w-[256px] shrink-0 flex-col overflow-y-auto bg-ink text-white lg:flex print:hidden">
        <div className="px-5 pt-5 pb-6">
          <WorkspaceBrand to={base} />
        </div>
        <AppNavigation base={base} role={profile.role} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-0 border-b border-solid border-border bg-surface print:hidden">
          <div className="mx-auto flex max-w-[1560px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-6 lg:justify-start lg:py-3">
            <div className="flex min-w-0 items-center gap-2 lg:hidden">
              <button
                type="button"
                className="btn btn-ghost inline-flex size-11 shrink-0 items-center justify-center p-0"
                aria-label="Abrir menú"
                aria-controls="workspace-mobile-menu"
                aria-expanded={menuOpen}
                onClick={() => {
                  menu.current?.showModal()
                  setMenuOpen(true)
                }}
              >
                <Menu size={20} aria-hidden="true" />
              </button>
              <WorkspaceBrand to={base} />
            </div>

            <span className="hidden rounded-full border border-solid border-border bg-subtle px-3 py-1 text-xs font-semibold tracking-wide text-muted lg:inline">
              {ROLE_LABEL[profile.role]}
            </span>

            <div className="order-last flex w-full min-w-0 flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-border pt-2 lg:order-none lg:ml-auto lg:w-auto lg:justify-start lg:border-t-0 lg:pt-0">
              <QuickTimer />
              {canCreateTask && (
                <Link to={`${base}/tasks?new=1`} className="btn min-h-10 px-4 no-underline">
                  <Plus size={16} aria-hidden="true" />
                  Nueva tarea
                </Link>
              )}
            </div>

            <div className="flex items-center gap-1 sm:gap-2">
              <Link
                to={`${base}/notifications`}
                className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-solid border-border bg-surface text-ink hover:bg-subtle"
                aria-label={unread > 0 ? `Notificaciones, ${unread} sin leer` : 'Notificaciones'}
              >
                <Bell size={18} strokeWidth={1.75} aria-hidden="true" />
                {unread > 0 && (
                  <span aria-hidden="true" className="absolute -top-1 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger px-1 font-mono text-[0.65rem] font-semibold text-white">
                    {unread > 9 ? '9+' : unread}
                  </span>
                )}
              </Link>
              <Link to={`${base}/panel-user`} aria-label="Mi perfil" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-1 text-ink no-underline hover:bg-subtle sm:px-2">
                <Avatar name={profile.name} size={34} />
                <span className="hidden max-w-36 truncate text-sm font-semibold xl:inline">{profile.name}</span>
              </Link>
              <button type="button" aria-label="Salir" onClick={handleLogout} className="inline-flex min-h-11 min-w-10 cursor-pointer items-center justify-center gap-2 rounded-lg border-0 bg-transparent px-2 text-muted hover:bg-subtle hover:text-ink">
                <LogOut size={17} strokeWidth={1.75} aria-hidden="true" />
                <span className="hidden text-sm lg:inline">Salir</span>
              </button>
            </div>
          </div>
        </header>

        <main id="contenido-principal" tabIndex={-1} className="mx-auto w-full max-w-[1560px] min-w-0 flex-1 scroll-mt-32 px-4 py-6 sm:px-6 lg:px-8 print:p-0">
          <Outlet />
        </main>
      </div>

      <dialog
        id="workspace-mobile-menu"
        ref={menu}
        aria-label="Menú de Siscount"
        onCancel={() => setMenuOpen(false)}
        onClose={() => setMenuOpen(false)}
        onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close() }}
        className="inset-y-0 right-auto left-0 m-0 h-dvh max-h-none w-[min(20rem,calc(100%-1rem))] max-w-none border-0 bg-ink p-0 text-white backdrop:bg-ink/55"
      >
        <div className="flex min-h-full flex-col">
          <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-3">
            <WorkspaceBrand to={base} onNavigate={() => menu.current?.close()} />
            <button type="button" autoFocus aria-label="Cerrar menú" className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-white/10 text-white hover:bg-white/18" onClick={() => menu.current?.close()}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <p className="mx-6 mt-0 mb-4 text-sm text-nav-text">{ROLE_LABEL[profile.role]}</p>
          <AppNavigation base={base} role={profile.role} onNavigate={() => menu.current?.close()} />
        </div>
      </dialog>
    </div>
  )
}
