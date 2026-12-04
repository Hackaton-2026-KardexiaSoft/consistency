import type { ReactNode } from 'react'

export function PageHeader({ title, description, actions, eyebrow, level = 1 }: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  /** Rótulo corto sobre el título (fecha, periodo o sección). */
  eyebrow?: ReactNode
  /** 2 cuando la página vive dentro de otra con su propio h1 (p. ej. Configuración). */
  level?: 1 | 2
}) {
  const Heading = level === 1 ? 'h1' : 'h2'
  return (
    <header className="page-heading">
      <div className="grid min-w-0 gap-1.5">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <Heading className={level === 1 ? 'm-0' : 'm-0 text-[1.45rem]'}>{title}</Heading>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div>}
    </header>
  )
}
