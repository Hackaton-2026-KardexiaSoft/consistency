import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

/** Indicador con cifra tabular grande. Si recibe `to`, toda la tarjeta es un enlace. */
export function KpiCard({ label, value, detail, tag, urgent = false, to, children, size = 'lg' }: {
  label: string
  value: ReactNode
  detail?: ReactNode
  tag?: string
  urgent?: boolean
  to?: string
  children?: ReactNode
  size?: 'md' | 'lg'
}) {
  const content = (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="text-[0.7rem] font-semibold tracking-[0.08em] text-muted uppercase">{label}</span>
        {tag && <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-danger-ink">{tag}</span>}
      </span>
      <strong className={`font-mono leading-none font-medium tabular-nums ${size === 'lg' ? 'text-[2.4rem]' : 'text-[1.9rem]'} ${urgent ? 'text-danger' : 'text-ink'}`}>{value}</strong>
      {children}
      {detail && <span className="text-[0.82rem] text-muted">{detail}</span>}
    </>
  )
  const cls = 'card grid min-w-0 content-start gap-2.5 text-foreground no-underline'
  return to
    ? <Link to={to} className={`${cls} hover:border-control`}>{content}</Link>
    : <div className={cls}>{content}</div>
}

/** Rejilla adaptable para KpiCard. */
export function KpiGrid({ children, label = 'Indicadores', min = 200 }: { children: ReactNode; label?: string; min?: number }) {
  return (
    <section aria-label={label} className="mb-5 grid gap-4" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))` }}>
      {children}
    </section>
  )
}
