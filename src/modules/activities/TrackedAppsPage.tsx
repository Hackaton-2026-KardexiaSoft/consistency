import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useState } from 'react'
import { trackedAppsService } from './trackedAppsService'
import { useAuth } from '../../hooks/useAuth'
import { TrackedApp } from '../../models'
import { Globe, Info, Plus, Power, Trash2 } from 'lucide-react'
import { EmptyState, Field } from '../../components/ui'

// "https://www.Mail.Google.com/inbox?x=1" -> "mail.google.com"
export function normalizeDomain(input: string): string {
  return input.trim().toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .split(/[/?#]/)[0]
    .replace(/:\d+$/, '')
    .replace(/^www\./, '')
}
const DOMAIN_RE = /^([a-z0-9-]+\.)+[a-z]{2,}$/

// Atajos para no escribir los dominios más comunes.
const SUGGESTIONS = [
  { name: 'Gmail', domain: 'mail.google.com' },
  { name: 'Google Calendar', domain: 'calendar.google.com' },
  { name: 'Google Docs / Sheets', domain: 'docs.google.com' },
  { name: 'Google Drive', domain: 'drive.google.com' },
  { name: 'Outlook (web)', domain: 'outlook.office.com' },
  { name: 'Microsoft Teams', domain: 'teams.microsoft.com' },
  { name: 'SAT', domain: 'sat.gob.mx' },
  { name: 'IMSS', domain: 'imss.gob.mx' },
]

export default function TrackedAppsPage() {
  const { profile } = useAuth()
  const [apps, setApps] = useState<TrackedApp[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({ name: '', domain: '' })
  const [error, setError] = useState<string | null>(null)

  useEffect(() => trackedAppsService.subscribe((items) => { setApps(items); setLoading(false) }), [])

  const add = async (name: string, rawDomain: string) => {
    setError(null)
    const domain = normalizeDomain(rawDomain)
    if (!DOMAIN_RE.test(domain)) return setError('Escribe un dominio válido, por ejemplo mail.google.com')
    if (apps.some((a) => normalizeDomain(a.domain) === domain)) return setError('Esa aplicación ya está en la lista.')
    await trackedAppsService.create({ name: name.trim() || domain, domain, active: true, createdAt: Date.now(), createdBy: profile?.id ?? '' })
    setForm({ name: '', domain: '' })
  }

  const remove = async (a: TrackedApp) => {
    if (window.confirm(`¿Quitar "${a.name}" de la lista? Dejará de registrarse en todos los equipos.`)) await trackedAppsService.remove(a.id)
  }

  const sorted = [...apps].sort((a, b) => a.name.localeCompare(b.name))
  const missing = SUGGESTIONS.filter((s) => !apps.some((a) => normalizeDomain(a.domain) === s.domain))

  return (
    <div className="mx-auto min-w-0 max-w-[1000px]">
      <PageHeader eyebrow="Administración" title="Aplicaciones a registrar" description="Lea Memory solo registra la actividad de tu equipo cuando entra a las aplicaciones de esta lista." />

      <div className="alert alert-info flex items-start gap-2.5">
        <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span>Es una lista de <strong>sitios web</strong>: un dominio cubre también sus subdominios (<code>sat.gob.mx</code> incluye <code>portal.sat.gob.mx</code>).
        Los cambios llegan a todas las extensiones en un máximo de 15 minutos. Mientras la lista esté vacía no se registra nada.
        Los programas de escritorio (Excel, Word, etc.) no se pueden detectar desde el navegador.</span>
      </div>

      <form className="mb-4 grid gap-3 rounded-[10px] border border-solid border-border bg-surface p-4 sm:grid-cols-[1fr_1.3fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void add(form.name, form.domain) }}>
        <Field label="Nombre"><input className="field w-full" placeholder="Ej. Gmail" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Dominio" required><input className="field w-full font-mono" placeholder="mail.google.com" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} required /></Field>
        <button type="submit" className="btn"><Plus size={16} aria-hidden="true" /> Agregar</button>
        {error && <div role="alert" className="alert alert-error col-span-full m-0">{error}</div>}
        {missing.length > 0 && (
          <div className="col-span-full flex flex-wrap items-center gap-1.5 border-0 border-t border-solid border-subtle pt-3 text-[0.82rem]">
            <span className="mr-1 text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">Agregar rápido</span>
            {missing.map((sg) => <button key={sg.domain} type="button" className="chip-btn inline-flex items-center gap-1" onClick={() => add(sg.name, sg.domain)}><Plus size={12} aria-hidden="true" />{sg.name}</button>)}
          </div>
        )}
      </form>

      {loading ? <p role="status" className="text-muted">Cargando…</p> : sorted.length === 0 ? (
        <EmptyState icon={Globe} title="Aún no hay aplicaciones">Por ahora no se registra ninguna actividad. Agrega un dominio o usa «Agregar rápido».</EmptyState>
      ) : (
        <div className="min-w-0 overflow-x-auto print:overflow-visible">
          <table className="data-table">
            <thead><tr><th>Aplicación</th><th>Dominio</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
            <tbody>
              {sorted.map((a) => (
                <tr key={a.id} className={a.active ? undefined : '[&_td]:text-muted'}>
                  <td><span className="flex items-center gap-2.5"><span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-subtle text-ink"><Globe size={15} strokeWidth={1.75} /></span><strong>{a.name}</strong></span></td>
                  <td className="font-mono text-[0.85rem]">{a.domain}</td>
                  <td><span className={'pill ' + (a.active ? 'ok' : 'off')}>{a.active ? 'Activa' : 'Desactivada'}</span></td>
                  <td>
                    <div className="row-actions justify-end">
                      <button className="inline-flex items-center gap-1" onClick={() => trackedAppsService.update(a.id, { active: !a.active })}><Power size={13} aria-hidden="true" /> {a.active ? 'Desactivar' : 'Activar'}</button>
                      <button className="inline-flex items-center gap-1" onClick={() => remove(a)}><Trash2 size={13} aria-hidden="true" /> Quitar</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
