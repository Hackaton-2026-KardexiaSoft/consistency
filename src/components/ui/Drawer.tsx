import { useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'

/**
 * Panel lateral que se desliza desde la derecha (dialog nativo): para formularios
 * de alta y edición sin perder de vista la lista. Esc o clic fuera lo cierran.
 */
export function Drawer({ title, description, onClose, onSubmit, children, footer, width = 520, busy = false }: {
  title: string
  description?: ReactNode
  onClose: () => void
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  /** Mientras guarda no se puede cerrar. */
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])
  const close = () => { if (!busy) onClose() }
  const body = (
    <>
      <header className="flex items-start justify-between gap-4 border-0 border-b border-solid border-border px-6 pt-6 pb-4">
        <div className="grid gap-1">
          <h2 className="m-0 text-[1.3rem]">{title}</h2>
          {description && <p className="m-0 text-sm text-muted">{description}</p>}
        </div>
        <button type="button" onClick={close} disabled={busy} aria-label="Cerrar panel" className="-mr-2 inline-grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted hover:bg-subtle hover:text-ink disabled:opacity-50">
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto px-6 py-5">{children}</div>
      {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-border bg-canvas px-6 py-4">{footer}</footer>}
    </>
  )
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); close() }}
      onClick={(e) => { if (e.target === e.currentTarget) close() }}
      className="drawer m-0 ml-auto h-dvh max-h-none w-full border-0 border-l border-solid border-border bg-surface p-0 text-foreground shadow-[-24px_0_60px_rgba(20,28,46,0.18)] backdrop:bg-ink/40 print:hidden"
      style={{ maxWidth: width }}
    >
      {onSubmit
        ? <form className="flex h-full flex-col" onSubmit={onSubmit}>{body}</form>
        : <div className="flex h-full flex-col">{body}</div>}
    </dialog>
  )
}
