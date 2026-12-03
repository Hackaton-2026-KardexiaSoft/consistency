import type { FormEventHandler, ReactNode } from 'react'

export function AuthForm({ children, onSubmit }: {
  children: ReactNode
  onSubmit: FormEventHandler<HTMLFormElement>
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[linear-gradient(135deg,var(--primary),var(--primary-hover))] p-4">
      <form onSubmit={onSubmit} className="flex w-full max-w-[360px] flex-col gap-[0.9rem] rounded-[14px] bg-surface p-6 shadow-[0_10px_30px_rgba(0,0,0,0.3)] sm:p-10">
        {children}
      </form>
    </main>
  )
}
