import type { LucideIcon } from 'lucide-react'

export type SegmentOption<T extends string> = { value: T; label: string; icon?: LucideIcon }

/** Selector de vista o modo (Matriz/Lista, Mes/Semana…). */
export function SegmentedControl<T extends string>({ label, value, options, onChange, size = 'md' }: {
  label: string
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
  size?: 'sm' | 'md'
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-0.5 rounded-[9px] bg-segment p-[3px]">
      {options.map(({ value: v, label: text, icon: Icon }) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[7px] border-0 font-semibold ${size === 'sm' ? 'min-h-8 px-2.5 text-[0.8rem]' : 'min-h-9 px-3.5 text-sm'} ${value === v ? 'bg-white text-ink shadow-[0_1px_2px_rgba(20,28,46,.15)]' : 'bg-transparent text-muted hover:text-ink'}`}
        >
          {Icon && <Icon size={15} strokeWidth={1.8} aria-hidden="true" />}
          {text}
        </button>
      ))}
    </div>
  )
}
