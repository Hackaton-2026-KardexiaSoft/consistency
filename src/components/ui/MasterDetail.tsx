import type { ReactNode } from 'react'

/**
 * Lista a la izquierda y ficha del elemento elegido a la derecha.
 * En pantallas angostas la ficha queda debajo de la lista.
 */
export function MasterDetail({ list, detail, listLabel, toolbar }: {
  list: ReactNode
  detail: ReactNode
  listLabel: string
  /** Búsqueda y chips sobre la lista. */
  toolbar?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start gap-5">
      <section aria-label={listLabel} className="min-w-0 flex-[1_1_360px] overflow-hidden rounded-[10px] border border-solid border-border bg-surface">
        {toolbar && <div className="grid gap-3 border-0 border-b border-solid border-border bg-canvas/60 p-3.5">{toolbar}</div>}
        {list}
      </section>
      <div className="min-w-0 flex-[1.5_1_460px]">{detail}</div>
    </div>
  )
}

/** Fila seleccionable de la lista maestra. */
export function MasterItem({ selected, onSelect, children }: { selected: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <li className="border-0 border-b border-solid border-subtle last:border-b-0">
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={onSelect}
        className={`flex w-full cursor-pointer items-center gap-3 border-0 px-4 py-3 text-left font-[inherit] text-foreground ${selected ? 'bg-accent-soft shadow-[inset_3px_0_0_var(--brass)]' : 'bg-transparent hover:bg-canvas'}`}
      >
        {children}
      </button>
    </li>
  )
}

/** Ficha vacía cuando no hay selección. */
export function DetailPlaceholder({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-[280px] place-items-center rounded-[10px] border border-dashed border-control bg-surface p-8 text-center text-sm text-muted">
      {children}
    </div>
  )
}

/** Dato de la ficha: rótulo y valor. */
export function Fact({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="grid gap-1">
      <dt className="text-[0.66rem] font-semibold tracking-[0.08em] text-muted uppercase">{label}</dt>
      <dd className={`m-0 text-sm ${mono ? 'font-mono' : ''}`}>{children}</dd>
    </div>
  )
}
