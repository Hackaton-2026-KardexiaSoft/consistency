export const taskCard = 'mb-[0.6rem] block rounded-[10px] border border-solid border-border bg-white px-[0.9rem] py-[0.8rem] no-underline hover:border-accent hover:shadow-[0_2px_8px_rgba(1,7,41,0.08)]'
export const taskCardTitle = 'mb-[0.35rem] flex justify-between gap-2 text-[0.9rem] font-semibold'
export const taskCardMeta = 'flex flex-col gap-[0.15rem] text-[0.78rem] text-muted [&>span]:flex [&>span]:items-center [&>span]:gap-[5px]'
export const taskFeedback = 'my-3 rounded-[7px] border border-solid border-slate-300 bg-slate-50 p-3 text-slate-700'
export const taskDeadline = 'mt-3 inline-flex items-center gap-1.5 rounded-md px-[9px] py-1.5 text-[12px] font-semibold'

export const taskDeadlineTone = {
  safe: 'bg-green-100 text-green-800',
  completed: 'bg-green-100 text-green-800',
  warning: 'bg-amber-100 text-amber-800',
  danger: 'bg-red-100 text-red-800',
  overdue: 'bg-red-100 text-red-800',
  neutral: 'bg-slate-100 text-slate-600',
} as const
