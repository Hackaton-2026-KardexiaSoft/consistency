import { useEffect, useState } from 'react'
import { CloudOff } from 'lucide-react'

/** Franja visible mientras no hay conexión: los datos guardados siguen disponibles. */
export function ConnectionStatus() {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  if (online) return null
  return (
    <div role="status" className="no-print sticky top-0 z-[60] flex items-center justify-center gap-2 bg-warning px-4 py-1.5 text-center text-[0.82rem] font-semibold text-ink">
      <CloudOff size={15} aria-hidden="true" />
      Sin conexión: ves los datos guardados en este equipo. Los cambios se enviarán al reconectar.
    </div>
  )
}
