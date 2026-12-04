import type { ReactNode } from 'react'

export function PageHeader({ title, description, actions, eyebrow }: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  /** Rótulo corto sobre el título (fecha, periodo o sección). */
  eyebrow?: ReactNode
}) {
  return (
    <header className="page-heading">
      <div className="grid min-w-0 gap-1.5">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="m-0">{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div>}
    </header>
  )
}
