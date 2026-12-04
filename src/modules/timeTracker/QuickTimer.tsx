import React, { useState } from 'react'
import { Pause, Play, Square } from 'lucide-react'
import { useTimer, isUnassigned } from './useTimer'
import StopTimerModal from './StopTimerModal'
import { formatClock } from '../../services/billing'

// Botón de la barra superior (visible en todas las pantallas): un clic empieza a contar
// sin elegir nada; al detenerlo se asigna a un cliente, proyecto o tarea.
export default function QuickTimer() {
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

  if (!active) {
    return (
      <>
        {error && <span className="text-[0.85rem] text-danger">{error}</span>}
        <button className="btn btn-ghost btn-sm min-h-11 whitespace-nowrap" onClick={start} disabled={busy} title="Empieza a contar tu tiempo ahora; después asignas cliente y proyecto">
          <Play size={14} strokeWidth={2} aria-hidden="true" />
          Iniciar ahora
        </button>
      </>
    )
  }

  return (
    <>
      <div className="flex items-center gap-2 rounded-lg border border-solid border-info-line bg-info-soft py-1 pr-1 pl-3" title={active.description || 'Cronómetro en curso'}>
        <span aria-hidden="true" className={`size-[9px] shrink-0 rounded-full ${running ? 'bg-success motion-safe:animate-[qt-pulse_1.4s_ease-in-out_infinite]' : 'bg-muted/50'}`} />
        <span className="font-mono text-[0.95rem] font-semibold text-ink tabular-nums">{formatClock(elapsed)}</span>
        <button className="btn btn-sm size-10 p-0" onClick={() => (running ? timer.pause() : timer.resume())} aria-label={running ? 'Pausar' : 'Reanudar'}>
          {running ? <Pause size={15} strokeWidth={2.25} aria-hidden="true" /> : <Play size={15} strokeWidth={2.25} aria-hidden="true" />}
        </button>
        <button className="btn btn-ghost btn-sm min-h-10" onClick={stop}>
          <Square size={13} strokeWidth={2.25} aria-hidden="true" className="text-danger" />
          Detener
        </button>
      </div>
      {open && <StopTimerModal timer={timer} onClose={() => setOpen(false)} />}
    </>
  )
}
