import { PageHeader } from '../../components/PageHeader'
import React, { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { where } from 'firebase/firestore'
import { activitiesService } from './activitiesService'
import { trackedAppsService } from './trackedAppsService'
import { appNameOf } from './appName'
import { dayRange, fmtDur, fmtTime, todayStr } from './format'
import { timeSuggestionsService } from '../suggestions/timeSuggestionsService'
import { buildSuggestion, groupActivities, totalSeconds, MIN_BLOCK_SECONDS } from '../suggestions/groupActivities'
import { useAuth, homeRouteForRole } from '../../hooks/useAuth'
import { useConfirm } from '../../hooks/useConfirm'
import { Activity, TimeSuggestion, TrackedApp } from '../../models'
import { ArrowRight, Globe, Sparkles, Trash2 } from 'lucide-react'
import { EmptyState, Field, FilterBar, KpiCard, KpiGrid, SectionCard } from '../../components/ui'

export default function ActivityHistoryPage() {
  const { profile } = useAuth()
  const [all, setAll] = useState<Activity[]>([])
  const [apps, setApps] = useState<TrackedApp[]>([])
  const [suggestions, setSuggestions] = useState<TimeSuggestion[]>([])
  const [loading, setLoading] = useState(true)
  const [day, setDay] = useState(todayStr())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; link?: boolean } | null>(null)
  const { confirm, dialog } = useConfirm()

  useEffect(() => trackedAppsService.subscribe(setApps), [])

  // Las reglas solo dejan leer lo propio: las consultas SIEMPRE filtran por userId.
  useEffect(() => {
    if (!profile) return
    const u1 = activitiesService.subscribe((items) => { setAll(items); setLoading(false) }, [where('userId', '==', profile.id)])
    const u2 = timeSuggestionsService.subscribe(setSuggestions, [where('userId', '==', profile.id)])
    return () => { u1(); u2() }
  }, [profile])

  const [start, end] = dayRange(day)
  const rows = useMemo(
    () => all.filter((a) => a.startTime >= start && a.startTime < end).sort((a, b) => a.startTime - b.startTime),
    [all, start, end]
  )

  // Actividades que ya están en una sugerencia pendiente o aprobada no se pueden volver a elegir (HU-60).
  // Las de una sugerencia descartada no se sugieren solas (HU-61), pero se pueden elegir a mano.
  const { blocked, discarded } = useMemo(() => {
    const blocked = new Map<string, 'PENDING' | 'APPROVED'>()
    const discarded = new Set<string>()
    suggestions.forEach((s) => s.activityIds.forEach((id) => {
      if (s.status === 'DISCARDED') discarded.add(id)
      else blocked.set(id, s.status)
    }))
    return { blocked, discarded }
  }, [suggestions])

  const selectable = useMemo(() => rows.filter((r) => !blocked.has(r.id)), [rows, blocked])

  // Si cambia el día o una actividad deja de estar disponible, se limpia lo seleccionado que ya no aplica.
  useEffect(() => {
    setSelected((prev) => new Set([...prev].filter((id) => selectable.some((r) => r.id === id))))
  }, [selectable])

  const selectedRows = selectable.filter((r) => selected.has(r.id))
  const selectedSeconds = totalSeconds(selectedRows)
  const daySeconds = totalSeconds(rows)
  const byApp = useMemo(() => {
    const m = new Map<string, number>()
    rows.forEach((a) => { const n = appNameOf(a.domain, apps); m.set(n, (m.get(n) ?? 0) + a.duration) })
    return [...m.entries()].map(([name, seconds]) => ({ name, seconds })).sort((a, b) => b.seconds - a.seconds)
  }, [rows, apps])
  const maxSeconds = Math.max(1, ...byApp.map((r) => r.seconds))

  const toggle = (id: string) => setSelected((prev) => {
    const n = new Set(prev)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })
  const allSelected = selectable.length > 0 && selected.size === selectable.length
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(selectable.map((r) => r.id)))

  const removeSelected = async () => {
    if (!(await confirm({ title: `¿Eliminar ${selected.size} actividad(es)?`, message: 'Esta acción no se puede deshacer.', confirmLabel: 'Eliminar', danger: true }))) return
    setBusy(true)
    try { await Promise.all([...selected].map((id) => activitiesService.remove(id))) } finally { setBusy(false) }
  }

  // HU-60: una sugerencia con exactamente lo que la persona seleccionó.
  const suggestSelected = async () => {
    if (!profile || selectedRows.length === 0) return
    setBusy(true); setNotice(null)
    try {
      await timeSuggestionsService.create(buildSuggestion(selectedRows, profile.id, (d) => appNameOf(d, apps)))
      setNotice({ text: `Se creó 1 sugerencia con ${selectedRows.length} actividad(es) (${fmtDur(selectedSeconds)}).`, link: true })
      setSelected(new Set())
    } finally { setBusy(false) }
  }

  // HU-61: el sistema agrupa solo las actividades disponibles del día en bloques de trabajo.
  const suggestDay = async () => {
    if (!profile) return
    setNotice(null)
    const available = rows.filter((r) => !blocked.has(r.id) && !discarded.has(r.id))
    if (available.length === 0) return setNotice({ text: 'No hay actividades disponibles para sugerir en este día.' })
    const groups = groupActivities(available)
    const valid = groups.filter((g) => totalSeconds(g) >= MIN_BLOCK_SECONDS)
    const skipped = groups.filter((g) => totalSeconds(g) < MIN_BLOCK_SECONDS).reduce((n, g) => n + g.length, 0)
    if (valid.length === 0) {
      return setNotice({ text: 'Las actividades de este día son muy cortas para sugerir horas solas. Puedes seleccionarlas y generar una sugerencia a mano.' })
    }
    setBusy(true)
    try {
      await Promise.all(valid.map((g) => timeSuggestionsService.create(buildSuggestion(g, profile.id, (d) => appNameOf(d, apps)))))
      const used = valid.reduce((n, g) => n + g.length, 0)
      setNotice({
        text: `Se generaron ${valid.length} sugerencia(s) con ${used} actividad(es).` + (skipped ? ` ${skipped} actividad(es) muy cortas quedaron sin agrupar.` : ''),
        link: true,
      })
      setSelected(new Set())
    } finally { setBusy(false) }
  }

  const base = profile ? homeRouteForRole(profile.role) : ''

  // Línea del día: de las 8:00 a las 20:00, ampliada si hay actividad fuera de ese rango.
  const hourOf = (ms: number) => { const d = new Date(ms); return d.getHours() + d.getMinutes() / 60 }
  const firstHour = Math.min(8, ...rows.map((r) => Math.floor(hourOf(r.startTime))))
  const lastHour = Math.max(20, ...rows.map((r) => Math.ceil(hourOf(r.endTime))))
  const span = Math.max(1, lastHour - firstHour)
  const hours = Array.from({ length: span + 1 }, (_, i) => firstHour + i)

  return (
    <div className="min-w-0">
      {dialog}
      <PageHeader
        eyebrow="Captura automática"
        title="Historial de actividades"
        description="Lo que capturó la extensión de Chrome. Solo tú puedes ver tu historial."
        actions={<Link to={`${base}/suggestions`} className="btn btn-ghost no-underline">Sugerencias de horas <ArrowRight size={15} aria-hidden="true" /></Link>}
      />

      {notice && (
        <div role="status" className="alert alert-success flex flex-wrap items-center gap-2">
          {notice.text} {notice.link && <Link to={`${base}/suggestions`} className="font-semibold">Ver sugerencias de horas</Link>}
        </div>
      )}

      <FilterBar
        label="Día y acciones"
        actions={<>
          <button className="btn btn-ghost" disabled={busy || rows.length === 0} onClick={suggestDay}><Sparkles size={16} aria-hidden="true" /> Sugerir horas del día</button>
          <button className="btn" disabled={selected.size === 0 || busy} onClick={suggestSelected}>
            Sugerir con las seleccionadas{selected.size > 0 && <span className="font-mono"> ({fmtDur(selectedSeconds)})</span>}
          </button>
          <button className="btn btn-ghost text-danger-ink" disabled={selected.size === 0 || busy} onClick={removeSelected}>
            <Trash2 size={15} aria-hidden="true" /> Eliminar{selected.size > 0 && <span className="font-mono"> ({selected.size})</span>}
          </button>
        </>}
      >
        <Field label="Día">
          <span className="flex gap-2">
            <input className="field font-mono" type="date" value={day} max={todayStr()} onChange={(e) => e.target.value && setDay(e.target.value)} />
            {day !== todayStr() && <button className="btn btn-ghost" onClick={() => setDay(todayStr())}>Hoy</button>}
          </span>
        </Field>
      </FilterBar>

      <KpiGrid min={180}>
        <KpiCard size="md" label="Tiempo capturado" value={fmtDur(daySeconds)} />
        <KpiCard size="md" label="Actividades" value={rows.length} />
        <KpiCard size="md" label="Seleccionado" value={fmtDur(selectedSeconds)} detail={`${selected.size} actividad(es)`} />
      </KpiGrid>

      {rows.length > 0 && (
        <div className="mb-5 flex flex-wrap items-start gap-5">
          <SectionCard title="Línea del día" className="min-w-0 flex-[2_1_460px]" description="Cada bloque es una actividad; su color indica si ya está en una sugerencia.">
            <div role="img" aria-label={`${rows.length} actividades entre las ${firstHour}:00 y las ${lastHour}:00`} className="grid gap-1.5">
              <div className="relative h-12 overflow-hidden rounded-md bg-subtle">
                {hours.slice(1, -1).map((h) => <span key={h} aria-hidden="true" className="absolute inset-y-0 w-px bg-white" style={{ left: `${((h - firstHour) / span) * 100}%` }} />)}
                {rows.map((r) => {
                  const state = blocked.get(r.id)
                  const left = ((hourOf(r.startTime) - firstHour) / span) * 100
                  const width = Math.max(0.4, ((hourOf(r.endTime) - hourOf(r.startTime)) / span) * 100)
                  const color = state === 'APPROVED' ? 'bg-success' : state === 'PENDING' ? 'bg-info-mid' : selected.has(r.id) ? 'bg-brass' : 'bg-action'
                  return <span key={r.id} title={`${fmtTime(r.startTime)}–${fmtTime(r.endTime)} · ${appNameOf(r.domain, apps)}`} className={`absolute inset-y-1.5 rounded-sm ${color}`} style={{ left: `${left}%`, width: `${width}%` }} />
                })}
              </div>
              <div className="relative h-4">
                {hours.filter((_, i) => i % 2 === 0).map((h) => <span key={h} className="absolute -translate-x-1/2 font-mono text-[0.65rem] text-muted" style={{ left: `${((h - firstHour) / span) * 100}%` }}>{h}:00</span>)}
              </div>
            </div>
            <ul className="m-0 mt-3 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-xs text-muted">
              <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-action" />Disponible</li>
              <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-brass" />Seleccionada</li>
              <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-info-mid" />En sugerencia</li>
              <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm bg-success" />Registrada</li>
            </ul>
          </SectionCard>
          <SectionCard title="Por aplicación" className="min-w-0 flex-[1_1_300px]">
            {byApp.map((r) => (
              <div className="bar-row grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_56px]" key={r.name}>
                <span className="bar-label">{r.name}</span>
                <div className="bar-track"><div className="bar-fill" style={{ width: `${(r.seconds / maxSeconds) * 100}%` }} /></div>
                <span className="bar-value">{fmtDur(r.seconds)}</span>
              </div>
            ))}
          </SectionCard>
        </div>
      )}

      {loading ? <p role="status" className="text-muted">Cargando…</p> : rows.length === 0 ? (
        <EmptyState icon={Globe} title="No hay actividades capturadas este día">Elige otro día o revisa que la extensión de Chrome esté activa.</EmptyState>
      ) : (
        <div className="min-w-0 overflow-x-auto print:overflow-visible">
          <table className="data-table">
            <thead>
              <tr>
                <th className="w-8"><input type="checkbox" className="size-4" checked={allSelected} disabled={selectable.length === 0} onChange={toggleAll} aria-label="Seleccionar todas" /></th>
                <th>Horario</th><th>Aplicación</th><th>Página</th><th className="num">Duración</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const state = blocked.get(a.id)
                return (
                  <tr key={a.id} className={state ? '[&_td]:bg-canvas [&_td]:text-muted' : selected.has(a.id) ? '[&_td]:bg-accent-soft' : undefined}>
                    <td><input type="checkbox" className="size-4" checked={selected.has(a.id)} disabled={!!state} onChange={() => toggle(a.id)} aria-label={`Seleccionar ${a.title}`} /></td>
                    <td className="font-mono text-[0.82rem] whitespace-nowrap">{fmtTime(a.startTime)} – {fmtTime(a.endTime)}</td>
                    <td>
                      <span className="flex flex-wrap items-center gap-2"><strong>{appNameOf(a.domain, apps)}</strong>
                        {state && <span className={`pill ${state === 'APPROVED' ? 'ok' : 'info'}`}>{state === 'APPROVED' ? 'Registrada' : 'En sugerencia'}</span>}</span>
                      <small className="font-mono text-muted">{a.domain}</small>
                    </td>
                    <td className="max-w-[28rem]">{a.title}</td>
                    <td className="num">{fmtDur(a.duration)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 max-w-[80ch] text-xs leading-relaxed text-muted">
        Estas actividades aún no son horas oficiales. Selecciona las que quieras o usa «Sugerir horas del día», revisa el resultado en
        «Sugerencias de horas» y, al aprobarlas, pasarán a «Registro de tiempos». Para borrar una actividad que ya está en una sugerencia, primero elimina la sugerencia.
      </p>
    </div>
  )
}
