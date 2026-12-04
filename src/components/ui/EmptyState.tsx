import type { ReactNode } from 'react'
import { Inbox, type LucideIcon } from 'lucide-react'

/** Mensaje uniforme para listas o tablas sin datos. */
export function EmptyState({ title, children, icon: Icon = Inbox, action, compact = false }: {
  title: string
  children?: ReactNode
  icon?: LucideIcon
  action?: ReactNode
  compact?: boolean
}) {
  return (
    <div className={`grid justify-items-center gap-2 rounded-[10px] border border-dashed border-control bg-surface text-center ${compact ? 'p-5' : 'px-6 py-10'}`}>
      <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-subtle text-muted">
        <Icon size={20} strokeWidth={1.75} />
      </span>
      <p className="m-0 font-semibold text-ink">{title}</p>
      {children && <p className="m-0 max-w-[48ch] text-sm text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
