import type { ReactNode } from 'react'

/** Barra de filtros: campos etiquetados en fila que se acomodan en móvil. */
export function FilterBar({ children, actions, label = 'Filtros', className = '' }: {
  children: ReactNode
  actions?: ReactNode
  label?: string
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={`mb-4 flex flex-wrap items-end gap-3 rounded-[10px] border border-solid border-border bg-surface p-3 print:hidden ${className}`}>
      {children}
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** Campo con rótulo en mayúsculas pequeñas sobre el control. */
export function Field({ label, children, hint, className = '', required = false }: {
  label: ReactNode
  children: ReactNode
  hint?: ReactNode
  className?: string
  required?: boolean
}) {
  return (
    <label className={`grid min-w-0 content-start gap-1.5 ${className}`}>
      <span className="text-[0.68rem] font-semibold tracking-[0.08em] text-muted uppercase">
        {label}{required && <span aria-hidden="true" className="text-danger"> *</span>}
      </span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  )
}
