import type { ReactNode } from 'react'

/** Tarjeta con título en serif y acciones a la derecha. */
export function SectionCard({ title, description, actions, children, className = '', flush = false, id }: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  flush?: boolean
  id?: string
}) {
  const headingId = id ? `${id}-titulo` : undefined
  return (
    <section id={id} aria-labelledby={headingId} className={`min-w-0 rounded-[10px] border border-solid border-border bg-surface ${flush ? '' : 'p-5'} ${className}`}>
      <div className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-2 ${flush ? 'px-5 pt-5 pb-3' : 'mb-4'}`}>
        <div className="grid min-w-0 gap-1">
          <h2 id={headingId} className="m-0 text-[1.15rem]">{title}</h2>
          {description && <p className="m-0 text-sm text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}
