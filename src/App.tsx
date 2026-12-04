
import React from 'react'
import { BrowserRouter, Routes, Route, Navigate, useSearchParams } from 'react-router-dom'
import { AuthProvider, useAuth, homeRouteForRole } from './hooks/useAuth'
import { ProtectedRoute } from './components/ProtectedRoute'
import AppLayout from './components/AppLayout'

import Login from './pages/Login'
import ForgotPassword from './pages/ForgotPassword'

import DashboardPage from './modules/dashboards/DashboardPage'
import UsersPage from './modules/users/UsersPage'
import TrackedAppsPage from './modules/activities/TrackedAppsPage'
import ActivityHistoryPage from './modules/activities/ActivityHistoryPage'
import CaptureSettingsPage from './modules/activities/CaptureSettingsPage'
import SuggestionsPage from './modules/suggestions/SuggestionsPage'
import ClientsPage from './modules/clients/ClientsPage'
import ClientDossier from './modules/clients/ClientDossier'
import ProjectsPage from './modules/projects/ProjectsPage'
import ProjectDetailPage from './modules/projects/ProjectDetailPage'
import TeamDashboardPage from './modules/dashboards/TeamDashboardPage'
import TeamMemberPage from './modules/dashboards/TeamMemberPage'
import RatesPage from './modules/billing/RatesPage'
import CostsPage from './modules/billing/CostsPage'
import TasksPage from './modules/tasks/TasksPage'
import KanbanPage from './modules/tasks/KanbanPage'
import TaskDetailPage from './modules/tasks/TaskDetailPage'
import TimeTrackerPage from './modules/timeTracker/TimeTrackerPage'
import ObligationsPage from './modules/obligations/ObligationsPage'
import NotificationsPage from './modules/notifications/NotificationsPage'
import ReportsPage from './modules/reports/ReportsPage'
import PanelUserPage from './modules/panel_user/PanelUser'
import FiscalCalendarPage from './modules/calendar/FiscalCalendarPage'
import InboxPage from './modules/tracker/inbox/InboxPage'
import ApprovalPage from './modules/tracker/approval/ApprovalPage'
import PlanningPage from './modules/tracker/planning/PlanningPage'
import MonitorPage from './modules/tracker/monitor/MonitorPage'
import MarginPage from './modules/tracker/costing/MarginPage'
import TrackerSettingsPage from './modules/tracker/settings/SettingsPage'
import ProviderSyncPage from './modules/tracker/integration/ProviderSyncPage'
import SettingsLayout from './modules/settings/SettingsLayout'
import { VersionUpdate } from './components/VersionUpdate'
import { ConnectionStatus } from './components/ConnectionStatus'

// Accesos directos de la app instalada (manifest): /?ir=tasks lleva a la sección del rol.
const SHORTCUTS = new Set(['tasks', 'time-tracker', 'obligations', 'calendar'])

function RootRedirect() {
  const { profile, loading } = useAuth()
  const [params] = useSearchParams()

  if (loading) {
    return <div role="status" className="flex h-screen items-center justify-center text-muted">Cargando…</div>
  }

  const home = homeRouteForRole(profile?.role)
  const target = params.get('ir')
  return <Navigate to={profile && target && SHORTCUTS.has(target) ? `${home}/${target}` : home} replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <ConnectionStatus />
      <VersionUpdate />
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/" element={<RootRedirect />} />

          {/* ===== OPERATOR ===== */}
          <Route
            path="/operator"
            element={
              <ProtectedRoute allowedRoles={['OPERATOR']}>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="tasks" element={<TasksPage onlyMine />} />
            <Route path="kanban" element={<KanbanPage onlyMine />} />
            <Route path="tasks/:taskId" element={<TaskDetailPage />} />
            <Route path="time-tracker" element={<TimeTrackerPage />} />
            <Route path="expedientes/:clientId?" element={<ClientDossier />} />
            <Route path="activities" element={<ActivityHistoryPage />} />
            <Route path="suggestions" element={<SuggestionsPage />} />
            <Route path="capture" element={<CaptureSettingsPage />} />
            <Route path="obligations" element={<ObligationsPage />} />
            <Route path="calendar" element={<FiscalCalendarPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="panel-user" element={<PanelUserPage
                  isForced={false}
                  onSuccessChange={() => {}}
            />}
            />
          </Route>

          {/* ===== SUPERVISOR ===== */}
          <Route
            path="/supervisor"
            element={
              <ProtectedRoute allowedRoles={['SUPERVISOR']}>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="approval" element={<ApprovalPage />} />
            <Route path="planning" element={<PlanningPage />} />
            <Route path="monitor" element={<MonitorPage />} />
            <Route path="clients" element={<ClientsPage />} />
            <Route path="expedientes/:clientId?" element={<ClientDossier />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="projects/:projectId" element={<ProjectDetailPage />} />
            <Route path="team" element={<TeamDashboardPage />} />
            <Route path="team/:userId" element={<TeamMemberPage />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route path="kanban" element={<KanbanPage />} />
            <Route path="tasks/:taskId" element={<TaskDetailPage />} />
            <Route path="time-tracker" element={<TimeTrackerPage />} />
            <Route path="activities" element={<ActivityHistoryPage />} />
            <Route path="suggestions" element={<SuggestionsPage />} />
            <Route path="capture" element={<CaptureSettingsPage />} />
            <Route path="obligations" element={<ObligationsPage />} />
            <Route path="calendar" element={<FiscalCalendarPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="panel-user" element={<PanelUserPage
                  isForced={false}
                  onSuccessChange={() => {}}
            />}
            />
          </Route>

          {/* ===== ADMIN ===== */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={['SUPERUSER', 'ADMIN']}>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="approval" element={<ApprovalPage />} />
            <Route path="planning" element={<PlanningPage />} />
            <Route path="monitor" element={<MonitorPage />} />
            <Route path="margin" element={<MarginPage />} />
            <Route path="tracker-settings" element={<TrackerSettingsPage />} />
            <Route path="provider-sync" element={<ProviderSyncPage />} />
            <Route element={<SettingsLayout />}>
              <Route path="users" element={<UsersPage />} />
              <Route path="tracked-apps" element={<TrackedAppsPage />} />
              <Route path="rates" element={<RatesPage />} />
              <Route path="costs" element={<CostsPage />} />
            </Route>
            <Route path="clients" element={<ClientsPage />} />
            <Route path="expedientes/:clientId?" element={<ClientDossier />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="projects/:projectId" element={<ProjectDetailPage />} />
            <Route path="team" element={<TeamDashboardPage />} />
            <Route path="team/:userId" element={<TeamMemberPage />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route path="kanban" element={<KanbanPage />} />
            <Route path="tasks/:taskId" element={<TaskDetailPage />} />
            <Route path="time-tracker" element={<TimeTrackerPage />} />
            <Route path="activities" element={<ActivityHistoryPage />} />
            <Route path="suggestions" element={<SuggestionsPage />} />
            <Route path="capture" element={<CaptureSettingsPage />} />
            <Route path="obligations" element={<ObligationsPage />} />
            <Route path="calendar" element={<FiscalCalendarPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="panel-user" element={<PanelUserPage
                  isForced={false}
                  onSuccessChange={() => {}}
            />}
            />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}
