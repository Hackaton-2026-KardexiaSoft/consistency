import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useState } from 'react'
import { where } from 'firebase/firestore'
import { useAuth } from '../../hooks/useAuth'
import { activitiesService } from './activitiesService'
import { subscribeCaptureSettings, saveCaptureSettings } from './captureSettingsService'
import { normalizeDomain, isValidDomain, matchesDomain } from '../../services/domains'
import { CaptureSettings } from '../../models'
import { Globe, Plus, ShieldOff, X } from 'lucide-react'
import { EmptyState, Field, SectionCard } from '../../components/ui'

export default function CaptureSettingsPage() {
  const { profile } = useAuth()
  const [settings, setSettings] = useState<CaptureSettings | null>(null)
  const [domainInput, setDomainInput] = useState('')
  const [pending, setPending] = useState<{ domain: string; ids: string[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!profile) return
    return subscribeCaptureSettings(profile.id, setSettings)
  }, [profile])

  if (!profile) return null
  if (!settings) return <div className="min-w-0"><p role="status" className="text-muted">Cargando…</p></div>

  // ---------- HU-58: dominios excluidos ----------
  const addDomain = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null); setNotice(null); setPending(null)
    const domain = normalizeDomain(domainInput)
    if (!isValidDomain(domain)) return setError('Escribe un dominio válido, por ejemplo facebook.com')
    if (settings.excludedDomains.includes(domain)) return setError('Ese dominio ya está excluido.')
    await saveCaptureSettings(profile.id, { excludedDomains: [...settings.excludedDomains, domain] })
    setDomainInput('')
    // ¿Ya hay actividades capturadas de ese dominio? Se ofrece borrarlas.
    const mine = await activitiesService.list([where('userId', '==', profile.id)])
    const ids = mine.filter((a) => matchesDomain(a.domain, domain)).map((a) => a.id)
    if (ids.length > 0) setPending({ domain, ids })
    else setNotice(`Se excluyó ${domain}. Dejará de registrarse en tu extensión en unos minutos.`)
  }

  const removeDomain = async (domain: string) => {
    setNotice(null); setPending(null)
    await saveCaptureSettings(profile.id, { excludedDomains: settings.excludedDomains.filter((d) => d !== domain) })
  }

  const deleteCaptured = async () => {
    if (!pending) return
    await Promise.all(pending.ids.map((id) => activitiesService.remove(id)))
    setNotice(`Se eliminaron ${pending.ids.length} actividades de ${pending.domain}.`)
    setPending(null)
  }

  return (
    <div className="mx-auto min-w-0 max-w-[760px]">
      <PageHeader eyebrow="Captura automática" title="Mi captura" description="Decide qué sitios nunca se registran con Lea Memory." />

      {notice && <div role="status" className="alert alert-success">{notice}</div>}

      <SectionCard
        title="Sitios excluidos"
        description="Aunque el Administrador haya autorizado una aplicación, nunca se registrará la actividad en estos sitios ni en sus subdominios. Los cambios llegan a tu extensión en un máximo de 5 minutos."
      >
        <form className="mb-4 flex flex-wrap items-end gap-2 rounded-lg bg-canvas p-3.5" onSubmit={addDomain}>
          <Field label="Dominio" className="min-w-0 flex-1">
            <span className="relative block">
              <Globe size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input className="field w-full pl-9 font-mono" placeholder="facebook.com" value={domainInput} onChange={(e) => setDomainInput(e.target.value)} required />
            </span>
          </Field>
          <button className="btn" type="submit"><Plus size={16} aria-hidden="true" /> Excluir</button>
        </form>
        {error && <div role="alert" className="alert alert-error">{error}</div>}

        {pending && (
          <div className="alert alert-warning grid gap-3">
            <span>Ya hay <strong className="font-mono">{pending.ids.length}</strong> actividad(es) capturada(s) de <strong className="font-mono">{pending.domain}</strong>. ¿Quieres eliminarlas?</span>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-danger btn-sm" onClick={deleteCaptured}>Eliminarlas</button>
              <button className="btn btn-ghost btn-sm" onClick={() => { setNotice(`Se excluyó ${pending.domain}; se conservaron tus actividades anteriores.`); setPending(null) }}>Conservarlas</button>
            </div>
          </div>
        )}

        {settings.excludedDomains.length === 0 ? (
          <EmptyState compact icon={ShieldOff} title="No has excluido ningún sitio">Agrega un dominio para que la extensión nunca lo registre.</EmptyState>
        ) : (
          <ul className="m-0 list-none p-0">
            {settings.excludedDomains.map((d) => (
              <li key={d} className="flex items-center gap-3 border-0 border-t border-solid border-subtle py-2.5 first:border-t-0">
                <span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-subtle text-muted"><ShieldOff size={15} strokeWidth={1.75} /></span>
                <span className="flex-1 font-mono text-sm">{d}</span>
                <button className="btn btn-ghost btn-sm" aria-label={`Quitar ${d}`} onClick={() => removeDomain(d)}><X size={14} aria-hidden="true" /> Quitar</button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  )
}
