
import React, { useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { where, getFirestore, doc, getDoc } from 'firebase/firestore'
import { useAuth, homeRouteForRole } from '../hooks/useAuth'
import { notificationsService } from '../modules/notifications/notificationsService'
import { checkMyDeadlines } from '../modules/notifications/deadlineAlerts'
import { initials } from '../services/period'
import { can } from '../services/permissions'
import QuickTimer from '../modules/timeTracker/QuickTimer'
import { Role } from '../models'
import PanelUser from '../modules/panel_user/PanelUser'

interface NavItem {
  label: string
  to: string
  section?: string
}

const nav = (
  base: string,
  extra: NavItem[] = [],
  withClients = true
): NavItem[] => [
  { label: 'Dashboard', to: base },
  ...(withClients
    ? [{ label: 'Dashboard del equipo', to: `${base}/team` }]
    : []),
  { label: 'Tareas', to: `${base}/tasks` },
  { label: 'Tablero Kanban', to: `${base}/kanban` },
  { label: 'Registro de tiempos', to: `${base}/time-tracker` },
  { label: 'Historial de actividades', to: `${base}/activities` },
  { label: 'Sugerencias de horas', to: `${base}/suggestions` },
  { label: 'Mi captura', to: `${base}/capture` },
  ...(withClients
    ? [
        { label: 'Clientes', to: `${base}/clients` },
        { label: 'Proyectos', to: `${base}/projects` }
      ]
    : []),
  { label: 'Obligaciones fiscales', to: `${base}/obligations` },
  { label: 'Calendario fiscal', to: `${base}/calendar` },
  ...(withClients
    ? [{ label: 'Reportes', to: `${base}/reports` }]
    : []),
  { label: 'Notificaciones', to: `${base}/notifications` },
  ...extra,
  { label: 'Mi perfil', to: `${base}/panel-user` }
]

// Superusuario y Administrador comparten menú.
const ADMIN_NAV = nav('/admin', [
  {
    label: 'Usuarios',
    to: '/admin/users',
    section: 'Administración'
  },
  {
    label: 'Aplicaciones',
    to: '/admin/tracked-apps',
    section: 'Administración'
  },
  {
    label: 'Tarifas por cliente',
    to: '/admin/rates',
    section: 'Administración'
  },
  {
    label: 'Costo por hora',
    to: '/admin/costs',
    section: 'Administración'
  }
])

const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  SUPERUSER: ADMIN_NAV,
  ADMIN: ADMIN_NAV,
  SUPERVISOR: nav('/supervisor'),
  OPERATOR: nav('/operator', [], false)
}

const ROLE_LABEL: Record<Role, string> = {
  SUPERUSER: 'Superusuario',
  ADMIN: 'Administrador',
  SUPERVISOR: 'Supervisor',
  OPERATOR: 'Operador / Colaborador'
}

function hideBrokenLogo(
  e: React.SyntheticEvent<HTMLImageElement>
) {
  e.currentTarget.style.display = 'none'
}

export default function AppLayout() {
  const { profile, logout } = useAuth()
  const navigate = useNavigate()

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

  if (!profile) return null

  if (loadingCheck) {
    return (
      <div
        className="text-center mt-12.5"
      >
        Verificando seguridad de la cuenta...
      </div>
    )
  }

  // ===== CAMBIO OBLIGATORIO DE CONTRASEÑA =====
  if (mustChangePassword) {
    return (
      <main
        className="main-content max-w-[700px] my-10 mx-auto p-5"
      >
        <div
          className="alert alert-error mb-5 p-[15px] bg-[#fff3cd] text-[#856404] rounded-[6px]"
        >
          ⚠️ <strong>Cambio de contraseña obligatorio:</strong>{' '}
          Esta es una cuenta nueva. Por seguridad, debes
          cambiar tu contraseña temporal para poder utilizar
          el sistema.
        </div>

        <PanelUser
          isForced={true}
          onSuccessChange={() => setMustChangePassword(false)}
        />
      </main>
    )
  }

  const base = homeRouteForRole(profile.role)
  const items = NAV_BY_ROLE[profile.role]
  const canCreateTask = can(profile.role, 'tasks.create')

  const handleLogout = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex min-h-screen max-[860px]:flex-col print:block">
      <aside className="flex w-[232px] shrink-0 flex-col bg-brand py-[1.1rem] text-white max-[860px]:w-full max-[860px]:flex-row max-[860px]:overflow-x-auto max-[860px]:p-2 print:hidden">
        <div className="flex items-center gap-[0.65rem] px-[1.2rem] pb-[1.3rem] max-[860px]:hidden">
          <img
            src="/logo.png"
            alt="Logo"
            className="size-[34px] rounded-lg bg-white p-0.5 object-contain"
            onError={hideBrokenLogo}
          />
          <span className="text-[1.02rem] font-bold">
            Proyecto Contable
          </span>
        </div>

        <nav className="flex flex-col gap-[0.15rem] max-[860px]:flex-row">
          {items.map((item, i) => (
            <React.Fragment key={item.to}>
              {item.section &&
                item.section !== items[i - 1]?.section && (
                  <div className="px-[1.2rem] pt-[1.1rem] pb-[0.35rem] text-[0.68rem] tracking-[0.08em] text-[#8c97c4] uppercase max-[860px]:hidden">
                    {item.section}
                  </div>
                )}

              <NavLink
                to={item.to}
                end={item.to === base}
                className={({ isActive }) =>
                  `border-0 border-l-[3px] border-solid px-[1.2rem] py-[0.6rem] text-[0.9rem] no-underline hover:bg-white/7 max-[860px]:border-l-0 max-[860px]:border-b-[3px] max-[860px]:px-[0.8rem] max-[860px]:py-2 max-[860px]:whitespace-nowrap ${
                    isActive ? 'border-accent bg-accent/16 font-semibold text-white' : 'border-transparent text-[#c7cfec]'
                  }`
                }
              >
                {item.label}
              </NavLink>
            </React.Fragment>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-[0.8rem] border-0 border-b border-solid border-border bg-surface px-6 py-[0.7rem] max-[860px]:flex-wrap print:hidden">
          <span className="rounded-full bg-brand-soft px-[0.65rem] py-1 text-[0.75rem] font-semibold text-brand">
            {ROLE_LABEL[profile.role]}
          </span>

          <span className="flex-1" />

          <QuickTimer />

          {canCreateTask && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => navigate(`${base}/tasks?new=1`)}
            >
              + Nueva tarea
            </button>
          )}

          <button
            className="relative flex h-9 w-[38px] cursor-pointer items-center justify-center rounded-lg border border-solid border-border bg-white text-brand"
            onClick={() => navigate(`${base}/notifications`)}
            aria-label="Notificaciones"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.7 21a2 2 0 0 1-3.4 0" />
            </svg>

            {unread > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-danger px-1 text-[0.65rem] font-bold text-white">
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </button>

          <div
            className="avatar"
            title={profile.name}
          >
            {initials(profile.name)}
          </div>

          <span className="text-[0.88rem] font-semibold max-[860px]:hidden">
            {profile.name}
          </span>

          <button
            className="cursor-pointer rounded-lg border border-solid border-border bg-transparent px-[0.9rem] py-[0.4rem] text-[0.85rem]"
            onClick={handleLogout}
          >
            Salir
          </button>
        </header>

        <main className="min-w-0 flex-1 p-[1.7rem] max-[860px]:p-4 print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
