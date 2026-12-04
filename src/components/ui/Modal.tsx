import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

/**
 * Diálogo modal nativo (<dialog>): atrapa el foco, cierra con Esc y al hacer
 * clic fuera. Se monta abierto; quien lo usa decide cuándo renderizarlo.
 */
export function Modal({ title, description, onClose, children, footer, width = 460 }: {
  title: string
  description?: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-solid border-border bg-surface p-0 text-foreground shadow-[0_24px_60px_rgba(20,28,46,0.3)] backdrop:bg-ink/50 print:hidden"
      style={{ maxWidth: width }}
    >
      <div className="flex items-start justify-between gap-4 px-6 pt-5">
        <div className="grid gap-1">
          <h2 className="m-0 text-[1.25rem]">{title}</h2>
          {description && <p className="m-0 text-sm text-muted">{description}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="-mr-2 inline-grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted hover:bg-subtle hover:text-ink">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="px-6 py-4">{children}</div>
      {footer && <div className="flex flex-wrap justify-end gap-2 border-0 border-t border-solid border-border bg-canvas px-6 py-4">{footer}</div>}
    </dialog>
  )
}
