import type { FormEvent, ReactNode } from 'react'
import { X } from 'lucide-react'

/**
 * Panel para formularios de alta o edición. Se muestra bajo el encabezado
 * sólo cuando se pide, en lugar de dejar el formulario siempre abierto.
 */
export function FormPanel({ title, description, onClose, onSubmit, children, footer, id }: {
  title: string
  description?: ReactNode
  onClose?: () => void
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void
  children: ReactNode
  footer?: ReactNode
  id?: string
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-4 border-0 border-b border-solid border-border pb-4">
        <div className="grid gap-1">
          <h2 className="m-0 text-[1.2rem]">{title}</h2>
          {description && <p className="m-0 text-sm text-muted">{description}</p>}
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Cerrar" className="inline-grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted hover:bg-subtle hover:text-ink">
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-4 py-5">{children}</div>
      {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-border pt-4">{footer}</div>}
    </>
  )
  const cls = 'mb-6 rounded-[10px] border border-solid border-border bg-surface p-5 shadow-[0_6px_20px_rgba(20,28,46,0.06)]'
  return onSubmit
    ? <form id={id} className={cls} onSubmit={onSubmit}>{body}</form>
    : <section id={id} aria-label={title} className={cls}>{body}</section>
}
