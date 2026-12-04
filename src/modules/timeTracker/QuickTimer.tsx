import React, { useState } from 'react'
import { Pause, Play, Square } from 'lucide-react'
import { useTimer, isUnassigned } from './useTimer'
import StopTimerModal from './StopTimerModal'
import { formatClock } from '../../services/billing'

// Cronómetro rápido del pie del menú lateral (visible en todas las pantallas): un clic
// empieza a contar sin elegir nada; al detenerlo se asigna a un cliente, proyecto o tarea.
export default function QuickTimer({ compact = false, bar = false }: { compact?: boolean; /** Versión clara para la barra superior en móvil. */ bar?: boolean }) {
  const timer = useTimer({ activeOnly: true })
  const { active, running, elapsed } = timer
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const start = async () => {
    if (busy) return // evita crear dos cronómetros con un doble clic
    setBusy(true)
    setError(null)
    try {
      setError(await timer.start({ clientId: '', projectId: '', taskId: '', description: '' }))
    } catch {
      setError('No se pudo iniciar el cronómetro.')
    } finally {
      setBusy(false)
    }
  }

  const stop = () => (isUnassigned(active) ? setOpen(true) : timer.stop())

  const description = active?.description || 'Sin asignar'

  if (bar) {
    return (
      <>
        {active ? (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-solid border-info-line bg-info-soft py-0.5 pr-0.5 pl-2.5" title={description}>
            <span aria-hidden="true" className={`size-2 rounded-full ${running ? 'bg-success motion-safe:animate-[qt-pulse_1.4s_ease-in-out_infinite]' : 'bg-muted/50'}`} />
            <span className="font-mono text-sm font-semibold text-ink tabular-nums">{formatClock(elapsed)}</span>
            <button type="button" className="inline-grid size-9 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-ink hover:bg-white" onClick={() => (running ? timer.pause() : timer.resume())} aria-label={running ? 'Pausar cronómetro' : 'Reanudar cronómetro'}>
              {running ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
            </button>
            <button type="button" className="inline-grid size-9 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-danger hover:bg-white" onClick={stop} aria-label="Detener cronómetro">
              <Square size={13} aria-hidden="true" />
            </button>
          </span>
        ) : (
          <button type="button" className="btn btn-ghost size-10 p-0" onClick={start} disabled={busy} aria-label="Iniciar cronómetro" title={error ?? 'Iniciar cronómetro'}>
            <Play size={15} aria-hidden="true" />
          </button>
        )}
        {open && <StopTimerModal timer={timer} onClose={() => setOpen(false)} />}
      </>
    )
  }

  if (!active) {
    return (
      <div className="grid gap-1.5">
        {error && <span role="alert" className="text-xs text-[#F3A6A0]">{error}</span>}
        <button
          type="button"
          className={`inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-white/25 bg-transparent font-semibold text-nav-text hover:border-brass hover:text-white disabled:opacity-50 ${compact ? 'size-10 p-0' : 'w-full px-3 text-sm'}`}
          onClick={start}
          disabled={busy}
          title="Empieza a contar tu tiempo ahora; después asignas cliente y proyecto"
          aria-label={compact ? 'Iniciar cronómetro' : undefined}
        >
          <Play size={14} strokeWidth={2.2} aria-hidden="true" className="text-brass" />
          {!compact && 'Iniciar cronómetro'}
        </button>
      </div>
    )
  }

  const pauseBtn = (
    <button type="button" className="inline-grid size-9 cursor-pointer place-items-center rounded-md border-0 bg-white/10 text-white hover:bg-white/20" onClick={() => (running ? timer.pause() : timer.resume())} aria-label={running ? 'Pausar cronómetro' : 'Reanudar cronómetro'}>
      {running ? <Pause size={15} strokeWidth={2.25} aria-hidden="true" /> : <Play size={15} strokeWidth={2.25} aria-hidden="true" />}
    </button>
  )
  const stopBtn = (
    <button type="button" className="inline-grid size-9 cursor-pointer place-items-center rounded-md border-0 bg-brass text-ink hover:bg-brass-hover" onClick={stop} aria-label="Detener cronómetro">
      <Square size={13} strokeWidth={2.4} aria-hidden="true" />
    </button>
  )

  return (
    <>
      {compact ? (
        <div className="grid justify-items-center gap-1.5 rounded-lg bg-white/6 py-2" title={`${description} · ${formatClock(elapsed)}`}>
          <span aria-hidden="true" className={`size-2 rounded-full ${running ? 'bg-[#6FCF97] motion-safe:animate-[qt-pulse_1.4s_ease-in-out_infinite]' : 'bg-white/40'}`} />
          <span className="font-mono text-[0.62rem] text-white tabular-nums">{formatClock(elapsed).slice(0, 5)}</span>
          {pauseBtn}
          {stopBtn}
        </div>
      ) : (
        <div className="grid gap-2 rounded-lg bg-white/6 p-3" title={description}>
          <span className="flex items-center justify-between gap-2 text-[0.66rem] font-semibold tracking-[0.1em] text-nav-label uppercase">
            Cronómetro
            <span className="inline-flex items-center gap-1.5 tracking-normal normal-case">
              <span aria-hidden="true" className={`size-2 rounded-full ${running ? 'bg-[#6FCF97] motion-safe:animate-[qt-pulse_1.4s_ease-in-out_infinite]' : 'bg-white/40'}`} />
              {running ? 'En curso' : 'En pausa'}
            </span>
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className="font-mono text-[1.35rem] font-medium text-white tabular-nums">{formatClock(elapsed)}</span>
            <span className="flex gap-1.5">{pauseBtn}{stopBtn}</span>
          </span>
          <span className="truncate text-xs text-nav-text">{description}</span>
        </div>
      )}
      {open && <StopTimerModal timer={timer} onClose={() => setOpen(false)} />}
    </>
  )
}
