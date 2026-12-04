import type { FormEventHandler, ReactNode } from 'react'

export function AuthForm({ children, onSubmit }: {
  children: ReactNode
  onSubmit: FormEventHandler<HTMLFormElement>
}) {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] bg-canvas lg:grid-cols-[minmax(340px,2fr)_3fr] lg:grid-rows-1">
      <div className="flex flex-col justify-between gap-8 bg-brand px-6 py-5 text-white sm:px-10 lg:p-12 xl:p-16">
        <div className="flex items-center gap-3">
          <img src="/logo.png" alt="" width={40} height={40} className="rounded-lg bg-white object-contain p-0.5" />
          <span className="text-xl font-bold tracking-tight">Siscount</span>
        </div>
        <p className="m-0 hidden max-w-[13ch] pb-12 text-[clamp(2.4rem,4.3vw,4.4rem)] leading-[1.05] font-semibold tracking-[-0.035em] text-white lg:block">
          Gestión contable y <span className="text-accent">fiscal</span>
        </p>
      </div>
      <div className="flex items-center justify-center px-4 py-8 sm:p-10">
        <form onSubmit={onSubmit} className="card flex w-full max-w-[440px] flex-col gap-4 p-6 sm:p-9">
          {children}
        </form>
      </div>
    </main>
  )
}
