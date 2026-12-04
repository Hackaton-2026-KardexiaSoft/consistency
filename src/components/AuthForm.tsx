import type { FormEventHandler, ReactNode } from 'react'
import { CalendarCheck2, Clock3, FileSpreadsheet } from 'lucide-react'

const FEATURES = [
  { icon: CalendarCheck2, text: 'Obligaciones fiscales con semáforo de vencimientos' },
  { icon: Clock3, text: 'Registro de tiempos por cliente, proyecto y tarea' },
  { icon: FileSpreadsheet, text: 'Reportes de horas, cobro y rentabilidad' },
]

/** Pantalla dividida para acceso: marca a la izquierda, formulario a la derecha. */
export function AuthForm({ children, onSubmit }: {
  children: ReactNode
  onSubmit: FormEventHandler<HTMLFormElement>
}) {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] bg-canvas lg:grid-cols-[minmax(380px,5fr)_7fr] lg:grid-rows-1">
      <div className="relative flex flex-col justify-between gap-8 overflow-hidden bg-ink px-6 py-5 text-white sm:px-10 lg:p-12 xl:p-16">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(to_bottom,transparent_0,transparent_31px,rgba(255,255,255,0.045)_31px,rgba(255,255,255,0.045)_32px)]" />
        <div className="relative flex items-center gap-3">
          <span aria-hidden="true" className="grid size-10 place-items-center rounded-lg bg-brass font-display text-xl font-semibold text-ink">S</span>
          <span className="grid leading-tight">
            <span className="font-display text-xl font-semibold">Siscount</span>
            <span className="text-[0.68rem] font-medium tracking-[0.14em] text-nav-label uppercase">Despacho contable</span>
          </span>
        </div>
        <div className="relative hidden gap-8 pb-6 lg:grid">
          <p className="m-0 max-w-[14ch] font-display text-[clamp(2.4rem,3.8vw,3.8rem)] leading-[1.05] font-semibold">
            Gestión contable y <span className="text-brass">fiscal</span>, en orden.
          </p>
          <ul className="m-0 grid max-w-[34ch] list-none gap-3.5 p-0 text-[0.95rem] text-nav-text">
            {FEATURES.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-start gap-3">
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/8 text-brass"><Icon size={16} strokeWidth={1.75} /></span>
                <span className="pt-1">{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative m-0 hidden font-mono text-xs text-nav-label lg:block">© {new Date().getFullYear()} Siscount</p>
      </div>
      <div className="flex items-center justify-center px-4 py-10 sm:p-10">
        <form onSubmit={onSubmit} className="flex w-full max-w-[420px] flex-col gap-5 rounded-xl border border-solid border-border bg-surface p-6 shadow-[0_12px_32px_rgba(20,28,46,0.08)] sm:p-9">
          {children}
        </form>
      </div>
    </main>
  )
}
