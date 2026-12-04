import { useEffect, useRef } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { RefreshCw, WifiOff, X } from 'lucide-react'

const checkInterval = 60_000
const idleTime = 15_000
const editable = 'input, select, textarea, [contenteditable]:not([contenteditable="false"])'

/**
 * Registra el service worker de la PWA y aplica las versiones nuevas sin
 * interrumpir: si la persona está inactiva y no edita nada, actualiza solo;
 * si no, muestra un aviso para que guarde antes de actualizar.
 */
export function VersionUpdate() {
  const interaction = useRef({ last: 0, edited: false })

  const { needRefresh: [needRefresh], offlineReady: [offlineReady, setOfflineReady], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return
      // Busca versiones nuevas cada minuto y al volver a la pestaña.
      const check = () => { if (!document.hidden && navigator.onLine) void registration.update() }
      window.setInterval(check, checkInterval)
      document.addEventListener('visibilitychange', check)
      window.addEventListener('focus', check)
    },
  })

  useEffect(() => {
    interaction.current.last = Date.now()
    const recordInteraction = () => { interaction.current.last = Date.now() }
    const recordEdit = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(editable)) interaction.current.edited = true
    }
    document.addEventListener('input', recordEdit, true)
    document.addEventListener('change', recordEdit, true)
    document.addEventListener('pointerdown', recordInteraction, true)
    document.addEventListener('keydown', recordInteraction, true)
    return () => {
      document.removeEventListener('input', recordEdit, true)
      document.removeEventListener('change', recordEdit, true)
      document.removeEventListener('pointerdown', recordInteraction, true)
      document.removeEventListener('keydown', recordInteraction, true)
    }
  }, [])

  // Versión nueva lista: se aplica sola en cuanto es seguro hacerlo.
  useEffect(() => {
    if (!needRefresh) return
    const tryApply = () => {
      const { last, edited } = interaction.current
      const inUse = edited || document.activeElement?.matches(editable) || document.querySelector('dialog[open]')
      if (!document.hidden && !inUse && Date.now() - last >= idleTime) void updateServiceWorker(true)
    }
    tryApply()
    const timer = window.setInterval(tryApply, 5_000)
    return () => window.clearInterval(timer)
  }, [needRefresh, updateServiceWorker])

  useEffect(() => {
    if (!offlineReady) return
    const timer = window.setTimeout(() => setOfflineReady(false), 6_000)
    return () => window.clearTimeout(timer)
  }, [offlineReady, setOfflineReady])

  if (needRefresh) {
    return (
      <aside aria-label="Actualización disponible" className="no-print fixed right-4 bottom-4 left-4 z-50 ml-auto flex max-w-sm flex-wrap items-center gap-3 rounded-xl border border-solid border-border bg-surface p-4 shadow-[0_16px_40px_rgba(20,28,46,0.18)]">
        <RefreshCw size={18} aria-hidden="true" className="shrink-0 text-action" />
        <p role="status" className="m-0 flex-1 text-sm">Hay una versión nueva de Siscount. Guarda tus cambios antes de actualizar.</p>
        <button type="button" className="btn btn-sm" onClick={() => void updateServiceWorker(true)}>Actualizar</button>
      </aside>
    )
  }

  if (offlineReady) {
    return (
      <aside aria-label="Uso sin conexión" className="no-print fixed right-4 bottom-4 left-4 z-50 ml-auto flex max-w-sm items-center gap-3 rounded-xl bg-ink p-4 text-white shadow-[0_16px_40px_rgba(20,28,46,0.25)]">
        <WifiOff size={18} aria-hidden="true" className="shrink-0 text-brass" />
        <p role="status" className="m-0 flex-1 text-sm">Siscount ya puede abrirse sin conexión.</p>
        <button type="button" aria-label="Cerrar aviso" className="inline-grid size-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-nav-text hover:bg-white/10" onClick={() => setOfflineReady(false)}><X size={15} aria-hidden="true" /></button>
      </aside>
    )
  }

  return null
}
