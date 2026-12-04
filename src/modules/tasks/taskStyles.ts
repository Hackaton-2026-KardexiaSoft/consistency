export const taskCard = 'mb-[0.6rem] block rounded-[10px] border border-solid border-border bg-white px-[0.9rem] py-[0.8rem] no-underline hover:border-control hover:shadow-[0_2px_8px_rgba(20,28,46,0.08)]'
export const taskCardTitle = 'mb-[0.35rem] flex justify-between gap-2 text-[0.9rem] font-semibold'
export const taskCardMeta = 'flex flex-col gap-[0.15rem] text-[0.78rem] text-muted [&>span]:flex [&>span]:items-center [&>span]:gap-[5px]'
export const taskFeedback = 'my-3 rounded-[7px] border border-solid border-border bg-subtle p-3 text-foreground'
export const taskDeadline = 'mt-3 inline-flex items-center gap-1.5 rounded-md px-[9px] py-1.5 text-[12px] font-semibold'

export const taskDeadlineTone = {
  safe: 'bg-success-soft text-success-ink',
  completed: 'bg-success-soft text-success-ink',
  warning: 'bg-warning-soft text-warning-ink',
  danger: 'bg-danger-soft text-danger-ink',
  overdue: 'bg-danger-soft text-danger-ink',
  neutral: 'bg-subtle text-muted',
} as const
