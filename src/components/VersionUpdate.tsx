import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

const checkInterval = 30_000
const idleTime = 15_000
const editable = 'input, select, textarea, [contenteditable]:not([contenteditable="false"])'

export function VersionUpdate() {
  const { pathname } = useLocation()
  const [available, setAvailable] = useState(false)

  useEffect(() => {
    if (!__SISCOUNT_BUILD_ID__) return

    const request = new AbortController()
    let checking = false
    let lastInteraction = Date.now()
    let edited = false

    const recordInteraction = () => { lastInteraction = Date.now() }
    const recordEdit = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(editable)) edited = true
    }

    const check = async () => {
      if (document.hidden || checking) return
      checking = true
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}version.json`, {
          cache: 'no-store', signal: request.signal,
        })
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return
        const { id } = await response.json()
        if (request.signal.aborted || typeof id !== 'string' || !id || id === __SISCOUNT_BUILD_ID__) return

        const inUse = edited || document.activeElement?.matches(editable) || document.querySelector('dialog[open]')
        if (!document.hidden && !inUse && Date.now() - lastInteraction >= idleTime) {
          window.location.reload()
        } else {
          setAvailable(true)
        }
      } catch {
        // Una desconexión temporal no interrumpe la sesión. Se vuelve a comprobar más tarde.
      } finally {
        checking = false
      }
    }

    document.addEventListener('input', recordEdit, true)
    document.addEventListener('change', recordEdit, true)
    document.addEventListener('pointerdown', recordInteraction, true)
    document.addEventListener('keydown', recordInteraction, true)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    const interval = window.setInterval(check, checkInterval)
    void check()

    return () => {
      request.abort()
      window.clearInterval(interval)
      document.removeEventListener('input', recordEdit, true)
      document.removeEventListener('change', recordEdit, true)
      document.removeEventListener('pointerdown', recordInteraction, true)
      document.removeEventListener('keydown', recordInteraction, true)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [pathname])

  if (!available) return null
  return (
    <aside className="no-print fixed right-4 bottom-4 left-4 z-40 ml-auto flex max-w-sm flex-wrap items-center gap-3 rounded-xl border border-solid border-border bg-surface p-4 shadow-lg">
      <p role="status" className="m-0 flex-1 text-sm">Hay una versión nueva de Siscount. Guarda tus cambios antes de actualizar.</p>
      <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>Actualizar</button>
    </aside>
  )
}
