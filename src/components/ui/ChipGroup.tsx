export type Chip<T extends string> = { value: T; label: string; count?: number }

/** Filtros como chips de selección única (sustituyen a los selects de filtro). */
export function ChipGroup<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: Chip<T>[]
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span aria-hidden="true" className="mr-1 text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">{label}</span>
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-solid px-3 text-[0.8rem] font-semibold ${value === o.value ? 'border-ink bg-ink text-white' : 'border-border bg-surface text-muted hover:border-control hover:text-ink'}`}
        >
          {o.label}
          {o.count !== undefined && <span className={`font-mono text-[0.72rem] ${value === o.value ? 'text-brass' : 'text-muted'}`}>{o.count}</span>}
        </button>
      ))}
    </div>
  )
}
