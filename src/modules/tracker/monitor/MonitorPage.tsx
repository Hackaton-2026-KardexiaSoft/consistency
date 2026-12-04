// Monitor en vivo de los equipos con agente (sustituye al panel por WebSocket de Monitoreo-Contadores).
// Solo muestra metadatos de ventana: no hay capturas de pantalla ni teclas (RN-01).
import React, { useEffect, useState } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import type { Device } from '../types'
import { COL, useLive } from '../data'
import { ErrorNote } from '../ui'
import { timeAgo } from '../../../services/period'

const STALE_MS = 3 * 60 * 1000

export default function MonitorPage() {
  const { profile } = useAuth()
  const ok = !!profile && profile.role !== 'OPERATOR'
  const devices = useLive<Device>(COL.devices, ok ? [] : null, [ok])
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15000)
    return () => clearInterval(t)
  }, [])
  if (!profile) return null
  if (!ok) return <div className="module-page"><h1>Monitor en vivo</h1><p>No tienes permiso para ver esta sección.</p></div>

  const rows = [...devices.items].sort((a, b) => b.lastSync - a.lastSync)
  return (
    <div className="module-page">
      <h1>Monitor en vivo</h1>
      <p className="page-subtitle">Equipos con el agente de captura. Se actualiza solo; un equipo sin sincronizar en 3 minutos aparece sin conexión.</p>
      <ErrorNote text={devices.error} />
      <table className="data-table">
        <thead>
          <tr>
            <th>Estado</th>
            <th>Colaborador</th>
            <th>Equipo</th>
            <th>Aplicación</th>
            <th>Ventana</th>
            <th>Última sincronización</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const offline = Date.now() - d.lastSync > STALE_MS
            const label = offline ? 'Sin conexión' : d.status === 'PAUSED' ? 'En pausa privada' : d.idle ? 'Inactivo' : 'Capturando'
            const dot = offline || d.status === 'PAUSED' ? 'tt-off-dot' : d.idle ? 'tt-idle-dot' : ''
            return (
              <tr key={d.id}>
                <td>
                  <span className={`tt-live-dot ${dot}`} />
                  {label}
                </td>
                <td>{d.userName}</td>
                <td>
                  {d.name}
                  <div className="muted">
                    {d.os} · agente {d.agentVersion}
                  </div>
                </td>
                <td>{d.status === 'PAUSED' ? '—' : d.currentApp}</td>
                <td style={{ maxWidth: 380 }}>
                  {d.status === 'PAUSED' ? <span className="muted">Oculto durante la pausa</span> : d.currentTitle}
                  {d.status !== 'PAUSED' && d.currentUrl && <div className="muted">{d.currentUrl}</div>}
                </td>
                <td>{d.lastSync ? timeAgo(d.lastSync) : '—'}</td>
              </tr>
            )
          })}
          {!rows.length && (
            <tr>
              <td colSpan={6} className="muted">
                Ningún equipo ha enviado datos todavía. Instala el agente (carpeta <code>agent/</code> del repositorio) en la PC del colaborador.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
