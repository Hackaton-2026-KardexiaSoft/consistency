// Estilos compartidos de tareas (Kanban y detalle) con los tokens del sistema visual.
export const taskCard = 'block rounded-[10px] border border-solid border-border bg-surface px-3.5 py-3 text-foreground no-underline hover:border-control hover:shadow-[0_2px_8px_rgba(20,28,46,0.08)]'
export const taskCardTitle = 'mb-1.5 flex items-start justify-between gap-2 text-[0.9rem] font-semibold'
export const taskCardMeta = 'flex flex-col gap-1 text-[0.78rem] text-muted [&>span]:flex [&>span]:items-center [&>span]:gap-1.5'
export const taskFeedback = 'alert alert-error'
export const taskDeadline = 'mt-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold'

export const taskDeadlineTone = {
  safe: 'bg-info-soft text-info-ink',
  completed: 'bg-success-soft text-success-ink',
  warning: 'bg-warning-soft text-warning-ink',
  danger: 'bg-warning-soft text-warning-ink',
  overdue: 'bg-danger-soft text-danger-ink',
  neutral: 'bg-subtle text-muted',
} as const
